"""Dados do painel pela API: o Supabase ao vivo (chave secreta, no servidor) ou a cópia local.

O painel (web/index.html), quando entra pelo login corporativo, não recebe token nenhum do
Supabase: GPO.rpc/fn/tabela chamam estas rotas com o cookie de sessão. A fonte ativa
(sistema.configuracoes → fonte_dados_ativa) decide de onde vem a LEITURA:
- "supabase": a API repassa ao PostgREST com a chave secreta (service_role);
- "postgres": a API responde da cópia local (sistema.copias + public.docs/fato/historico).
A GRAVAÇÃO (sync_push) e a administração de contas do app vão SEMPRE ao Supabase ao vivo —
a cópia local nunca é alterada pelo painel e o Supabase continua a fonte da verdade.
"""
import json
import re
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

import bd
import cadastros
import contas
from autenticacao import _auditar, _ip, exigir_admin, usuario_da_sessao
from supabase_servico import PERFIS_PAINEL, _conexao, credenciais_leitura

router = APIRouter(prefix="/api/v1")

RE_MATRICULA = re.compile(r"^[A-Za-z0-9._-]{3,30}$")

# RPCs liberadas ao painel: assinatura {parametro: cast SQL} para o modo cópia local.
RPCS = {
    "sync_pull":   {"p_since": "bigint", "p_corte": "text"},
    "sync_push":   {"p_ops": "jsonb"},          # sempre ao vivo; só administrador
    "meu_perfil":  {},
    "resumo_hist": {"p_plantas": "text[]", "p_de": "text", "p_ate": "text",
                    "p_especialidade": "text", "p_amostrador": "text"},
    "historico_campo": {"p_de": "text", "p_ate": "text", "p_planta": "text", "p_especialidade": "text",
                        "p_situacao": "text", "p_limite": "int", "p_offset": "int"},   # planilha, página a página (app de campo)
    "resumo_hist_campo": {},     # resumo da planilha para o app de campo (operador também lê)
    "backup_json": {},
}
SO_ADMIN = ("sync_push", "backup_json")
SO_ADMIN_OPERADOR = ("backup_json",)   # o operador grava apontamentos (sync_push); cadastros o banco recusa
SEMPRE_AO_VIVO = ("sync_push", "meu_perfil")

# Tabelas que o painel lê e as colunas aceitas nos filtros/ordenação do modo local.
TABELAS = {
    "docs": ("store", "id", "data", "rev", "deleted", "atualizado", "usuario", "criado_por"),
    "fato": ("apontamento_id", "data", "data_iso", "mes", "dia_semana", "semana", "responsavel", "cliente",
             "contrato", "area", "subarea", "disciplina", "efetivo", "ordem_etapa", "etapa", "ini_plan",
             "fim_plan", "h_plan", "ini_real", "fim_real", "h_real", "situacao", "grupo", "impacto",
             "origem", "minutos", "pessoas", "pessoa_horas", "na_base", "observacao"),
    "historico": ("id", "fonte", "data_iso", "data", "dia_semana", "mes", "periodo", "semana", "unidade",
                  "hora", "planta_total", "planta_parcial", "un", "status", "campo_oficina", "especialidade",
                  "empresa", "amostrador", "cliente", "contrato", "situacao_cod", "situacao", "grupo", "qtde"),
}


def _exigir_painel(request: Request) -> dict:
    usuario = usuario_da_sessao(request)
    if not usuario:
        raise HTTPException(401, "Entre para continuar.")
    if usuario["perfil"] not in PERFIS_PAINEL:
        raise HTTPException(403, "O painel é restrito a administradores e visualizadores.")
    return usuario


def _supabase_desligado(con) -> bool:
    return bool(bd.configuracao(con, "supabase_desligado"))


def _fonte(con) -> str:
    if _supabase_desligado(con):
        return "postgres"          # Supabase desligado: o dia a dia é sempre no PostgreSQL local
    return bd.configuracao(con, "fonte_dados_ativa") or "supabase"


def _erro_supabase(erro: urllib.error.HTTPError) -> HTTPException:
    corpo = erro.read().decode("utf-8", "replace")
    try:
        j = json.loads(corpo)
        detalhe = j.get("message") or j.get("msg") or j.get("hint") or corpo
    except ValueError:
        detalhe = corpo
    if erro.code in (401, 403):
        # 401/403 daqui é do SUPABASE (chave/migração), não da sessão do painel: vira 502 para o
        # navegador não interpretar como "sessão terminou" e derrubar o login.
        dica = (" O banco provavelmente está sem a migração 20261205 (rode `npx supabase db push`)."
                if "acesso negado" in detalhe else " Confira a chave secreta em Configurações.")
        return HTTPException(502, f"O Supabase recusou a operação: {detalhe[:200]}.{dica}")
    if erro.code in (400, 404, 409, 422):
        return HTTPException(erro.code, f"O Supabase recusou a operação: {detalhe[:300]}")
    return HTTPException(502, f"O Supabase respondeu HTTP {erro.code}: {detalhe[:300]}")


def _supabase(parametros: dict, metodo: str, caminho: str, corpo=None, cabecalhos=None, timeout=60):
    """Chamada REST ao Supabase com a chave secreta; devolve (json, headers)."""
    cab, _credencial = credenciais_leitura(parametros)
    cab = {**cab, "Content-Type": "application/json", **(cabecalhos or {})}
    pedido = urllib.request.Request(
        parametros["url"] + caminho,
        data=json.dumps(corpo, ensure_ascii=False).encode() if corpo is not None else None,
        headers=cab, method=metodo,
    )
    try:
        with urllib.request.urlopen(pedido, timeout=timeout) as resposta:
            texto = resposta.read().decode("utf-8", "replace")
            return (json.loads(texto) if texto else None), resposta.headers
    except urllib.error.HTTPError as erro:
        raise _erro_supabase(erro) from erro
    except OSError as erro:
        raise HTTPException(502, "Sem conexão com o Supabase agora. Tente de novo em instantes.") from erro


# ---------------------------------------------------------------- RPC (sync, resumo, backup)
@router.post("/supabase/rpc/{nome}")
async def rpc(nome: str, request: Request):
    """Sincronização e relatórios. Aceita o PAINEL (administrador/visualizador, por sistema.sessoes)
    e o OPERADOR do app de campo (por sistema.sessoes_campo). No PostgreSQL local, o painel age como
    admin (gpo.servico='api') e o operador age como ele mesmo: a API define request.jwt.claim.sub com
    o user_id, e auth.uid() → papel_atual() devolvem o operador, com as restrições de 'operador'."""
    if nome not in RPCS:
        raise HTTPException(404, f'A função "{nome}" não é exposta pela API.')
    try:
        args = await request.json()
    except ValueError:
        args = {}
    if not isinstance(args, dict):
        raise HTTPException(422, "Envie os argumentos como objeto JSON.")
    args = {k: v for k, v in args.items() if k in RPCS[nome]}

    # O app de campo e o painel compartilham a origem (e os cookies). O app de campo marca as
    # chamadas com X-GPO-App: campo para a API usar a sessão do OPERADOR, não a do painel.
    eh_campo = request.headers.get("x-gpo-app") == "campo"
    with bd.pool.connection() as con:
        fonte = _fonte(con)
        desligado = _supabase_desligado(con)
        painel = None if eh_campo else usuario_da_sessao(request)
        operador = None
        if painel:
            if painel["perfil"] not in PERFIS_PAINEL:
                raise HTTPException(403, "O painel é restrito a administradores e visualizadores.")
            if nome in SO_ADMIN and painel["perfil"] != "administrador":
                raise HTTPException(403, "Somente administradores podem usar esta função.")
        else:
            operador = contas.operador_da_sessao(con, request)
            if not operador:
                raise HTTPException(401, "Entre para continuar.")
            if operador["trocar_senha"]:
                raise HTTPException(403, "Defina uma nova senha no primeiro acesso para continuar.")
            if nome in SO_ADMIN_OPERADOR:   # sync_push é do operador também: o banco limita a store 'apontamentos'
                raise HTTPException(403, "Esta função é exclusiva de administradores.")

    # a gravação do operador (sync_push) vai ao PostgreSQL local, com a identidade dele: o Supabase ao vivo é do painel
    ao_vivo = not desligado and (fonte != "postgres" or nome in SEMPRE_AO_VIVO) and not (operador and nome == "sync_push")
    if ao_vivo:   # Supabase ao vivo, pela chave secreta (só o painel chega aqui)
        with bd.pool.connection() as con:
            parametros = _conexao(con)
        extra = {"X-Usuario-GPO": painel["nome"] or painel["email"]} if nome == "sync_push" else {}
        resposta, _ = _supabase(parametros, "POST", f"/rest/v1/rpc/{nome}", corpo=args, cabecalhos=extra)
        return resposta

    # Local: a mesma função SQL, na conexão direta, com a identidade de quem chamou.
    if nome == "sync_pull":
        cadastros.sincronizar()   # dados/cadastros.json é a fonte das listas: edição manual entra aqui
    assinatura = RPCS[nome]
    chamada = ", ".join(f"%({p})s::{cast}" for p, cast in assinatura.items())
    with bd.pool.connection() as con:
        with con.transaction():
            if operador is not None:
                con.execute("SELECT set_config('request.jwt.claim.sub', %s, true)",
                            (str(operador["user_id"]),))
            else:
                con.execute("SELECT set_config('gpo.servico', 'api', true)")
                con.execute("SELECT set_config('gpo.usuario', %s, true)",
                            (painel["nome"] or painel["email"],))
            valores = {p: (json.dumps(args[p]) if cast == "jsonb" and p in args else args.get(p))
                       for p, cast in assinatura.items()}
            linha = con.execute(f"SELECT public.{nome}({chamada}) AS r", valores).fetchone()
    if nome == "sync_push" and painel is not None:
        cadastros.espelhar()      # o que o painel cadastrou/alterou/excluiu vai para o arquivo
    return linha["r"]


# ---------------------------------------------------------------- tabelas (docs, fato, historico)
def _consulta_local(con, tabela: str, query: dict, faixa: tuple[int, int] | None):
    colunas = TABELAS[tabela]
    select = "*"
    pedido_select = (query.get("select") or "").strip()
    if pedido_select and pedido_select != "*":
        pedidas = [c.strip() for c in pedido_select.split(",")]
        if any(c not in colunas for c in pedidas):
            raise HTTPException(422, f"Coluna desconhecida em select= ({pedido_select}).")
        select = ", ".join(pedidas)
    condicoes, valores = [], []
    for chave, valor in query.items():
        if chave in ("select", "order", "limit", "offset") or chave not in colunas:
            continue
        if not valor.startswith("eq."):
            raise HTTPException(422, f"No modo cópia local só há filtro de igualdade (recebi {chave}={valor}).")
        condicoes.append(f"{chave} = %s")
        valores.append(valor[3:])
    ordem = []
    for parte in (query.get("order") or "").split(","):
        parte = parte.strip()
        if not parte:
            continue
        col, _, direcao = parte.partition(".")
        if col not in colunas or direcao not in ("", "asc", "desc"):
            raise HTTPException(422, f"Ordenação inválida: {parte}.")
        ordem.append(f"{col} {'DESC' if direcao == 'desc' else 'ASC'}")
    sql = f"SELECT {select} FROM public.{tabela}"
    if condicoes:
        sql += " WHERE " + " AND ".join(condicoes)
    if ordem:
        sql += " ORDER BY " + ", ".join(ordem)
    limite = query.get("limit")
    if faixa:
        sql += f" OFFSET {faixa[0]} LIMIT {faixa[1] - faixa[0] + 1}"
    elif limite and limite.isdigit():
        sql += f" LIMIT {int(limite)}"
    return con.execute(sql, valores).fetchall()


@router.get("/supabase/tabela/{tabela}")
def tabela(tabela: str, request: Request):
    """Leitura das tabelas do painel. Aceita a mesma query do PostgREST (select, eq, order,
    limit) e o cabeçalho Range para paginação — no modo ao vivo tudo é repassado."""
    _exigir_painel(request)
    if tabela not in TABELAS:
        raise HTTPException(404, f'A tabela "{tabela}" não é exposta pela API.')
    faixa = None
    range_cab = request.headers.get("range", "")
    m = re.match(r"^(\d+)-(\d+)$", range_cab)
    if m:
        faixa = (int(m.group(1)), int(m.group(2)))
        if faixa[1] < faixa[0] or faixa[1] - faixa[0] >= 10000:
            raise HTTPException(422, "Faixa (Range) inválida.")

    with bd.pool.connection() as con:
        fonte = _fonte(con)
        if fonte == "postgres":
            cadastros.sincronizar()
            query = dict(urllib.parse.parse_qsl(str(request.url.query)))
            return _consulta_local(con, tabela, query, faixa)
        parametros = _conexao(con)
    extra = {"Range-Unit": "items", "Range": f"{faixa[0]}-{faixa[1]}"} if faixa else {}
    caminho = f"/rest/v1/{tabela}" + (f"?{request.url.query}" if request.url.query else "")
    resposta, _ = _supabase(parametros, "GET", caminho, cabecalhos=extra, timeout=120)
    return resposta


# ---------------------------------------------------------------- contas do app (antes: Edge Function)
class OpUsuarios(BaseModel):
    op: str
    matricula: str | None = None
    nome: str | None = None
    responsavelId: str | None = None
    papel: str | None = None
    ativo: bool | None = None
    senha: str | None = None
    novo: bool | None = None   # True = criação: recusa matrícula que já existe (não sobrescreve)


def _listar_perfis(parametros: dict) -> list:
    linhas, _ = _supabase(parametros, "GET",
                          "/rest/v1/perfis?select=matricula,nome,papel,ativo,responsavel_id&order=nome.asc")
    return [{"matricula": p["matricula"], "nome": p["nome"], "papel": p["papel"],
             "ativo": p["ativo"], "responsavelId": p.get("responsavel_id") or ""} for p in (linhas or [])]


def _perfil_por_matricula(parametros: dict, matricula: str):
    linhas, _ = _supabase(parametros, "GET",
                          "/rest/v1/perfis?select=user_id,matricula,nome,papel,ativo"
                          f"&matricula=eq.{urllib.parse.quote(matricula)}")
    return (linhas or [None])[0]


def _criar_conta(parametros: dict, email: str, senha: str) -> str:
    novo, _ = _supabase(parametros, "POST", "/auth/v1/admin/users",
                        corpo={"email": email, "password": senha, "email_confirm": True})
    if not novo or not novo.get("id"):
        raise HTTPException(502, "O Supabase não devolveu a conta criada.")
    return novo["id"]


def _admin_usuarios_local(con, dados: "OpUsuarios", usuario: dict, request: Request):
    """Contas do app no PostgreSQL local (Supabase desligado). Mesma resposta da versão Supabase."""
    if dados.op == "list":
        return {"usuarios": contas.listar_perfis(con)}
    matricula = (dados.matricula or "").strip()
    if not RE_MATRICULA.match(matricula):
        raise HTTPException(400, "Matrícula inválida (3 a 30 caracteres: letras, números, ponto, hífen).")
    alvo = contas.perfil_por_matricula(con, matricula.lower())
    if dados.novo and alvo and dados.op == "set":
        raise HTTPException(409, f"A matrícula {matricula} já tem conta. Edite a conta existente.")

    if dados.op == "del":
        if alvo:
            con.execute("DELETE FROM public.perfis WHERE user_id = %s", (alvo["user_id"],))
            con.execute("DELETE FROM auth.users WHERE id = %s", (alvo["user_id"],))
        _auditar(con, "conta_app.excluida", usuario["id"], matricula, _ip(request))
        return {"usuarios": contas.listar_perfis(con)}
    if dados.op != "set":
        raise HTTPException(400, "Operação desconhecida.")

    nome = (dados.nome or "").strip()[:120]
    senha = dados.senha or ""
    papel = "admin" if dados.papel == "admin" else "operador"
    ativo = dados.ativo is not False
    responsavel = (dados.responsavelId or "")[:120] or None
    if not nome:
        raise HTTPException(400, "Nome obrigatório.")
    if senha and len(senha.strip()) < 6:
        raise HTTPException(400, "A senha precisa ter ao menos 6 caracteres.")
    dominio = _conexao(con).get("email_dominio") or "gpo.kwbrasil.com.br"

    if not alvo:
        senha = senha or contas.senha_padrao(matricula, nome)   # sem senha → padrão (matrícula+1º nome)
        if senha == matricula.strip().lower():
            raise HTTPException(400, "Não dá para gerar a senha padrão a partir deste nome. Informe uma senha.")
        contas.criar_operador(con, matricula.lower(), nome, senha, dominio, papel=papel,
                              responsavel_id=responsavel, trocar_senha=True)
        if not ativo:
            con.execute("UPDATE public.perfis SET ativo = false WHERE matricula = %s", (matricula.lower(),))
        acao = "conta_app.criada"
    else:
        campos = ["nome = %s", "papel = %s", "ativo = %s", "responsavel_id = %s"]
        valores: list = [nome, papel, ativo, responsavel]
        if senha:   # administrador redefiniu a senha → volta a exigir troca no próximo acesso
            campos += ["senha_hash = %s", "trocar_senha = true", "senha_atualizada_em = NULL"]
            valores.append(contas.gerar_hash(senha))
        valores.append(alvo["user_id"])
        con.execute(f"UPDATE public.perfis SET {', '.join(campos)} WHERE user_id = %s", valores)
        if senha:   # a senha mudou: as sessões abertas dessa conta deixam de valer
            contas.revogar_sessoes(con, alvo["user_id"])
        acao = "conta_app.alterada"
    _auditar(con, acao, usuario["id"], matricula, _ip(request))
    return {"usuarios": contas.listar_perfis(con)}


@router.post("/supabase/funcao/admin-usuarios")
def admin_usuarios(dados: OpUsuarios, request: Request):
    """Contas do app de campo (auth.users + perfis), administradas pela API com a chave
    secreta — mesmo contrato da Edge Function admin-usuarios, que segue valendo no modo
    direto (GitHub Pages). Sempre ao vivo no Supabase; a cópia local não é tocada."""
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        if _supabase_desligado(con):
            return _admin_usuarios_local(con, dados, usuario, request)
        parametros = _conexao(con)

    if dados.op == "list":
        return {"usuarios": _listar_perfis(parametros)}

    matricula = (dados.matricula or "").strip()
    if not RE_MATRICULA.match(matricula):
        raise HTTPException(400, "Matrícula inválida (3 a 30 caracteres: letras, números, ponto, hífen).")
    alvo = _perfil_por_matricula(parametros, matricula)
    if dados.novo and alvo and dados.op == "set":
        raise HTTPException(409, f"A matrícula {matricula} já tem conta. Edite a conta existente.")

    if dados.op == "del":
        if alvo:
            _supabase(parametros, "DELETE", f"/auth/v1/admin/users/{alvo['user_id']}")
        with bd.pool.connection() as con:
            _auditar(con, "conta_app.excluida", usuario["id"], matricula, _ip(request))
        return {"usuarios": _listar_perfis(parametros)}

    if dados.op != "set":
        raise HTTPException(400, "Operação desconhecida.")
    nome = (dados.nome or "").strip()[:120]
    senha = dados.senha or ""
    papel = "admin" if dados.papel == "admin" else "operador"
    ativo = dados.ativo is not False
    responsavel = (dados.responsavelId or "")[:120] or None
    if not nome:
        raise HTTPException(400, "Nome obrigatório.")
    if senha and len(senha.strip()) < 6:
        raise HTTPException(400, "A senha precisa ter ao menos 6 caracteres.")
    dominio = parametros.get("email_dominio") or "gpo.kwbrasil.com.br"
    email = f"{matricula.lower()}@{dominio}"

    if not alvo:
        if not senha:
            raise HTTPException(400, "Informe a senha do novo usuário.")
        user_id = _criar_conta(parametros, email, senha)
        try:
            _supabase(parametros, "POST", "/rest/v1/perfis",
                      corpo={"user_id": user_id, "matricula": matricula, "nome": nome,
                             "responsavel_id": responsavel, "papel": papel, "ativo": ativo})
        except HTTPException:
            _supabase(parametros, "DELETE", f"/auth/v1/admin/users/{user_id}")
            raise
        if not ativo:
            _supabase(parametros, "PUT", f"/auth/v1/admin/users/{user_id}", corpo={"ban_duration": "876000h"})
        acao = "conta_app.criada"
    else:
        atualiza: dict = {"ban_duration": "none" if ativo else "876000h"}
        if senha:
            atualiza["password"] = senha
        _supabase(parametros, "PUT", f"/auth/v1/admin/users/{alvo['user_id']}", corpo=atualiza)
        _supabase(parametros, "PATCH",
                  f"/rest/v1/perfis?user_id=eq.{alvo['user_id']}",
                  corpo={"nome": nome, "responsavel_id": responsavel, "papel": papel, "ativo": ativo})
        acao = "conta_app.alterada"
    with bd.pool.connection() as con:
        _auditar(con, acao, usuario["id"], matricula, _ip(request))
    return {"usuarios": _listar_perfis(parametros)}

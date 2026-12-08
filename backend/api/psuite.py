"""Efetivo → matrículas do app: as contas do GPO não são mais cadastradas na mão — o efetivo
vem de uma FONTE configurável e vira contas no Supabase (auth.users + perfis), pela chave secreta.

Fontes (sistema.configuracoes → fonte_efetivo = "psuite" | "sql"):

1) API do PSuite — conexão em sistema.conexoes (tipo 'psuite'): url, filtro da consulta e
   tamanho de página em `parametros`; o token de login (um JWT fixo que embute as credenciais)
   é cifrado em parametros.token_cifrado.
     POST {url}/login                          corpo {"token": <token fixo>} → {"token": <sessão ~24 h>}
     POST {url}/efetivo/home/consulta/efetivo  Bearer <sessão> + filtro {..., PAGINA, TAMANHO}

2) Consulta SQL — conexão em sistema.conexoes (tipo 'efetivo_sql'): motor (postgres | sqlserver |
   mysql | oracle), host, porta, banco e usuário em `parametros`; a senha e o TEXTO DA CONSULTA
   ficam cifrados (senha_cifrada / query_cifrada) e NUNCA voltam ao navegador depois de salvos.
   A consulta precisa devolver as colunas NOME FUNCIONARIO, MATRICULA, CC e SITUACAO (maiúsculas,
   minúsculas, espaço ou _ não importam).

O efetivo consultado é PERSISTIDO no PostgreSQL local (sistema.efetivo, substituição completa
a cada atualização): a tela de busca (GET /psuite/efetivo) e a liberação de acesso
(POST /psuite/acesso) leem SEMPRE da tabela local — a fonte só é consultada na atualização,
manual (POST /psuite/atualizar) ou agendada (config efetivo_agendado, até 2 horários/dia,
mesma mecânica da cópia agendada).
"""
import datetime
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

import bd
import contas
import ldap_login
import segredos
from autenticacao import _auditar, _ip, exigir_admin
from copias import FUSO, JANELA_MIN, RE_HORARIO, _proxima_execucao, parar_agendador
from dados import RE_MATRICULA, _criar_conta, _listar_perfis, _supabase, _supabase_desligado
from supabase_servico import _conexao as _conexao_supabase

router = APIRouter(prefix="/api/v1")

FILTRO_PADRAO = {"OS": "TODOS", "TIPO": "TODOS", "FUNCAO": "", "MATRICULA": "", "NOME": "",
                 "SITUAC": ["Normal"], "FERIAS": "TODOS"}
_sessao = {"url": "", "token": "", "expira_em": 0.0}   # cache do token de sessão no processo

MOTORES = {"postgres": 5432, "sqlserver": 1433, "mysql": 3306, "oracle": 1521}   # porta padrão
COLUNAS_SQL = {"nomefuncionario": "NOME FUNCIONARIO", "matricula": "MATRICULA",
               "cc": "CC", "situacao": "SITUACAO"}    # normalizado (sem espaço/_): rótulo exigido
MAX_LINHAS_SQL = 20000


class ConfiguracaoPSuite(BaseModel):
    url: str
    token: str | None = None      # vazio = mantém o token já cadastrado
    filtro: dict | None = None
    tamanho_pagina: int | None = None


class ConfiguracaoSql(BaseModel):
    motor: str
    host: str
    porta: int | None = None      # vazio = porta padrão do motor
    banco: str
    usuario: str
    senha: str | None = None      # vazio = mantém a senha já cadastrada
    query: str | None = None      # vazio = mantém a consulta já cadastrada (nunca é devolvida)


class PedidoFonte(BaseModel):
    fonte: str                    # 'psuite' | 'sql'


class PedidoTeste(BaseModel):
    fonte: str | None = None      # vazio = testa a fonte ativa


class PedidoAcesso(BaseModel):
    acao: str                              # 'liberar' | 'revogar' o acesso ao app de campo
    matriculas: list[str]                  # pessoas SELECIONADAS do efetivo
    senha_inicial: str | None = None       # senha das contas NOVAS (obrigatória ao liberar quem não tem conta)


class AgendaEfetivo(BaseModel):
    ativa: bool
    horarios: list[str] = []


def _conexao_psuite(con) -> dict:
    linha = con.execute(
        "SELECT id, parametros FROM sistema.conexoes WHERE tipo = 'psuite' AND ativa ORDER BY id LIMIT 1"
    ).fetchone()
    if not linha or not linha["parametros"].get("url"):
        raise HTTPException(503, "A conexão com o PSuite não está configurada. "
                                 "Administrador: Configurações → Matrículas (efetivo).")
    return linha["parametros"]


def _fonte_efetivo(con) -> str:
    fonte = bd.configuracao(con, "fonte_efetivo")
    return fonte if fonte in ("psuite", "sql") else "psuite"


def _conexao_efetivo_sql(con) -> dict:
    linha = con.execute(
        "SELECT id, parametros FROM sistema.conexoes WHERE tipo = 'efetivo_sql' AND ativa ORDER BY id LIMIT 1"
    ).fetchone()
    p = linha["parametros"] if linha else {}
    if not (p.get("motor") in MOTORES and p.get("host") and p.get("banco") and p.get("usuario")):
        raise HTTPException(503, "A consulta SQL do efetivo não está configurada. "
                                 "Administrador: Configurações → Matrículas (efetivo).")
    return p


def _parametros_fonte(con, fonte: str) -> dict:
    return _conexao_efetivo_sql(con) if fonte == "sql" else _conexao_psuite(con)


def _segredo_sql(parametros: dict, chave: str, rotulo: str) -> str:
    cifrado = parametros.get(chave)
    if not cifrado:
        raise HTTPException(503, f"{rotulo} do efetivo (SQL) não está cadastrada. "
                                 "Administrador: Configurações → Matrículas (efetivo).")
    try:
        return segredos.decifrar(cifrado)
    except segredos.ErroDeCifra:
        raise HTTPException(503, f"{rotulo} do efetivo (SQL) não pôde ser lida (o segredo do servidor "
                                 "mudou). Administrador: cadastre de novo em Configurações.")


def _conectar_sql(parametros: dict):
    """Abre a conexão no banco do efetivo com o driver do motor configurado."""
    motor = parametros["motor"]
    host, banco, usuario = parametros["host"], parametros["banco"], parametros["usuario"]
    porta = int(parametros.get("porta") or MOTORES[motor])
    senha = _segredo_sql(parametros, "senha_cifrada", "A senha do banco")
    try:
        if motor == "postgres":
            import psycopg
            return psycopg.connect(host=host, port=porta, dbname=banco, user=usuario,
                                   password=senha, connect_timeout=10)
        if motor == "sqlserver":
            import pymssql
            return pymssql.connect(server=host, port=str(porta), database=banco, user=usuario,
                                   password=senha, login_timeout=10, timeout=120)
        if motor == "mysql":
            import pymysql
            return pymysql.connect(host=host, port=porta, database=banco, user=usuario,
                                   password=senha, connect_timeout=10)
        import oracledb
        return oracledb.connect(user=usuario, password=senha, dsn=f"{host}:{porta}/{banco}",
                                tcp_connect_timeout=10)
    except ImportError as erro:
        raise HTTPException(503, f"O driver do banco '{motor}' não está instalado no servidor: {erro}")
    except Exception as erro:
        raise HTTPException(502, f"Sem conexão com o banco do efetivo ({motor} em {host}:{porta}): "
                                 f"{str(erro)[:200]}")


def _consultar_sql(parametros: dict) -> tuple[list[dict], list[str]]:
    """Executa a consulta cadastrada e devolve (pessoas, nomes das colunas vindas do banco)."""
    query = _segredo_sql(parametros, "query_cifrada", "A consulta SQL")
    con = _conectar_sql(parametros)
    try:
        cur = con.cursor()
        try:
            cur.execute(query)
        except Exception as erro:
            raise HTTPException(502, f"A consulta SQL do efetivo falhou no banco: {str(erro)[:300]}")
        if not cur.description:
            raise HTTPException(502, "A consulta SQL do efetivo não devolveu colunas (precisa ser um SELECT).")
        nomes = [str(c[0]) for c in cur.description]
        normal = [re.sub(r"[\s_]+", "", n).strip().lower() for n in nomes]
        faltam = [rotulo for chave, rotulo in COLUNAS_SQL.items() if chave not in normal]
        if faltam:
            raise HTTPException(502, "A consulta SQL do efetivo não devolve as colunas obrigatórias: faltam "
                                     f"{', '.join(faltam)}. Exigidas: NOME FUNCIONARIO, MATRICULA, CC e "
                                     f"SITUACAO. Vieram: {', '.join(nomes[:20])}.")
        idx = {chave: normal.index(chave) for chave in COLUNAS_SQL}
        linhas = []
        while len(linhas) <= MAX_LINHAS_SQL:
            lote = cur.fetchmany(1000)
            if not lote:
                break
            linhas.extend(lote)
        if len(linhas) > MAX_LINHAS_SQL:
            raise HTTPException(502, f"A consulta do efetivo devolveu mais de {MAX_LINHAS_SQL} linhas — "
                                     "restrinja o resultado na própria consulta (ex.: filtre a situação).")
        pessoas = []
        for linha in linhas:
            valor = lambda ch: str(linha[idx[ch]]).strip() if linha[idx[ch]] is not None else ""
            pessoas.append({"matricula": valor("matricula").lower(), "nome": valor("nomefuncionario")[:120],
                            "funcao": "", "cc": valor("cc"), "situacao": valor("situacao")})
        return pessoas, nomes
    finally:
        try:
            con.close()
        except Exception:
            pass


def _carregar_efetivo(fonte: str, parametros: dict) -> list[dict]:
    """TODO o efetivo da fonte (sem filtro de tela): é o retrato que vai para sistema.efetivo."""
    if fonte == "sql":
        return _consultar_sql(parametros)[0]
    tamanho = min(max(int(parametros.get("tamanho_pagina") or 200), 1), 1000)
    pessoas, pagina = [], 1
    while True:
        lote = [_pessoa(i) for i in _extrair_lista(_consultar(parametros, pagina, tamanho))]
        pessoas.extend(lote)
        if len(lote) < tamanho or len(pessoas) >= MAX_LINHAS_SQL:
            break
        pagina += 1
    if len(pessoas) > MAX_LINHAS_SQL:
        raise HTTPException(502, f"O PSuite devolveu mais de {MAX_LINHAS_SQL} pessoas — restrinja o "
                                 "filtro da consulta (ex.: SITUAC) em Configurações → Matrículas.")
    return pessoas


def _emails_do_ad(matriculas) -> tuple[dict[str, str], str]:
    """{matrícula → e-mail} do AD (campo Notes = matrícula). Falha do AD não derruba a
    atualização do efetivo: devolve o mapa vazio e o motivo, que vai para a tela."""
    try:
        mapa = ldap_login.mapa_matricula_email()
    except HTTPException as erro:
        return {}, f"Efetivo gravado SEM os e-mails do AD: {erro.detail}"
    return {m: mapa[m] for m in matriculas if m in mapa}, ""


def _gravar_efetivo(pessoas: list[dict], fonte: str, por: str) -> dict:
    """Substitui sistema.efetivo pelo retrato recebido (o bloco inteiro é UMA transação:
    erro no meio = ROLLBACK, o efetivo anterior continua valendo) e registra a atualização.
    Antes de gravar, cruza as matrículas com o AD (campo Notes) para trazer o e-mail."""
    unicos: dict[str, dict] = {}
    for p in pessoas:
        m = (p.get("matricula") or "").strip().lower()
        if m:
            unicos[m] = p
    if not unicos:
        raise HTTPException(502, "A fonte do efetivo devolveu 0 pessoas com matrícula — o efetivo gravado "
                                 "no banco NÃO foi alterado. Confira o filtro/consulta em Configurações "
                                 "→ Matrículas (efetivo).")
    emails, aviso_email = _emails_do_ad(unicos.keys())
    info = {"em": datetime.datetime.now(FUSO).isoformat(), "fonte": fonte, "total": len(unicos), "por": por,
            "com_email": len(emails)}
    if aviso_email:
        info["aviso_email"] = aviso_email
    with bd.pool.connection() as con:
        con.execute("DELETE FROM sistema.efetivo")
        with con.cursor() as cur:
            cur.executemany(
                "INSERT INTO sistema.efetivo (matricula, nome, funcao, cc, situacao, fonte, email) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                [(m, (p.get("nome") or "")[:120], p.get("funcao") or "", p.get("cc") or "",
                  p.get("situacao") or "", fonte, emails.get(m, "")) for m, p in unicos.items()])
        con.execute(
            "INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES ('efetivo_atualizacao', "
            "%s::jsonb, 'Última atualização do efetivo local: {em, fonte, total, por}') "
            "ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor", (json.dumps(info),))
    return info


def _agenda_efetivo(con) -> dict:
    valor = bd.configuracao(con, "efetivo_agendado") or {}
    horarios = sorted(h for h in (valor.get("horarios") or []) if isinstance(h, str) and RE_HORARIO.match(h))
    return {"ativa": bool(valor.get("ativa")), "horarios": horarios[:2]}


def _estado_efetivo(con) -> dict:
    """Resumo do efetivo gravado localmente, para a tela: total, última atualização e agenda."""
    total = con.execute("SELECT count(*) AS n FROM sistema.efetivo").fetchone()["n"]
    agenda = _agenda_efetivo(con)
    proxima = _proxima_execucao(agenda)
    return {"total": total, "atualizacao": bd.configuracao(con, "efetivo_atualizacao"),
            "agenda": agenda, "proxima": proxima.isoformat() if proxima else None}


def _token_login(parametros: dict) -> str:
    cifrado = parametros.get("token_cifrado")
    if not cifrado:
        raise HTTPException(503, "O token de login do PSuite não está cadastrado. "
                                 "Administrador: Configurações → Matrículas (PSuite).")
    try:
        return segredos.decifrar(cifrado)
    except segredos.ErroDeCifra:
        raise HTTPException(503, "O token do PSuite não pôde ser lido (o segredo do servidor mudou). "
                                 "Administrador: cadastre de novo em Configurações.")


def _erro_psuite(erro: Exception, acao: str) -> HTTPException:
    if isinstance(erro, urllib.error.HTTPError):
        corpo = erro.read().decode("utf-8", "replace")[:300]
        return HTTPException(502, f"O PSuite recusou {acao} (HTTP {erro.code}): {corpo}")
    return HTTPException(502, f"Sem conexão com o PSuite para {acao}: {erro}")


def _post_psuite(url: str, caminho: str, corpo: dict, token_sessao: str | None, acao: str) -> dict:
    cab = {"Content-Type": "application/json"}
    if token_sessao:
        cab["Authorization"] = f"Bearer {token_sessao}"
    pedido = urllib.request.Request(url.rstrip("/") + caminho,
                                    data=json.dumps(corpo).encode(), headers=cab, method="POST")
    try:
        with urllib.request.urlopen(pedido, timeout=60) as resposta:
            texto = resposta.read().decode("utf-8", "replace")
            return json.loads(texto) if texto else {}
    except (urllib.error.HTTPError, OSError) as erro:
        raise _erro_psuite(erro, acao) from erro


def _validade_do_jwt(token: str) -> float:
    """Lê o exp do JWT de sessão (sem validar assinatura — é só para o cache)."""
    try:
        import base64
        corpo = token.split(".")[1]
        corpo += "=" * (-len(corpo) % 4)
        exp = json.loads(base64.urlsafe_b64decode(corpo)).get("exp")
        return float(exp) if exp else time.time() + 3600
    except Exception:
        return time.time() + 3600


def _entrar(parametros: dict, forcar: bool = False) -> str:
    """Login no PSuite com o token fixo; a sessão fica em cache até perto do exp."""
    url = parametros["url"]
    agora = time.time()
    if not forcar and _sessao["token"] and _sessao["url"] == url and _sessao["expira_em"] - 300 > agora:
        return _sessao["token"]
    resposta = _post_psuite(url, "/login", {"token": _token_login(parametros)}, None, "o login")
    token = resposta.get("token") if isinstance(resposta, dict) else None
    if not token:
        raise HTTPException(502, "O PSuite não devolveu o token de sessão no login. "
                                 f"Resposta: {str(resposta)[:200]}")
    _sessao.update(url=url, token=token, expira_em=_validade_do_jwt(token))
    return token


def _extrair_lista(resposta) -> list:
    """A consulta devolve a lista de pessoas em algum campo; aceita os nomes mais prováveis."""
    if isinstance(resposta, list):
        return resposta
    if isinstance(resposta, dict):
        for chave in ("DADOS", "dados", "Dados", "LISTA", "lista", "itens", "ITENS", "data",
                      "registros", "REGISTROS", "efetivo", "EFETIVO", "result", "RESULT", "rows"):
            if isinstance(resposta.get(chave), list):
                return resposta[chave]
        for valor in resposta.values():   # último recurso: a primeira lista de objetos
            if isinstance(valor, list) and (not valor or isinstance(valor[0], dict)):
                return valor
    return []


def _campo(item: dict, *nomes: str):
    """Busca um campo sem depender de maiúsculas/minúsculas (MATRICULA, Matricula, matricula…)."""
    baixas = {str(k).strip().lower(): v for k, v in item.items()}
    for nome in nomes:
        if nome.lower() in baixas:
            valor = baixas[nome.lower()]
            return str(valor).strip() if valor is not None else ""
    return ""


def _consultar(parametros: dict, pagina: int, tamanho: int, extra: dict | None = None):
    filtro = {**FILTRO_PADRAO, **(parametros.get("filtro") or {}), **(extra or {}),
              "PAGINA": pagina, "TAMANHO": tamanho}
    token = _entrar(parametros)
    try:
        return _post_psuite(parametros["url"], "/efetivo/home/consulta/efetivo", filtro, token, "a consulta")
    except HTTPException as erro:
        if "HTTP 401" not in str(erro.detail):
            raise
        token = _entrar(parametros, forcar=True)   # sessão vencida: entra de novo uma vez
        return _post_psuite(parametros["url"], "/efetivo/home/consulta/efetivo", filtro, token, "a consulta")


def _pessoa(item: dict) -> dict:
    return {"matricula": _campo(item, "matricula", "mat").lower(),
            "nome": _campo(item, "nome", "nome_completo", "funcionario")[:120],
            "funcao": _campo(item, "funcao", "cargo"),
            "cc": _campo(item, "cc", "centro_custo", "centrocusto"),
            "situacao": _campo(item, "situac", "situacao")}


# ---------------------------------------------------------------- configuração (Configurações → PSuite)
@router.get("/psuite/configuracao")
def ver_configuracao(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        fonte = _fonte_efetivo(con)
        estado = _estado_efetivo(con)
        linha = con.execute(
            "SELECT parametros, ultimo_teste_em, ultimo_teste_ok, ultimo_teste_msg "
            "FROM sistema.conexoes WHERE tipo = 'psuite' AND ativa ORDER BY id LIMIT 1").fetchone()
        linha_sql = con.execute(
            "SELECT parametros, ultimo_teste_em, ultimo_teste_ok, ultimo_teste_msg "
            "FROM sistema.conexoes WHERE tipo = 'efetivo_sql' AND ativa ORDER BY id LIMIT 1").fetchone()
    q = linha_sql["parametros"] if linha_sql else {}
    sql = {"motor": q.get("motor") or "sqlserver", "host": q.get("host") or "",
           "porta": q.get("porta"), "banco": q.get("banco") or "", "usuario": q.get("usuario") or "",
           "senha_definida": bool(q.get("senha_cifrada")), "query_definida": bool(q.get("query_cifrada")),
           "ultimo_teste_em": linha_sql["ultimo_teste_em"] if linha_sql else None,
           "ultimo_teste_ok": linha_sql["ultimo_teste_ok"] if linha_sql else None,
           "ultimo_teste_msg": linha_sql["ultimo_teste_msg"] if linha_sql else None}
    if not linha:
        return {"fonte": fonte, "sql": sql, "efetivo": estado, "url": "https://api.psuite.app.br",
                "filtro": FILTRO_PADRAO, "tamanho_pagina": 200, "token_definido": False,
                "ultima_sincronizacao": None}
    p = linha["parametros"]
    return {"fonte": fonte, "sql": sql, "efetivo": estado,
            "url": p.get("url") or "", "filtro": {**FILTRO_PADRAO, **(p.get("filtro") or {})},
            "tamanho_pagina": p.get("tamanho_pagina") or 200,
            "token_definido": bool(p.get("token_cifrado")),
            "ultima_sincronizacao": p.get("ultima_sincronizacao"),
            "ultimo_teste_em": linha["ultimo_teste_em"], "ultimo_teste_ok": linha["ultimo_teste_ok"],
            "ultimo_teste_msg": linha["ultimo_teste_msg"]}


@router.put("/psuite/fonte")
def gravar_fonte(dados: PedidoFonte, request: Request):
    """Troca a fonte do efetivo (API do PSuite ↔ consulta SQL); exige a fonte escolhida configurada."""
    usuario = exigir_admin(request)
    if dados.fonte not in ("psuite", "sql"):
        raise HTTPException(422, 'Fonte inválida: use "psuite" ou "sql".')
    with bd.pool.connection() as con:
        _parametros_fonte(con, dados.fonte)   # 503 claro se a fonte escolhida não está configurada
        con.execute(
            "INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES ('fonte_efetivo', %s::jsonb, "
            "'De onde vem o efetivo das matrículas do app: \"psuite\" (API) ou \"sql\" (consulta num banco de dados)') "
            "ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, atualizado_por = %s",
            (json.dumps(dados.fonte), usuario["id"]))
        _auditar(con, "psuite.fonte_alterada", usuario["id"], dados.fonte, _ip(request))
    rotulo = "consulta SQL no banco de dados" if dados.fonte == "sql" else "API do PSuite"
    return {"fonte": dados.fonte, "mensagem": f"O efetivo passa a vir da {rotulo}."}


@router.put("/psuite/sql")
def gravar_sql(dados: ConfiguracaoSql, request: Request):
    """Grava a conexão SQL do efetivo. A senha e a consulta são cifradas e NÃO voltam ao navegador:
    vazio mantém o que já está salvo. A consulta precisa ser um SELECT (ou WITH)."""
    usuario = exigir_admin(request)
    if dados.motor not in MOTORES:
        raise HTTPException(422, f"Banco inválido: use {', '.join(sorted(MOTORES))}.")
    host = (dados.host or "").strip()
    if not host:
        raise HTTPException(422, "Informe o servidor (host) do banco do efetivo.")
    if dados.porta is not None and not 1 <= dados.porta <= 65535:
        raise HTTPException(422, "Porta entre 1 e 65535 (ou vazia para a padrão do banco).")
    banco, usuario_bd = (dados.banco or "").strip(), (dados.usuario or "").strip()
    if not banco or not usuario_bd:
        raise HTTPException(422, "Informe o banco de dados e o usuário.")

    novos = {"motor": dados.motor, "host": host, "porta": dados.porta, "banco": banco, "usuario": usuario_bd}
    if (dados.senha or "").strip():
        novos["senha_cifrada"] = segredos.cifrar(dados.senha.strip())
    query = (dados.query or "").strip()
    if query:
        if not re.match(r"(?is)^\s*(select|with)\b", query):
            raise HTTPException(422, "A consulta precisa começar com SELECT (ou WITH) — ela só lê o efetivo.")
        novos["query_cifrada"] = segredos.cifrar(query)

    with bd.pool.connection() as con:
        atualizado = con.execute(
            "UPDATE sistema.conexoes SET parametros = parametros || %s::jsonb, atualizado_por = %s "
            "WHERE tipo = 'efetivo_sql' AND ativa",
            (json.dumps(novos), usuario["id"])).rowcount
        if not atualizado:
            con.execute(
                "INSERT INTO sistema.conexoes (tipo, nome, parametros, atualizado_por) "
                "VALUES ('efetivo_sql', 'Efetivo (consulta SQL)', %s::jsonb, %s)",
                (json.dumps(novos), usuario["id"]))
        _auditar(con, "psuite.sql_alterado", usuario["id"],
                 f"{dados.motor} {host}/{banco}" + (" +senha" if "senha_cifrada" in novos else "")
                 + (" +query" if "query_cifrada" in novos else ""), _ip(request))
    partes = [p for p, tem in (("senha", "senha_cifrada" in novos), ("consulta", "query_cifrada" in novos)) if tem]
    return {"mensagem": "Conexão SQL gravada" + (f" ({' e '.join(partes)} cifradas — não poderão ser lidas "
                                                 "de volta; para trocar, cole de novo)" if partes else "") + ".",
            "senha_definida": bool(dados.senha) or None, "query_definida": bool(query) or None}


@router.put("/psuite/configuracao")
def gravar_configuracao(dados: ConfiguracaoPSuite, request: Request):
    """Grava url/filtro e, se veio, o token (cifrado). Com token novo, testa o login antes:
    token errado não substitui um que funciona."""
    usuario = exigir_admin(request)
    url = (dados.url or "").strip().rstrip("/")
    if not re.match(r"^https?://[^\s]+$", url):
        raise HTTPException(422, "Informe a URL da API do PSuite (ex.: https://api.psuite.app.br).")
    filtro = {**FILTRO_PADRAO, **(dados.filtro or {})}
    if not isinstance(filtro.get("SITUAC"), list):
        raise HTTPException(422, 'O filtro SITUAC precisa ser uma lista (ex.: ["Normal"]).')
    tamanho = dados.tamanho_pagina or 200
    if not 1 <= tamanho <= 1000:
        raise HTTPException(422, "Tamanho de página entre 1 e 1000.")

    token = (dados.token or "").strip()
    novos = {"url": url, "filtro": filtro, "tamanho_pagina": tamanho}
    if token:
        _sessao.update(token="", expira_em=0.0)
        _post_psuite(url, "/login", {"token": token}, None, "o login")   # 502 claro se o token é inválido
        novos["token_cifrado"] = segredos.cifrar(token)

    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.conexoes SET parametros = parametros || %s::jsonb, "
            "ultimo_teste_em = CASE WHEN %s THEN now() ELSE ultimo_teste_em END, "
            "ultimo_teste_ok = CASE WHEN %s THEN true ELSE ultimo_teste_ok END, "
            "ultimo_teste_msg = CASE WHEN %s THEN 'Login aceito pelo PSuite.' ELSE ultimo_teste_msg END, "
            "atualizado_por = %s WHERE tipo = 'psuite' AND ativa",
            (json.dumps(novos), bool(token), bool(token), bool(token), usuario["id"]),
        )
        _auditar(con, "psuite.configuracao_alterada", usuario["id"], url, _ip(request))
    _sessao.update(url="", token="", expira_em=0.0)
    return {"mensagem": ("Token testado no PSuite e salvo cifrado. " if token else "") + "Configuração gravada.",
            "token_definido": bool(token) or None}


@router.post("/psuite/testar")
def testar(request: Request, dados: PedidoTeste | None = None):
    """Testa a fonte do efetivo (a ativa, ou a indicada em {fonte}): no PSuite faz login + primeira
    página e mostra os campos que a API devolve; no SQL executa a consulta e confere as colunas."""
    usuario = exigir_admin(request)
    fonte = (dados.fonte if dados and dados.fonte else None)
    if fonte not in (None, "psuite", "sql"):
        raise HTTPException(422, 'Fonte inválida: use "psuite" ou "sql".')
    with bd.pool.connection() as con:
        fonte = fonte or _fonte_efetivo(con)
        parametros = _parametros_fonte(con, fonte)
    try:
        if fonte == "sql":
            todos, campos = _consultar_sql(parametros)
            resultado = {"ok": True,
                         "mensagem": f"Consulta SQL executada: {len(todos)} pessoa(s) no efetivo.",
                         "exemplo": todos[0] if todos else None, "campos": campos}
        else:
            resposta = _consultar(parametros, 1, 5)
            lote = _extrair_lista(resposta)
            resultado = {"ok": True,
                         "mensagem": f"PSuite respondeu: {len(lote)} pessoa(s) na primeira página de teste.",
                         "exemplo": _pessoa(lote[0]) if lote else None,
                         "campos": sorted(lote[0].keys()) if lote else
                                   (sorted(resposta.keys()) if isinstance(resposta, dict) else [])}
    except HTTPException as erro:
        resultado = {"ok": False, "mensagem": str(erro.detail)}
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.conexoes SET ultimo_teste_em = now(), ultimo_teste_ok = %s, ultimo_teste_msg = %s "
            "WHERE tipo = %s AND ativa",
            (resultado["ok"], resultado["mensagem"][:300], "efetivo_sql" if fonte == "sql" else "psuite"))
        _auditar(con, "psuite.testado", usuario["id"],
                 f"{fonte}: " + ("ok" if resultado["ok"] else "falhou"), _ip(request))
    return {**resultado, "fonte": fonte}


@router.get("/psuite/efetivo")
def efetivo(request: Request, pagina: int = 1, tamanho: int = 25,
            nome: str = "", matricula: str = "", situacao: str = ""):
    """Efetivo GRAVADO no PostgreSQL local (sistema.efetivo) para a tela (admin), com o estado da
    conta de cada pessoa no app: é desta lista que o administrador SELECIONA quem terá o acesso
    ao /campo/. A fonte (PSuite/SQL) só é consultada na atualização — POST /psuite/atualizar."""
    exigir_admin(request)
    nome, matricula, situacao = nome.strip(), matricula.strip(), situacao.strip()
    pagina, tamanho = max(pagina, 1), min(max(tamanho, 1), 200)
    with bd.pool.connection() as con:
        fonte = _fonte_efetivo(con)
        estado = _estado_efetivo(con)
        filtros = {"nome": nome, "matricula": matricula.lower(), "situacao": situacao,
                   "limite": tamanho, "inicio": (pagina - 1) * tamanho}
        lote = con.execute(
            "SELECT matricula, nome, funcao, cc, situacao, email FROM sistema.efetivo "
            "WHERE (%(nome)s = '' OR nome ILIKE '%%' || %(nome)s || '%%') "
            "AND (%(matricula)s = '' OR matricula = %(matricula)s) "
            "AND (%(situacao)s = '' OR lower(situacao) = lower(%(situacao)s)) "
            "ORDER BY nome, matricula LIMIT %(limite)s OFFSET %(inicio)s", filtros).fetchall()
        situacoes = [l["situacao"] for l in con.execute(
            "SELECT DISTINCT situacao FROM sistema.efetivo WHERE situacao <> '' ORDER BY situacao").fetchall()]

    perfis = None   # estado da conta de cada pessoa no app (local, ou Supabase se ainda ligado)
    try:
        with bd.pool.connection() as con:
            if _supabase_desligado(con):
                perfis = {c["matricula"].lower(): c for c in contas.listar_perfis(con)}
            else:
                perfis = {c["matricula"].lower(): c for c in _listar_perfis(_conexao_supabase(con))}
    except HTTPException:
        pass
    itens = []
    for pessoa in lote:
        pessoa = dict(pessoa)
        conta = perfis.get(pessoa["matricula"]) if perfis else None
        pessoa["conta"] = (None if perfis is None else
                           "ativa" if (conta and conta["ativo"]) else
                           "desativada" if conta else "sem conta")
        pessoa["papel"] = conta["papel"] if conta else None
        itens.append(pessoa)
    return {"pagina": pagina, "fonte": fonte, "itens": itens, "situacoes": situacoes,
            "contas_visiveis": perfis is not None, "efetivo": estado}


# ---------------------------------------------------------------- atualização do efetivo local
@router.post("/psuite/atualizar")
def atualizar_efetivo(request: Request):
    """Consulta a fonte ativa (PSuite ou SQL) e SUBSTITUI o efetivo gravado em sistema.efetivo.
    É o único caminho que fala com a fonte — a busca e a liberação leem sempre do banco local."""
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        fonte = _fonte_efetivo(con)
        parametros = _parametros_fonte(con, fonte)
    info = _gravar_efetivo(_carregar_efetivo(fonte, parametros), fonte, usuario["email"])
    with bd.pool.connection() as con:
        _auditar(con, "psuite.efetivo_atualizado", usuario["id"],
                 f"{fonte}: {info['total']} pessoa(s)", _ip(request))
    rotulo = "consulta SQL" if fonte == "sql" else "API do PSuite"
    extra = (f" {info['aviso_email']}" if info.get("aviso_email") else
             f" E-mails do AD (Notes = matrícula): {info.get('com_email', 0)} pessoa(s).")
    return {**info, "mensagem": f"Efetivo atualizado da {rotulo}: {info['total']} pessoa(s) "
                                "gravadas no PostgreSQL." + extra}


@router.put("/config/efetivo-agendado")
def gravar_agenda_efetivo(dados: AgendaEfetivo, request: Request):
    """Atualização automática do efetivo: até 2 horários por dia (fuso de São Paulo), na mesma tela."""
    usuario = exigir_admin(request)
    horarios: list[str] = []
    for horario in dados.horarios:
        horario = (horario or "").strip()
        if not horario:
            continue
        if not RE_HORARIO.match(horario):
            raise HTTPException(422, f'Horário inválido: "{horario}". Use o formato HH:MM (ex.: 05:30).')
        if horario not in horarios:
            horarios.append(horario)
    if len(horarios) > 2:
        raise HTTPException(422, "No máximo 2 horários por dia.")
    if dados.ativa and not horarios:
        raise HTTPException(422, "Para ligar a atualização automática, informe pelo menos um horário.")

    agenda = {"ativa": dados.ativa, "horarios": sorted(horarios)}
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.configuracoes SET valor = %s::jsonb, atualizado_por = %s "
            "WHERE chave = 'efetivo_agendado'", (json.dumps(agenda), usuario["id"]))
        _auditar(con, "psuite.agenda_alterada", usuario["id"], json.dumps(agenda), _ip(request))
    _slots_efetivo_falha.clear()
    proxima = _proxima_execucao(agenda)
    mensagem = ("Atualização automática do efetivo desligada." if not agenda["ativa"] else
                f"Atualização automática ligada ({' e '.join(agenda['horarios'])}, horário de São Paulo). "
                "A cada horário, o efetivo da fonte substitui o gravado no banco.")
    return {"agenda": agenda, "proxima": proxima.isoformat() if proxima else None, "mensagem": mensagem}


_slots_efetivo_falha: set[str] = set()   # evita repetir a mesma falha a cada 30 s dentro da janela


def _tique_efetivo():
    with bd.pool.connection() as con:
        agenda = _agenda_efetivo(con)
        if not agenda["ativa"]:
            return
        agora = datetime.datetime.now(FUSO)
        ultima = bd.configuracao(con, "efetivo_atualizacao")
        pendente = None
        for horario in agenda["horarios"]:
            hora, minuto = map(int, horario.split(":"))
            alvo = agora.replace(hour=hora, minute=minuto, second=0, microsecond=0)
            if not (alvo <= agora < alvo + datetime.timedelta(minutes=JANELA_MIN)):
                continue
            slot = alvo.isoformat()
            if slot in _slots_efetivo_falha:
                continue
            # Já houve atualização (manual ou agendada) desde o horário? Então este slot está atendido.
            em = ultima.get("em") if isinstance(ultima, dict) else None
            if em:
                try:
                    feita = datetime.datetime.fromisoformat(em)
                    if feita.tzinfo is None and alvo.tzinfo is not None:
                        feita = feita.replace(tzinfo=alvo.tzinfo)
                    if feita >= alvo:
                        continue
                except ValueError:
                    pass
            pendente = (slot, horario)
            break
        fonte = _fonte_efetivo(con) if pendente else None
    if not pendente:
        return
    slot, horario = pendente
    try:
        with bd.pool.connection() as con:
            parametros = _parametros_fonte(con, fonte)
        info = _gravar_efetivo(_carregar_efetivo(fonte, parametros), fonte, "agendamento")
        with bd.pool.connection() as con:
            _auditar(con, "psuite.efetivo_agendado", None,
                     f"{horario}: {info['total']} pessoa(s) ({fonte})", None)
    except HTTPException as erro:
        _slots_efetivo_falha.add(slot)
        with bd.pool.connection() as con:
            _auditar(con, "psuite.efetivo_agendado_falhou", None, f"{horario}: {erro.detail}"[:300], None)


def agendador_efetivo():
    """Thread iniciada na subida da API: confere a agenda do efetivo a cada 30 s."""
    while not parar_agendador.wait(30):
        try:
            _tique_efetivo()
        except Exception as erro:   # o agendador nunca morre por um tique com problema
            print(f"[efetivo agendado] tique falhou: {erro}", flush=True)


# ---------------------------------------------------------------- operações de conta (local × Supabase)
def _criar_operador(m: str, nome: str, dominio: str, desligado: bool, parametros_sb) -> None:
    """Cria a conta do operador. Senha padrão = matrícula + primeiro nome; troca obrigatória no 1º acesso."""
    senha = contas.senha_padrao(m, nome)
    if desligado:
        with bd.pool.connection() as con:
            contas.criar_operador(con, m, nome, senha, dominio, trocar_senha=True)
        return
    user_id = _criar_conta(parametros_sb, f"{m}@{dominio}", senha)
    try:
        _supabase(parametros_sb, "POST", "/rest/v1/perfis",
                  corpo={"user_id": user_id, "matricula": m, "nome": nome, "papel": "operador", "ativo": True})
    except HTTPException:
        _supabase(parametros_sb, "DELETE", f"/auth/v1/admin/users/{user_id}")
        raise


def _reativar_conta(m: str, nome: str, desligado: bool, parametros_sb) -> None:
    if desligado:
        with bd.pool.connection() as con:
            contas.reativar_operador(con, m, nome)   # mantém a senha; não força nova troca
        return
    perfil, _ = _supabase(parametros_sb, "GET",
                          f"/rest/v1/perfis?select=user_id&matricula=eq.{urllib.parse.quote(m)}")
    _supabase(parametros_sb, "PUT", f"/auth/v1/admin/users/{perfil[0]['user_id']}", corpo={"ban_duration": "none"})
    _supabase(parametros_sb, "PATCH", f"/rest/v1/perfis?matricula=eq.{urllib.parse.quote(m)}",
              corpo={"ativo": True, "nome": nome})


def _revogar_conta(m: str, desligado: bool, parametros_sb) -> None:
    if desligado:
        with bd.pool.connection() as con:
            contas.desativar_operador(con, m)
        return
    perfil, _ = _supabase(parametros_sb, "GET",
                          f"/rest/v1/perfis?select=user_id&matricula=eq.{urllib.parse.quote(m)}")
    _supabase(parametros_sb, "PUT", f"/auth/v1/admin/users/{perfil[0]['user_id']}", corpo={"ban_duration": "876000h"})
    _supabase(parametros_sb, "PATCH", f"/rest/v1/perfis?matricula=eq.{urllib.parse.quote(m)}", corpo={"ativo": False})


# ---------------------------------------------------------------- acesso ao app de campo (seleção)
@router.post("/psuite/acesso")
def acesso(dados: PedidoAcesso, request: Request):
    """Libera ou revoga o acesso ao app de campo (/campo/) para as pessoas SELECIONADAS do
    efetivo. Liberar confere a matrícula no efetivo GRAVADO no banco (sistema.efetivo) e cria
    a conta (operador, com a senha inicial) ou reativa a existente; revogar desativa (a conta
    some do acesso, não do banco). Contas de administrador nunca são revogadas por aqui."""
    usuario = exigir_admin(request)
    if dados.acao not in ("liberar", "revogar"):
        raise HTTPException(422, 'Ação inválida: use "liberar" ou "revogar".')
    matriculas = []
    for m in dados.matriculas:
        m = (m or "").strip().lower()
        if m and m not in matriculas:
            if not RE_MATRICULA.match(m):
                raise HTTPException(422, f"Matrícula inválida: {m}")
            matriculas.append(m)
    if not matriculas:
        raise HTTPException(422, "Selecione ao menos uma matrícula.")
    if len(matriculas) > 200:
        raise HTTPException(422, "No máximo 200 matrículas por vez.")

    with bd.pool.connection() as con:
        desligado = _supabase_desligado(con)
        if desligado:
            perfis = {c["matricula"].lower(): c for c in contas.listar_perfis(con)}
            dominio = "gpo.kwbrasil.com.br"   # Supabase desligado: não exige conexão ativa só para ler o domínio
            try:
                dominio = _conexao_supabase(con).get("email_dominio") or dominio
            except HTTPException:
                pass
        else:
            parametros_sb = _conexao_supabase(con)
            perfis = {c["matricula"].lower(): c for c in _listar_perfis(parametros_sb)}
            dominio = parametros_sb.get("email_dominio") or "gpo.kwbrasil.com.br"

    pessoas_local: dict[str, dict] = {}   # liberar confere as matrículas no efetivo gravado no banco
    if dados.acao == "liberar":
        with bd.pool.connection() as con:
            if not con.execute("SELECT 1 FROM sistema.efetivo LIMIT 1").fetchone():
                raise HTTPException(409, "O efetivo gravado no banco está vazio: use Atualizar efetivo agora "
                                         "(Configurações → Matrículas) antes de liberar acessos.")
            pessoas_local = {l["matricula"]: dict(l) for l in con.execute(
                "SELECT matricula, nome FROM sistema.efetivo WHERE matricula = ANY(%s)",
                (matriculas,)).fetchall()}

    def _pessoa_do_efetivo(m: str):
        return pessoas_local.get(m)

    feito = {"liberadas": 0, "reativadas": 0, "ja_liberadas": 0, "revogadas": 0, "ja_revogadas": 0, "falhas": []}

    for m in matriculas:
        conta = perfis.get(m)
        try:
            if dados.acao == "revogar":
                if not conta:
                    feito["falhas"].append(f"{m}: não tem conta no app")
                elif conta["papel"] == "admin":
                    feito["falhas"].append(f"{m}: conta de administrador — gerencie em Cadastros › Usuários do app")
                elif not conta["ativo"]:
                    feito["ja_revogadas"] += 1
                else:
                    _revogar_conta(m, desligado, locals().get("parametros_sb"))
                    feito["revogadas"] += 1
                continue

            # liberar: a pessoa precisa estar no efetivo da fonte ativa (conferida pela matrícula)
            if conta and conta["ativo"]:
                feito["ja_liberadas"] += 1
                continue
            pessoa = _pessoa_do_efetivo(m)
            if not pessoa or not pessoa["nome"]:
                feito["falhas"].append(f"{m}: não está no efetivo gravado no banco "
                                       "(atualize o efetivo se a pessoa for recente)")
                continue
            if conta:   # existe, mas desativada: reativa e atualiza o nome
                _reativar_conta(m, pessoa["nome"], desligado, locals().get("parametros_sb"))
                feito["reativadas"] += 1
            else:       # conta nova: senha padrão = matrícula + primeiro nome; troca obrigatória no 1º acesso
                _criar_operador(m, pessoa["nome"], dominio, desligado, locals().get("parametros_sb"))
                feito["liberadas"] += 1
        except HTTPException as erro:
            feito["falhas"].append(f"{m}: {erro.detail}")

    if dados.acao == "liberar":
        resumo = (f"{feito['liberadas']} acesso(s) liberados, {feito['reativadas']} reativado(s), "
                  f"{feito['ja_liberadas']} já tinham acesso")
    else:
        resumo = f"{feito['revogadas']} acesso(s) revogados, {feito['ja_revogadas']} já estavam revogados"
    if feito["falhas"]:
        resumo += f", {len(feito['falhas'])} falha(s)"
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.conexoes SET parametros = parametros || %s::jsonb WHERE tipo = 'psuite' AND ativa",
            (json.dumps({"ultima_sincronizacao": {
                "em": time.strftime("%Y-%m-%dT%H:%M:%S"), "por": usuario["email"], "resumo": resumo}}),))
        _auditar(con, f"psuite.acesso_{dados.acao[:7]}", usuario["id"],
                 f"{resumo} — {', '.join(matriculas[:20])}{'…' if len(matriculas) > 20 else ''}"[:300],
                 _ip(request))
    return {**feito, "acao": dados.acao, "mensagem": resumo + "."}

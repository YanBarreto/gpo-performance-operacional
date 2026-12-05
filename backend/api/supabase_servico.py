"""Conexão da API com o Supabase: SÓ a chave secreta (service_role), sem conta de serviço.

A chave é cadastrada em Configurações → Conexão Supabase (só administrador) e fica cifrada
em sistema.conexoes (segredos.py). Ela nunca vai ao navegador: o painel lê e grava pelo
servidor (/supabase/rpc, /supabase/tabela, /supabase/funcao — módulo dados.py). O app de
campo (/campo/) continua entrando direto no Supabase com matrícula + senha e a chave anon.
"""
import json
import urllib.error
import urllib.request

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

import bd
import segredos
from autenticacao import _auditar, _ip, exigir_admin, usuario_da_sessao

router = APIRouter(prefix="/api/v1")

# O painel é restrito a estes perfis; o operador usa o aplicativo de campo (/campo/).
PERFIS_PAINEL = ("administrador", "visualizador")


class ChaveSecreta(BaseModel):
    chave: str


def _conexao(con) -> dict:
    linha = con.execute(
        "SELECT parametros FROM sistema.conexoes WHERE tipo = 'supabase' AND ativa ORDER BY id LIMIT 1"
    ).fetchone()
    if not linha or not linha["parametros"].get("url"):
        raise HTTPException(503, "Nenhuma conexão Supabase ativa está configurada.")
    return linha["parametros"]


def credenciais_leitura(parametros: dict) -> tuple[dict, str]:
    """Cabeçalhos REST para a API falar com o Supabase **no servidor** (leitura do painel,
    cópia local, administração de contas). A chave secreta nunca vai ao navegador."""
    cifrada = parametros.get("service_role_cifrada")
    if not cifrada:
        raise HTTPException(503, "A chave secreta (service_role) do Supabase não está cadastrada. "
                                 "Administrador: cadastre em Configurações → Conexão Supabase.")
    try:
        chave = segredos.decifrar(cifrada)
    except segredos.ErroDeCifra:
        raise HTTPException(503, "A chave secreta do Supabase não pôde ser lida (o segredo do servidor "
                                 "mudou). Administrador: cadastre de novo em Configurações.")
    return {"apikey": chave, "Authorization": f"Bearer {chave}"}, "chave secreta (service_role)"


def _papel_da_chave(url: str, chave: str) -> str | None:
    """Chama public.papel_atual() com a chave: 'admin' = o banco já tem a migração que trata o
    service_role; null/erro = a migração 20261205 ainda não foi aplicada (npx supabase db push)."""
    pedido = urllib.request.Request(
        f"{url}/rest/v1/rpc/papel_atual", data=b"{}",
        headers={"apikey": chave, "Authorization": f"Bearer {chave}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(pedido, timeout=15) as resposta:
            corpo = resposta.read().decode("utf-8", "replace").strip().strip('"')
            return corpo if corpo and corpo != "null" else None
    except (urllib.error.HTTPError, OSError, ValueError):
        return None


def _testar_chave_secreta(url: str, chave: str) -> int:
    """Confere a chave com uma contagem limit=0 em docs (nenhuma linha trafega)."""
    pedido = urllib.request.Request(
        f"{url}/rest/v1/docs?select=store",
        headers={"apikey": chave, "Authorization": f"Bearer {chave}",
                 "Range-Unit": "items", "Range": "0-0", "Prefer": "count=exact"},
    )
    try:
        with urllib.request.urlopen(pedido, timeout=15) as resposta:
            total = (resposta.headers.get("Content-Range") or "").split("/")[-1]
        return int(total) if total.isdigit() else 0
    except urllib.error.HTTPError as erro:
        raise HTTPException(502, f"O Supabase recusou a chave (HTTP {erro.code}). Confira se copiou a chave "
                                 "secreta (service_role) inteira, sem espaços.") from erro
    except OSError as erro:
        raise HTTPException(502, "Não foi possível falar com o Supabase. Confira a rede do servidor.") from erro


def _ultima_copia_ok(con):
    return con.execute(
        "SELECT id, concluido_em FROM sistema.copias "
        "WHERE status IN ('sucesso', 'sucesso_com_avisos') ORDER BY id DESC LIMIT 1").fetchone()


@router.get("/supabase/sessao")
def sessao_supabase(request: Request):
    """Para o painel: de onde ler os dados. "api" = a API repassa o Supabase ao vivo (chave
    secreta no servidor); "postgres" = a API serve a cópia local. Nenhum token vai ao navegador."""
    usuario = usuario_da_sessao(request)
    if not usuario:
        raise HTTPException(401, "Entre para continuar.")
    if usuario["perfil"] not in PERFIS_PAINEL:
        raise HTTPException(403, "O painel é restrito a administradores e visualizadores. "
                                 "O seu perfil usa o aplicativo de campo (endereço /campo/).")
    quem = {"nome": usuario["nome"], "email": usuario["email"], "perfil": usuario["perfil"]}
    with bd.pool.connection() as con:
        fonte = bd.configuracao(con, "fonte_dados_ativa") or "supabase"
        if fonte == "postgres":
            copia = _ultima_copia_ok(con)
            return {"fonte": "postgres",
                    "copia": {"id": copia["id"], "concluido_em": copia["concluido_em"].isoformat()}
                             if copia else None,
                    "usuario": quem}
        parametros = _conexao(con)
    credenciais_leitura(parametros)   # sem a chave cadastrada: 503 com instrução clara
    return {"fonte": "api", "url": parametros["url"], "usuario": quem}


@router.get("/supabase/chave-secreta")
def ver_chave_secreta(request: Request):
    """Para a tela: se há chave secreta cadastrada (a chave em si nunca é devolvida)."""
    exigir_admin(request)
    with bd.pool.connection() as con:
        parametros = _conexao(con)
    return {"definida": bool(parametros.get("service_role_cifrada")), "url": parametros["url"]}


@router.put("/supabase/chave-secreta")
def gravar_chave_secreta(dados: ChaveSecreta, request: Request):
    """Cadastra a chave secreta (service_role) do projeto Supabase, cifrada no banco do sistema.
    Antes de gravar, a API testa a chave com uma contagem sem linhas."""
    usuario = exigir_admin(request)
    chave = (dados.chave or "").strip()
    if not chave or " " in chave:
        raise HTTPException(422, "Cole a chave secreta (service_role) do projeto, sem espaços.")

    with bd.pool.connection() as con:
        parametros = _conexao(con)
    total = _testar_chave_secreta(parametros["url"], chave)
    papel = _papel_da_chave(parametros["url"], chave)

    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.conexoes SET parametros = parametros || %s::jsonb "
            "WHERE tipo = 'supabase' AND ativa",
            (json.dumps({"service_role_cifrada": segredos.cifrar(chave)}),),
        )
        _auditar(con, "chave_secreta.atualizada", usuario["id"], "supabase", _ip(request))
    mensagem = f"Chave aceita pelo Supabase ({total} documento(s) visíveis) e salva cifrada."
    if papel == "admin":
        mensagem += " O painel e a cópia local já podem usá-la."
    else:
        mensagem += (" ATENÇÃO: o banco do Supabase ainda está sem a migração 20261205 — o painel vai "
                     "falhar ao ler os dados (\"acesso negado\") até rodar `npx supabase db push` no projeto.")
    return {"mensagem": mensagem, "definida": True, "migracao_ok": papel == "admin"}


@router.delete("/supabase/chave-secreta")
def remover_chave_secreta(request: Request):
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        con.execute("UPDATE sistema.conexoes SET parametros = parametros - 'service_role_cifrada' "
                    "WHERE tipo = 'supabase' AND ativa")
        _auditar(con, "chave_secreta.removida", usuario["id"], "supabase", _ip(request))
    return {"mensagem": "Chave secreta removida. O painel pelo login corporativo deixa de ler o Supabase "
                        "até cadastrar outra (a cópia local, se houver, continua disponível).",
            "definida": False}

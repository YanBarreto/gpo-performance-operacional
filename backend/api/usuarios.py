"""Usuários e perfis do painel (Configurações → Usuários): só administradores veem e alteram.

Estes são os usuários do SISTEMA (login híbrido da API). As contas do app de campo
(matrícula + senha no Supabase Auth) continuam em Cadastros → Usuários do app.

Proteções: o último administrador ativo não pode ser desativado nem rebaixado, e o
administrador não altera o próprio acesso (outro administrador precisa fazer isso).
"""
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

import bd
from autenticacao import RE_EMAIL, _auditar, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")

PERFIS = ("administrador", "operador", "visualizador")
CAMPOS = ("id, email, nome, perfil, ativo, ultimo_login_em, ultimo_provedor, "
          "senha_hash IS NOT NULL AS conta_local")


class NovoUsuario(BaseModel):
    email: str
    nome: str | None = None
    perfil: str = "visualizador"


class EdicaoUsuario(BaseModel):
    nome: str | None = None
    perfil: str | None = None
    ativo: bool | None = None


def _linha(u: dict) -> dict:
    return {**u, "ultimo_login_em": u["ultimo_login_em"].isoformat() if u["ultimo_login_em"] else None}


@router.get("/usuarios")
def listar_usuarios(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        linhas = con.execute(f"SELECT {CAMPOS} FROM sistema.usuarios ORDER BY ativo DESC, email").fetchall()
    return [_linha(u) for u in linhas]


@router.post("/usuarios", status_code=201)
def criar_usuario(dados: NovoUsuario, request: Request):
    admin = exigir_admin(request)
    email = (dados.email or "").strip().lower()
    if not RE_EMAIL.match(email):
        raise HTTPException(422, "Informe um e-mail válido (nome@conorte-br.com).")
    if dados.perfil not in PERFIS:
        raise HTTPException(422, "Perfil inválido. Use administrador, operador ou visualizador.")

    with bd.pool.connection() as con:
        dominios = bd.configuracao(con, "dominios_permitidos") or []
        if dominios and email.split("@")[1] not in dominios:
            raise HTTPException(422, f"Só e-mails @{' ou @'.join(dominios)} podem entrar no sistema.")
        existente = con.execute("SELECT id FROM sistema.usuarios WHERE lower(email) = %s", (email,)).fetchone()
        if existente:
            raise HTTPException(409, "Este e-mail já está cadastrado.")
        usuario = con.execute(
            f"INSERT INTO sistema.usuarios (email, nome, perfil) VALUES (%s, %s, %s) RETURNING {CAMPOS}",
            (email, (dados.nome or "").strip()[:120] or None, dados.perfil),
        ).fetchone()
        _auditar(con, "usuario.criado", admin["id"], email, _ip(request))
    return _linha(usuario)


@router.patch("/usuarios/{usuario_id}")
def editar_usuario(usuario_id: int, dados: EdicaoUsuario, request: Request):
    admin = exigir_admin(request)
    if dados.perfil is not None and dados.perfil not in PERFIS:
        raise HTTPException(422, "Perfil inválido. Use administrador, operador ou visualizador.")
    if dados.nome is None and dados.perfil is None and dados.ativo is None:
        raise HTTPException(422, "Nada para alterar.")

    with bd.pool.connection() as con:
        alvo = con.execute(
            f"SELECT {CAMPOS} FROM sistema.usuarios WHERE id = %s", (usuario_id,)
        ).fetchone()
        if not alvo:
            raise HTTPException(404, "Usuário não encontrado.")

        mexe_no_acesso = (dados.ativo is not None and dados.ativo != alvo["ativo"]) or \
                         (dados.perfil is not None and dados.perfil != alvo["perfil"])
        if mexe_no_acesso and alvo["id"] == admin["id"]:
            raise HTTPException(409, "Você não pode alterar o próprio perfil ou acesso. "
                                     "Peça a outro administrador.")
        perde_admin = alvo["perfil"] == "administrador" and alvo["ativo"] and \
                      ((dados.ativo is False) or (dados.perfil is not None and dados.perfil != "administrador"))
        if perde_admin:
            outros = con.execute(
                "SELECT count(*) AS n FROM sistema.usuarios "
                "WHERE perfil = 'administrador' AND ativo AND id <> %s",
                (alvo["id"],),
            ).fetchone()["n"]
            if outros == 0:
                raise HTTPException(409, "Este é o último administrador ativo. Promova outro antes.")

        usuario = con.execute(
            "UPDATE sistema.usuarios SET nome = coalesce(%s, nome), perfil = coalesce(%s, perfil), "
            f"ativo = coalesce(%s, ativo), atualizado_em = now() WHERE id = %s RETURNING {CAMPOS}",
            ((dados.nome or '').strip()[:120] or None if dados.nome is not None else None,
             dados.perfil, dados.ativo, usuario_id),
        ).fetchone()
        _auditar(con, "usuario.atualizado", admin["id"], alvo["email"], _ip(request))
    return _linha(usuario)


@router.get("/auditoria")
def listar_auditoria(request: Request, limite: int = 100):
    """Últimos eventos de auditoria (Configurações → Auditoria; só administrador): os do sistema
    (logins, configurações, importações — sistema.auditoria) e os de dados (quem gravou ou
    excluiu cadastros e apontamentos — public.auditoria, preenchida pelo sync_push)."""
    exigir_admin(request)
    limite = max(1, min(500, limite))
    with bd.pool.connection() as con:
        linhas = con.execute(
            "SELECT em, acao, alvo, ip, usuario FROM ("
            "  SELECT a.em, a.acao, a.alvo, a.ip::text AS ip, u.email AS usuario"
            "    FROM sistema.auditoria a LEFT JOIN sistema.usuarios u ON u.id = a.usuario_id"
            "  UNION ALL"
            "  SELECT d.quando, CASE WHEN d.acao = 'put' THEN 'dados.gravou' ELSE 'dados.excluiu' END,"
            "         d.store || ' · ' || d.doc_id, NULL, d.usuario"
            "    FROM public.auditoria d"
            ") t ORDER BY em DESC LIMIT %s", (limite,),
        ).fetchall()
    return [{**l, "em": l["em"].isoformat()} for l in linhas]

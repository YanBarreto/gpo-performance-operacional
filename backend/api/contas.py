"""Contas do app de campo NO POSTGRES LOCAL (sem Supabase Auth) e a sessão do operador.

Desligado o Supabase (sistema.configuracoes → supabase_desligado), as contas dos operadores
vivem em public.perfis (com a senha em senha_hash) e a identidade em auth.users (shim local).
A senha padrão de uma conta nova é `matrícula + primeiro nome` (sem acento, minúsculo); no
primeiro acesso o operador é obrigado a trocá-la (perfis.trocar_senha).

A API, ao agir COMO um operador numa chamada SQL, define o GUC request.jwt.claim.sub com o
user_id dele (ver dados.py): auth.uid() passa a devolvê-lo e papel_atual()/sync_push/sync_pull/
meu_perfil enxergam o operador, com o papel 'operador', sem que as funções mudem.
"""
import base64
import hashlib
import secrets
import unicodedata

from fastapi import Request

import bd

COOKIE_CAMPO = "gpo_campo"


# ---------------------------------------------------------------- senha
def gerar_hash(senha: str) -> str:
    """PBKDF2-SHA256 no mesmo formato de sistema.usuarios.senha_hash (pbkdf2_sha256$it$salt$hash)."""
    salt = secrets.token_bytes(16)
    derivado = hashlib.pbkdf2_hmac("sha256", senha.encode(), salt, 600000)
    return "pbkdf2_sha256$600000$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(derivado).decode()


def _sem_acento(texto: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(c))


def senha_padrao(matricula: str, nome: str) -> str:
    """matrícula + primeiro nome, sem acento e em minúsculas (ex.: '00123' + 'Ana Silva' → '00123ana')."""
    primeiro = (_sem_acento(nome or "").strip().split() or [""])[0]
    primeiro = "".join(c for c in primeiro if c.isalnum()).lower()
    return (matricula or "").strip().lower() + primeiro


# ---------------------------------------------------------------- contas (public.perfis + auth.users)
def listar_perfis(con) -> list:
    """Mesma forma que o painel espera (compatível com o _listar_perfis do modo Supabase)."""
    linhas = con.execute(
        "SELECT matricula, nome, papel, ativo, responsavel_id FROM public.perfis ORDER BY nome"
    ).fetchall()
    return [{"matricula": p["matricula"], "nome": p["nome"], "papel": p["papel"],
             "ativo": p["ativo"], "responsavelId": p.get("responsavel_id") or ""} for p in linhas]


def perfil_por_matricula(con, matricula: str):
    return con.execute(
        "SELECT user_id, matricula, nome, papel, ativo FROM public.perfis WHERE matricula = %s",
        (matricula,)).fetchone()


def _garantir_auth_user(con, email: str) -> str:
    """Cria (ou reaproveita) a linha em auth.users para a conta e devolve o user_id (uuid)."""
    linha = con.execute("SELECT id FROM auth.users WHERE lower(email) = lower(%s)", (email,)).fetchone()
    if linha:
        return str(linha["id"])
    return str(con.execute("INSERT INTO auth.users (email) VALUES (%s) RETURNING id", (email,)).fetchone()["id"])


def criar_operador(con, matricula: str, nome: str, senha: str, dominio: str,
                   papel: str = "operador", responsavel_id: str | None = None,
                   trocar_senha: bool = True) -> str:
    """Cria a conta do operador no Postgres local. Devolve o user_id."""
    email = f"{matricula.lower()}@{dominio}"
    user_id = _garantir_auth_user(con, email)
    con.execute(
        "INSERT INTO public.perfis (user_id, matricula, nome, papel, ativo, responsavel_id, "
        "senha_hash, trocar_senha, senha_atualizada_em) "
        "VALUES (%s, %s, %s, %s, true, %s, %s, %s, NULL)",
        (user_id, matricula, nome, papel, responsavel_id, gerar_hash(senha), trocar_senha))
    return user_id


def reativar_operador(con, matricula: str, nome: str, senha: str | None = None,
                      trocar_senha: bool | None = None) -> None:
    """Reativa uma conta desativada; opcionalmente redefine a senha (volta a exigir troca)."""
    campos = ["ativo = true", "nome = %s"]
    valores: list = [nome]
    if senha is not None:
        campos += ["senha_hash = %s", "trocar_senha = %s", "senha_atualizada_em = NULL"]
        valores += [gerar_hash(senha), True if trocar_senha is None else trocar_senha]
    valores.append(matricula)
    con.execute(f"UPDATE public.perfis SET {', '.join(campos)} WHERE matricula = %s", valores)


def desativar_operador(con, matricula: str) -> None:
    con.execute("UPDATE public.perfis SET ativo = false WHERE matricula = %s", (matricula,))


def definir_senha(con, user_id: str, senha: str, trocar_senha: bool = False) -> None:
    con.execute(
        "UPDATE public.perfis SET senha_hash = %s, trocar_senha = %s, senha_atualizada_em = now() "
        "WHERE user_id = %s", (gerar_hash(senha), trocar_senha, user_id))


# ---------------------------------------------------------------- sessão do operador (cookie próprio)
def _token_hash(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def emitir_sessao(con, perfil_id: str, request: Request) -> tuple[str, int]:
    """Cria a sessão de campo e devolve (token, segundos de validade) para o cookie."""
    horas = int(bd.configuracao(con, "sessao_horas") or 12)
    token = secrets.token_urlsafe(32)
    ip = request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (
        request.client.host if request.client else None)
    con.execute(
        "INSERT INTO sistema.sessoes_campo (perfil_id, token_hash, expira_em, ip, user_agent) "
        "VALUES (%s, %s, now() + make_interval(hours => %s::int), %s, %s)",
        (perfil_id, _token_hash(token), horas, ip, request.headers.get("user-agent")))
    return token, horas * 3600


def operador_da_sessao(con, request: Request):
    """Perfil do operador dono do cookie de campo, se a sessão está válida e a conta ativa."""
    token = request.cookies.get(COOKIE_CAMPO)
    if not token:
        return None
    return con.execute(
        "SELECT p.user_id, p.matricula, p.nome, p.papel, p.ativo, p.trocar_senha, p.responsavel_id, "
        "s.id AS sessao_id, s.expira_em "
        "FROM sistema.sessoes_campo s JOIN public.perfis p ON p.user_id = s.perfil_id "
        "WHERE s.token_hash = %s AND s.revogada_em IS NULL AND s.expira_em > now() AND p.ativo",
        (_token_hash(token),)).fetchone()


def revogar_sessoes(con, perfil_id: str, exceto: int | None = None) -> None:
    """Encerra as sessões de campo abertas da conta (exceto uma, se informada)."""
    con.execute(
        "UPDATE sistema.sessoes_campo SET revogada_em = now() "
        "WHERE perfil_id = %s AND revogada_em IS NULL AND (%s::bigint IS NULL OR id <> %s::bigint)",
        (perfil_id, exceto, exceto))


def encerrar_sessao(con, sessao_id: int) -> None:
    con.execute("UPDATE sistema.sessoes_campo SET revogada_em = now() WHERE id = %s", (sessao_id,))

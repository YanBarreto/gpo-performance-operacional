"""Login do app de campo (/campo/) contra o PostgreSQL local — sem Supabase Auth.

O operador entra com matrícula + senha; a conta vive em public.perfis (ver contas.py). No
primeiro acesso a senha é a padrão (matrícula + primeiro nome) e o app obriga a trocá-la
(perfis.trocar_senha): enquanto não trocar, as operações de dados são recusadas.
"""
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

import bd
import contas
from autenticacao import COOKIE_SEGURO, _auditar, _ip, _verificar_senha

router = APIRouter(prefix="/api/v1")


class LoginCampo(BaseModel):
    matricula: str
    senha: str


class TrocaSenha(BaseModel):
    senha_atual: str
    nova_senha: str


def _resumo(op) -> dict:
    return {"matricula": op["matricula"], "nome": op["nome"], "papel": op["papel"],
            "trocar_senha": op["trocar_senha"]}


@router.post("/campo/login")
def login(dados: LoginCampo, request: Request, response: Response):
    matricula = (dados.matricula or "").strip().lower()
    ip = _ip(request)
    if not matricula or not dados.senha:
        raise HTTPException(422, "Informe a matrícula e a senha.")
    with bd.pool.connection() as con:
        falhas = con.execute(
            "SELECT count(*) AS n FROM sistema.auditoria WHERE acao = 'campo.senha_errada' "
            "AND alvo = %s AND em > now() - interval '5 minutes'", (matricula,)).fetchone()["n"]
        if falhas >= 5:
            raise HTTPException(429, "Muitas tentativas. Aguarde 5 minutos e tente de novo.")

        perfil = con.execute(
            "SELECT user_id, matricula, nome, papel, ativo, trocar_senha, senha_hash "
            "FROM public.perfis WHERE matricula = %s", (matricula,)).fetchone()
        if not perfil or not perfil["senha_hash"] or not _verificar_senha(perfil["senha_hash"], dados.senha):
            _auditar(con, "campo.senha_errada", None, matricula, ip)
            con.commit()
            raise HTTPException(401, "Matrícula ou senha inválida, ou conta sem acesso. "
                                     "Peça o cadastro ao Planejamento.")
        if not perfil["ativo"]:
            raise HTTPException(403, "Seu acesso está desativado. Fale com o Planejamento.")

        token, max_age = contas.emitir_sessao(con, perfil["user_id"], request)
        _auditar(con, "campo.login", None, matricula, ip)
        response.set_cookie(contas.COOKIE_CAMPO, token, max_age=max_age, httponly=True,
                            samesite="lax", secure=COOKIE_SEGURO, path="/")
    return _resumo(perfil)


@router.post("/campo/senha")
def trocar_senha(dados: TrocaSenha, request: Request):
    nova = (dados.nova_senha or "").strip()
    if len(nova) < 6:
        raise HTTPException(422, "A nova senha precisa ter ao menos 6 caracteres.")
    with bd.pool.connection() as con:
        op = contas.operador_da_sessao(con, request)
        if not op:
            raise HTTPException(401, "Entre para continuar.")
        atual = con.execute("SELECT senha_hash FROM public.perfis WHERE user_id = %s",
                            (op["user_id"],)).fetchone()["senha_hash"]
        if not atual or not _verificar_senha(atual, dados.senha_atual or ""):
            raise HTTPException(401, "A senha atual está incorreta.")
        if nova == (dados.senha_atual or ""):
            raise HTTPException(422, "A nova senha precisa ser diferente da atual.")
        contas.definir_senha(con, op["user_id"], nova, trocar_senha=False)
        contas.revogar_sessoes(con, op["user_id"], exceto=op["sessao_id"])   # outros aparelhos saem
        _auditar(con, "campo.senha_trocada", None, op["matricula"], _ip(request))
    return {"mensagem": "Senha atualizada."}


@router.get("/campo/me")
def me(request: Request):
    with bd.pool.connection() as con:
        op = contas.operador_da_sessao(con, request)
    if not op:
        raise HTTPException(401, "Entre para continuar.")
    return {**_resumo(op), "sessao_expira_em": op["expira_em"].isoformat()}


@router.post("/campo/sair")
def sair(request: Request, response: Response):
    with bd.pool.connection() as con:
        op = contas.operador_da_sessao(con, request)
        if op:
            contas.encerrar_sessao(con, op["sessao_id"])
            _auditar(con, "campo.logout", None, op["matricula"], _ip(request))
    response.delete_cookie(contas.COOKIE_CAMPO, path="/")
    return {"mensagem": "Sessão encerrada."}

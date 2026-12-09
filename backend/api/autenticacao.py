"""Login por senha local (conta admin), por código de e-mail e sessão própria em cookie HttpOnly.

Fluxos:
 - POST /auth/senha: conta local `admin` (hash PBKDF2 em sistema.usuarios.senha_hash).
 - POST /auth/codigo/enviar + /auth/codigo/verificar: código de 6 dígitos gerado aqui,
   guardado só como HMAC (chave GPO_SEGREDO) e enviado por SMTP (correio.py).
Todos os provedores terminam em _emitir_sessao: token aleatório em cookie HttpOnly,
hash SHA-256 em sistema.sessoes, auditoria de login.
"""
import hashlib
import hmac
import json
import os
import re
import secrets

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

import bd
import correio
import segredos

router = APIRouter(prefix="/api/v1")

SEGREDO = os.environ.get("GPO_SEGREDO", "chave-local-de-teste").encode()
COOKIE = "gpo_sessao"
COOKIE_SEGURO = os.environ.get("GPO_COOKIE_SEGURO") == "1"
RE_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class PedidoCodigo(BaseModel):
    email: str


class VerificacaoCodigo(BaseModel):
    email: str
    codigo: str


class LoginSenha(BaseModel):
    usuario: str
    senha: str


def _email_normalizado(email: str) -> str:
    email = (email or "").strip().lower()
    if not RE_EMAIL.match(email):
        raise HTTPException(422, "Informe um e-mail válido (nome@kwbrasil.com.br).")
    return email


def _hash_codigo(email: str, codigo: str) -> bytes:
    return hmac.new(SEGREDO, f"{email}:{codigo}".encode(), hashlib.sha256).digest()


def _ip(request: Request) -> str | None:
    encaminhado = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    return encaminhado or (request.client.host if request.client else None)


def _auditar(con, acao: str, usuario_id=None, alvo=None, ip=None) -> None:
    con.execute(
        "INSERT INTO sistema.auditoria (acao, usuario_id, alvo, ip) VALUES (%s, %s, %s, %s)",
        (acao, usuario_id, alvo, ip),
    )


def _verificar_senha(hash_guardado: str, senha: str) -> bool:
    """Confere a senha contra o hash PBKDF2 (pbkdf2_sha256$iterações$salt$hash, base64)."""
    import base64
    try:
        algoritmo, iteracoes, salt_b64, hash_b64 = hash_guardado.split("$")
        if algoritmo != "pbkdf2_sha256":
            return False
        calculado = hashlib.pbkdf2_hmac("sha256", senha.encode(), base64.b64decode(salt_b64), int(iteracoes))
        return hmac.compare_digest(calculado, base64.b64decode(hash_b64))
    except (ValueError, TypeError):
        return False


def _emitir_sessao(con, usuario: dict, provedor: str, request: Request, response: Response) -> None:
    """Atualiza o usuário, registra a identidade e grava a sessão; põe o cookie na resposta."""
    ip = _ip(request)
    con.execute(
        "UPDATE sistema.usuarios SET ultimo_login_em = now(), ultimo_provedor = %s WHERE id = %s",
        (provedor, usuario["id"]),
    )
    con.execute(
        "INSERT INTO sistema.identidades (usuario_id, provedor, sujeito, ultimo_uso_em) "
        "VALUES (%s, %s, %s, now()) "
        "ON CONFLICT (provedor, sujeito) DO UPDATE SET ultimo_uso_em = now()",
        (usuario["id"], provedor, usuario["email"]),
    )
    sessao_horas = int(bd.configuracao(con, "sessao_horas") or 12)
    token = secrets.token_urlsafe(32)
    con.execute(
        "INSERT INTO sistema.sessoes (usuario_id, token_hash, provedor, expira_em, ip, user_agent) "
        "VALUES (%s, %s, %s, now() + make_interval(hours => %s::int), %s, %s)",
        (usuario["id"], hashlib.sha256(token.encode()).digest(), provedor, sessao_horas, ip,
         request.headers.get("user-agent")),
    )
    _auditar(con, "login", usuario["id"], usuario["email"], ip)
    response.set_cookie(
        COOKIE, token, max_age=sessao_horas * 3600, httponly=True,
        samesite="lax", secure=COOKIE_SEGURO, path="/",
    )


def _provedor_email(con) -> dict:
    linha = con.execute(
        "SELECT habilitado, parametros FROM sistema.provedores_autenticacao WHERE tipo = 'email_codigo'"
    ).fetchone()
    if not linha or not linha["habilitado"]:
        raise HTTPException(503, "O login por código de e-mail está desativado. Fale com um administrador.")
    return linha["parametros"]


def exigir_admin(request: Request) -> dict:
    """Sessão válida e perfil administrador; erro claro nos demais casos."""
    usuario = usuario_da_sessao(request)
    if not usuario:
        raise HTTPException(401, "Entre para continuar.")
    if usuario["perfil"] != "administrador":
        raise HTTPException(403, "Somente administradores podem usar esta função.")
    return usuario


@router.get("/auth/provedores")
def provedores():
    """Todos os provedores, com o estado: a tela de entrada mostra os desabilitados apagados."""
    with bd.pool.connection() as con:
        linhas = con.execute(
            "SELECT tipo, rotulo, ordem, habilitado FROM sistema.provedores_autenticacao ORDER BY ordem"
        ).fetchall()
    return linhas


class EstadoProvedor(BaseModel):
    habilitado: bool


@router.put("/auth/provedores/{tipo}")
def alterar_provedor(tipo: str, dados: EstadoProvedor, request: Request):
    """Liga/desliga uma forma de entrada (Configurações → Autenticação; só administrador)."""
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        linha = con.execute(
            "SELECT tipo FROM sistema.provedores_autenticacao WHERE tipo = %s", (tipo,)
        ).fetchone()
        if not linha:
            raise HTTPException(404, "Forma de entrada desconhecida.")
        if not dados.habilitado:
            restantes = con.execute(
                "SELECT count(*) AS n FROM sistema.provedores_autenticacao WHERE habilitado AND tipo <> %s",
                (tipo,),
            ).fetchone()["n"]
            if restantes == 0:
                raise HTTPException(409, "Esta é a última forma de entrada habilitada. Desativá-la "
                                         "trancaria todo mundo para fora; habilite outra antes.")
        con.execute(
            "UPDATE sistema.provedores_autenticacao SET habilitado = %s WHERE tipo = %s",
            (dados.habilitado, tipo),
        )
        _auditar(con, "provedor." + ("habilitado" if dados.habilitado else "desabilitado"),
                 usuario["id"], tipo, _ip(request))
    return {"tipo": tipo, "habilitado": dados.habilitado}


class ConfiguracaoSmtp(BaseModel):
    host: str = ""
    porta: int = 587
    starttls: bool = True
    usuario: str = ""
    remetente: str = ""
    senha: str | None = None   # vazio = manter a salva


@router.get("/auth/email/configuracao")
def ver_configuracao_email(request: Request):
    """Para a tela: o SMTP salvo e qual servidor está valendo agora (tela, ambiente ou nenhum)."""
    exigir_admin(request)
    with bd.pool.connection() as con:
        parametros = con.execute(
            "SELECT parametros FROM sistema.provedores_autenticacao WHERE tipo = 'email_codigo'"
        ).fetchone()["parametros"]
    smtp = dict(parametros.get("smtp") or {})
    try:
        em_uso = correio.parametros_smtp(parametros)
        erro_cifra = None
    except segredos.ErroDeCifra:
        em_uso = {"origem": "tela", "host": smtp.get("host"), "porta": smtp.get("porta"), "remetente": ""}
        erro_cifra = "A senha salva não pôde ser lida (o segredo do servidor mudou); cadastre de novo."
    return {
        "host": smtp.get("host") or "", "porta": int(smtp.get("porta") or 587),
        "starttls": bool(smtp.get("starttls", True)), "usuario": smtp.get("usuario") or "",
        "remetente": smtp.get("remetente") or "", "senha_definida": bool(smtp.get("senha_cifrada")),
        "em_uso": {"origem": em_uso["origem"], "host": em_uso.get("host") or "",
                   "porta": em_uso.get("porta"), "remetente": em_uso.get("remetente") or ""},
        "erro": erro_cifra,
    }


@router.put("/auth/email/configuracao")
def gravar_configuracao_email(dados: ConfiguracaoSmtp, request: Request):
    """Salva o SMTP da tela, que passa a valer no lugar do .env. Host vazio volta ao do ambiente."""
    admin = exigir_admin(request)
    host = dados.host.strip()
    remetente = dados.remetente.strip().lower()
    if host:
        if not 1 <= dados.porta <= 65535:
            raise HTTPException(422, "Porta inválida (1 a 65535; o normal é 587 com STARTTLS).")
        if not RE_EMAIL.match(remetente):
            raise HTTPException(422, "Informe o e-mail remetente (ex.: gpo@kwbrasil.com.br).")

    with bd.pool.connection() as con:
        atual = con.execute(
            "SELECT parametros FROM sistema.provedores_autenticacao WHERE tipo = 'email_codigo'"
        ).fetchone()["parametros"]
        smtp = dict(atual.get("smtp") or {})
        smtp.update(host=host, porta=dados.porta, starttls=dados.starttls,
                    usuario=dados.usuario.strip(), remetente=remetente)
        if dados.senha:
            smtp["senha_cifrada"] = segredos.cifrar(dados.senha)
        elif not host:   # voltou ao ambiente: a senha salva deixa de fazer sentido
            smtp.pop("senha_cifrada", None)
        con.execute(
            "UPDATE sistema.provedores_autenticacao SET parametros = parametros || %s::jsonb, "
            "atualizado_por = %s WHERE tipo = 'email_codigo'",
            (json.dumps({"smtp": smtp}), admin["id"]),
        )
        _auditar(con, "smtp.config_alterada", admin["id"], host or "(ambiente)", _ip(request))
    return {"mensagem": (f"Servidor {host}:{dados.porta} salvo — o código de acesso passa a sair por ele."
                         if host else "Configuração da tela removida — vale o servidor do ambiente (.env/Mailpit)."),
            "senha_definida": bool(smtp.get("senha_cifrada"))}


@router.post("/auth/email/testar")
def testar_email(request: Request):
    """Envia um e-mail de teste para o próprio administrador, pelo servidor em uso."""
    admin = exigir_admin(request)
    destinatario = admin["email"] if RE_EMAIL.match(admin["email"] or "") else None
    if not destinatario:
        raise HTTPException(422, "Sua conta não tem um e-mail válido para receber o teste "
                                 "(a conta local admin não recebe e-mail). Entre com sua conta pessoal.")
    with bd.pool.connection() as con:
        parametros = con.execute(
            "SELECT parametros FROM sistema.provedores_autenticacao WHERE tipo = 'email_codigo'"
        ).fetchone()["parametros"]
        try:
            smtp = correio.parametros_smtp(parametros)
        except segredos.ErroDeCifra:
            raise HTTPException(503, "A senha do SMTP não pôde ser lida (o segredo do servidor mudou). "
                                     "Cadastre a senha de novo.")
        if not smtp["host"] or not smtp["remetente"]:
            raise HTTPException(503, "Nenhum servidor de e-mail configurado: preencha e salve os campos acima.")
        try:
            correio.enviar_teste(destinatario, smtp)
        except Exception as erro:
            raise HTTPException(502, f"O servidor {smtp['host']}:{smtp['porta']} recusou o envio: {erro}") from erro
        _auditar(con, "smtp.testado", admin["id"], f"{smtp['host']}:{smtp['porta']}", _ip(request))
    return {"mensagem": f"E-mail de teste enviado para {destinatario} pelo servidor {smtp['host']}:{smtp['porta']} "
                        f"({'configurado na tela' if smtp['origem'] == 'tela' else 'do ambiente'})."}


@router.post("/auth/codigo/enviar")
def enviar_codigo(pedido: PedidoCodigo, request: Request):
    email = _email_normalizado(pedido.email)
    ip = _ip(request)
    with bd.pool.connection() as con:
        parametros = _provedor_email(con)

        dominios = bd.configuracao(con, "dominios_permitidos") or []
        if email.split("@")[1] not in dominios:
            raise HTTPException(403, f"Use o seu e-mail corporativo (@{dominios[0]})." if dominios
                                else "Nenhum domínio de e-mail está liberado. Fale com um administrador.")

        usuario = con.execute(
            "SELECT id, ativo FROM sistema.usuarios WHERE lower(email) = %s", (email,)
        ).fetchone()
        admins_iniciais = [a.lower() for a in (bd.configuracao(con, "admins_iniciais") or [])]
        if usuario and not usuario["ativo"]:
            raise HTTPException(403, "Seu acesso está desativado. Fale com um administrador.")
        if not usuario and email not in admins_iniciais:
            raise HTTPException(403, "Seu e-mail não está cadastrado. Peça a um administrador para "
                                     "cadastrar você em Configurações → Usuários.")

        intervalo = int(parametros.get("intervalo_reenvio_s", 60))
        ultimo = con.execute(
            "SELECT extract(epoch FROM now() - criado_em)::int AS idade_s "
            "FROM sistema.codigos_email WHERE email = %s ORDER BY criado_em DESC LIMIT 1",
            (email,),
        ).fetchone()
        if ultimo and ultimo["idade_s"] < intervalo:
            raise HTTPException(429, f"Aguarde {intervalo - ultimo['idade_s']} s para pedir outro código.")

        digitos = int(parametros.get("digitos", 6))
        validade_min = int(parametros.get("validade_min", 10))
        codigo = "".join(secrets.choice("0123456789") for _ in range(digitos))

        try:
            smtp = correio.parametros_smtp(parametros)
        except segredos.ErroDeCifra:
            raise HTTPException(503, "A senha do servidor de e-mail não pôde ser lida (o segredo do "
                                     "servidor mudou). Administrador: cadastre de novo em Configurações.")
        if not smtp["host"] or not smtp["remetente"]:
            raise HTTPException(503, "O servidor de e-mail não está configurado "
                                     "(Configurações → Autenticação → Código por e-mail).")

        # Os códigos anteriores ainda válidos caducam: só o último enviado funciona.
        con.execute(
            "UPDATE sistema.codigos_email SET expira_em = now() "
            "WHERE email = %s AND usado_em IS NULL AND expira_em > now()",
            (email,),
        )
        con.execute(
            "INSERT INTO sistema.codigos_email (email, enviado_via, codigo_hash, expira_em, ip) "
            "VALUES (%s, 'smtp', %s, now() + make_interval(mins => %s::int), %s)",
            (email, _hash_codigo(email, codigo), validade_min, ip),
        )
        try:
            correio.enviar_codigo(email, codigo, validade_min, smtp)
        except Exception as erro:  # o INSERT acima é desfeito junto (transação)
            raise HTTPException(502, "Não foi possível enviar o e-mail com o código. Tente de novo "
                                     "em instantes; se continuar, avise suporte@kwbrasil.com.br.") from erro
        _auditar(con, "login.codigo_enviado", usuario["id"] if usuario else None, email, ip)

    return {
        "mensagem": f"Código enviado para {email}. Ele vale por {validade_min} minutos.",
        "validade_min": validade_min,
        "intervalo_reenvio_s": intervalo,
        "digitos": digitos,
    }


@router.post("/auth/codigo/verificar")
def verificar_codigo(dados: VerificacaoCodigo, request: Request, response: Response):
    email = _email_normalizado(dados.email)
    codigo = re.sub(r"\D", "", dados.codigo or "")
    ip = _ip(request)
    if not codigo:
        raise HTTPException(422, "Digite o código recebido por e-mail.")

    with bd.pool.connection() as con:
        parametros = _provedor_email(con)
        validade_min = int(parametros.get("validade_min", 10))
        max_tentativas = int(parametros.get("max_tentativas", 5))

        registro = con.execute(
            "SELECT id, codigo_hash, tentativas, usado_em, expira_em <= now() AS expirado "
            "FROM sistema.codigos_email WHERE email = %s AND enviado_via = 'smtp' "
            "ORDER BY criado_em DESC LIMIT 1",
            (email,),
        ).fetchone()
        if not registro or registro["usado_em"]:
            raise HTTPException(400, "Não há código ativo para este e-mail. Peça um novo.")
        if registro["expirado"]:
            raise HTTPException(400, f"Este código expirou (vale {validade_min} minutos). Peça um novo.")
        if registro["tentativas"] >= max_tentativas:
            raise HTTPException(429, "Muitas tentativas com este código. Peça um novo.")

        con.execute(
            "UPDATE sistema.codigos_email SET tentativas = tentativas + 1 WHERE id = %s",
            (registro["id"],),
        )
        if not hmac.compare_digest(bytes(registro["codigo_hash"]), _hash_codigo(email, codigo)):
            restantes = max_tentativas - registro["tentativas"] - 1
            con.commit()  # a tentativa errada fica registrada mesmo com o erro abaixo
            raise HTTPException(401, f"Código incorreto. Restam {restantes} tentativa(s)."
                                if restantes > 0 else "Código incorreto. Peça um novo.")
        con.execute("UPDATE sistema.codigos_email SET usado_em = now() WHERE id = %s", (registro["id"],))

        usuario = con.execute(
            "SELECT id, nome, email, perfil, ativo FROM sistema.usuarios WHERE lower(email) = %s", (email,)
        ).fetchone()
        if usuario and not usuario["ativo"]:
            raise HTTPException(403, "Seu acesso está desativado. Fale com um administrador.")
        if not usuario:
            admins_iniciais = [a.lower() for a in (bd.configuracao(con, "admins_iniciais") or [])]
            if email not in admins_iniciais:
                raise HTTPException(403, "Seu e-mail não está cadastrado. Peça a um administrador.")
            usuario = con.execute(
                "INSERT INTO sistema.usuarios (email, perfil) VALUES (%s, 'administrador') "
                "RETURNING id, nome, email, perfil, ativo",
                (email,),
            ).fetchone()

        _emitir_sessao(con, usuario, "email_codigo", request, response)

    return {"nome": usuario["nome"], "email": usuario["email"], "perfil": usuario["perfil"]}


@router.post("/auth/senha")
def entrar_com_senha(dados: LoginSenha, request: Request, response: Response):
    usuario_txt = (dados.usuario or "").strip().lower()
    ip = _ip(request)
    if not usuario_txt or not dados.senha:
        raise HTTPException(422, "Informe o usuário e a senha.")

    with bd.pool.connection() as con:
        provedor = con.execute(
            "SELECT habilitado, parametros FROM sistema.provedores_autenticacao WHERE tipo = 'senha'"
        ).fetchone()
        if not provedor or not provedor["habilitado"]:
            raise HTTPException(503, "O login por senha está desativado. Fale com um administrador.")

        max_falhas = int(provedor["parametros"].get("max_falhas_5min", 5))
        falhas = con.execute(
            "SELECT count(*) AS n FROM sistema.auditoria "
            "WHERE acao = 'login.senha_errada' AND alvo = %s AND em > now() - interval '5 minutes'",
            (usuario_txt,),
        ).fetchone()["n"]
        if falhas >= max_falhas:
            raise HTTPException(429, "Muitas tentativas de senha. Aguarde 5 minutos e tente de novo.")

        usuario = con.execute(
            "SELECT id, nome, email, perfil, ativo, senha_hash FROM sistema.usuarios WHERE lower(email) = %s",
            (usuario_txt,),
        ).fetchone()
        if not usuario or not usuario["senha_hash"] or not _verificar_senha(usuario["senha_hash"], dados.senha):
            _auditar(con, "login.senha_errada", usuario["id"] if usuario else None, usuario_txt, ip)
            con.commit()  # a falha fica registrada mesmo com o erro abaixo
            raise HTTPException(401, "Usuário ou senha incorretos.")
        if not usuario["ativo"]:
            raise HTTPException(403, "Seu acesso está desativado. Fale com um administrador.")

        _emitir_sessao(con, usuario, "senha", request, response)

    return {"nome": usuario["nome"], "email": usuario["email"], "perfil": usuario["perfil"]}


def usuario_da_sessao(request: Request):
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    with bd.pool.connection() as con:
        return con.execute(
            "SELECT u.id, u.nome, u.email, u.perfil, s.id AS sessao_id, s.expira_em "
            "FROM sistema.sessoes s JOIN sistema.usuarios u ON u.id = s.usuario_id "
            "WHERE s.token_hash = %s AND s.revogada_em IS NULL AND s.expira_em > now() AND u.ativo",
            (hashlib.sha256(token.encode()).digest(),),
        ).fetchone()


@router.get("/me")
def me(request: Request):
    usuario = usuario_da_sessao(request)
    if not usuario:
        raise HTTPException(401, "Entre para continuar.")
    return {"nome": usuario["nome"], "email": usuario["email"], "perfil": usuario["perfil"],
            "sessao_expira_em": usuario["expira_em"].isoformat()}


@router.post("/auth/sair")
def sair(request: Request, response: Response):
    usuario = usuario_da_sessao(request)
    if usuario:
        with bd.pool.connection() as con:
            con.execute("UPDATE sistema.sessoes SET revogada_em = now() WHERE id = %s",
                        (usuario["sessao_id"],))
            _auditar(con, "logout", usuario["id"], usuario["email"], _ip(request))
    response.delete_cookie(COOKIE, path="/")
    return {"mensagem": "Sessão encerrada."}

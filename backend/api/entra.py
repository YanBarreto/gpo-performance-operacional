"""Login pela Microsoft (Entra ID): authorization code + PKCE, com cliente confidencial na API.

É a "autenticação integrada" corporativa: numa máquina Windows já conectada à conta
corporativa, a Microsoft entra sem pedir senha de novo (SSO do navegador).

Fluxo: GET /auth/entra/iniciar gera state + PKCE, guarda num cookie assinado (10 min) e
redireciona ao login da Microsoft; GET /auth/entra/retorno confere o state, troca o code por
tokens direto no endpoint do tenant (servidor a servidor, com o client secret) e valida as
claims do id_token (iss, tid, aud, exp). Como o id_token chega por essa chamada TLS direta,
a validação do canal substitui a conferência de assinatura (OpenID Connect Core §3.1.3.7).

Regras de acesso iguais às do código por e-mail: domínio permitido e usuário precadastrado
(ou em admins_iniciais, que entra como administrador). A sessão emitida é a do sistema.
O client secret fica cifrado em sistema.provedores_autenticacao.segredos_cifrados.

O app de campo também entra pela Microsoft (GET /auth/entra/iniciar?destino=campo): o e-mail
da conta é cruzado com sistema.efetivo.email (preenchido do AD, campo Notes = matrícula) para
achar a matrícula; com a conta do operador ativa em public.perfis, sai a sessão de campo
(cookie gpo_campo) e a volta é para /campo/.
"""
import base64
import hashlib
import hmac
import json
import re
import secrets
import time
import urllib.error
import urllib.parse
import urllib.request

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

import bd
import contas
import segredos
from autenticacao import COOKIE_SEGURO, RE_EMAIL, SEGREDO, _auditar, _emitir_sessao, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")

COOKIE_FLUXO = "gpo_entra"
CAMINHO_FLUXO = "/api/v1/auth/entra"   # o cookie do fluxo só viaja para /iniciar e /retorno
PAINEL = "/"                           # o painel GPO é a raiz do site servido pelo nginx
CAMPO = "/campo/"                      # app de campo (destino=campo no /iniciar)
RE_GUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
ESCOPOS = "openid profile email"


class ConfiguracaoEntra(BaseModel):
    tenant_id: str
    client_id: str
    redirect_uri: str
    client_secret: str | None = None   # vazio = manter o que está salvo


# ---------------------------------------------------------------- cookie de fluxo assinado
def _b64url(dados: bytes) -> str:
    return base64.urlsafe_b64encode(dados).rstrip(b"=").decode()


def _assinar(dados: dict) -> str:
    corpo = _b64url(json.dumps(dados).encode())
    return corpo + "." + _b64url(hmac.new(SEGREDO, corpo.encode(), hashlib.sha256).digest())


def _abrir(valor: str):
    try:
        corpo, assinatura = valor.split(".")
        esperada = _b64url(hmac.new(SEGREDO, corpo.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(assinatura, esperada):
            return None
        dados = json.loads(base64.urlsafe_b64decode(corpo + "=" * (-len(corpo) % 4)))
        return dados if dados.get("exp", 0) > time.time() else None
    except (ValueError, TypeError):
        return None


# ---------------------------------------------------------------- configuração do provedor
def _provedor(con) -> dict:
    linha = con.execute(
        "SELECT habilitado, parametros, segredos_cifrados FROM sistema.provedores_autenticacao "
        "WHERE tipo = 'entra_id'"
    ).fetchone()
    if not linha:
        raise HTTPException(503, "O provedor Microsoft (Entra ID) não existe no banco do sistema.")
    return linha


def _config_pronta(linha: dict) -> tuple[str, str, str, str]:
    """tenant, client_id, redirect_uri e client_secret — ou um 503 dizendo o que falta."""
    parametros = linha["parametros"] or {}
    tenant = (parametros.get("tenant_id") or "").strip()
    client_id = (parametros.get("client_id") or "").strip()
    redirect_uri = (parametros.get("redirect_uri") or "").strip()
    if not (tenant and client_id and redirect_uri):
        raise HTTPException(503, "O login pela Microsoft ainda não foi configurado "
                                 "(Configurações → Autenticação → Microsoft Entra ID).")
    if not linha["segredos_cifrados"]:
        raise HTTPException(503, "Falta o client secret do aplicativo Microsoft "
                                 "(Configurações → Autenticação → Microsoft Entra ID).")
    try:
        segredo = segredos.decifrar(bytes(linha["segredos_cifrados"]).decode())
    except segredos.ErroDeCifra:
        raise HTTPException(503, "O client secret não pôde ser lido (o segredo do servidor mudou). "
                                 "Administrador: cadastre o secret de novo em Configurações.")
    return tenant, client_id, redirect_uri, segredo


def _para_entrar(mensagem: str, destino: str = "") -> RedirectResponse:
    base = CAMPO if destino == "campo" else PAINEL
    return RedirectResponse(base + "?erro=" + urllib.parse.quote(mensagem), status_code=302)


# ---------------------------------------------------------------- fluxo de login
@router.get("/auth/entra/iniciar")
def iniciar(request: Request, destino: str = ""):
    """Começa o login na Microsoft. destino=campo volta para o app de campo (sessão de
    operador pela matrícula do efetivo); sem destino, é o login do painel."""
    destino = destino if destino == "campo" else ""
    with bd.pool.connection() as con:
        linha = _provedor(con)
    if not linha["habilitado"]:
        return _para_entrar("O login pela Microsoft está desativado. Fale com um administrador.", destino)
    try:
        tenant, client_id, redirect_uri, _segredo = _config_pronta(linha)
    except HTTPException as erro:
        return _para_entrar(str(erro.detail), destino)

    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(64)
    desafio = _b64url(hashlib.sha256(verifier.encode()).digest())
    url = f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize?" + urllib.parse.urlencode({
        "client_id": client_id,
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "response_mode": "query",
        "scope": ESCOPOS,
        "state": state,
        "code_challenge": desafio,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    })
    resposta = RedirectResponse(url, status_code=302)
    resposta.set_cookie(COOKIE_FLUXO, _assinar({"state": state, "verifier": verifier,
                                                "destino": destino, "exp": time.time() + 600}),
                        max_age=600, httponly=True, samesite="lax", secure=COOKIE_SEGURO, path=CAMINHO_FLUXO)
    return resposta


def _trocar_code(tenant: str, client_id: str, segredo: str, code: str, verifier: str, redirect_uri: str) -> dict:
    dados = urllib.parse.urlencode({
        "client_id": client_id,
        "client_secret": segredo,
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": redirect_uri,
        "code_verifier": verifier,
        "scope": ESCOPOS,
    }).encode()
    pedido = urllib.request.Request(f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token", data=dados,
                                    headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(pedido, timeout=20) as resposta:
            return json.load(resposta)
    except urllib.error.HTTPError as erro:
        corpo = erro.read().decode("utf-8", "replace")
        try:
            detalhe = json.loads(corpo).get("error_description") or corpo
        except ValueError:
            detalhe = corpo
        raise HTTPException(502, "A Microsoft recusou a troca do código: " + detalhe.split("\n")[0][:300]) from erro
    except OSError as erro:
        raise HTTPException(502, "Não foi possível falar com a Microsoft. Confira a rede do servidor.") from erro


def _claims_do_id_token(id_token: str) -> dict:
    try:
        corpo = id_token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(corpo + "=" * (-len(corpo) % 4)))
    except (IndexError, ValueError) as erro:
        raise HTTPException(502, "A Microsoft devolveu um id_token ilegível.") from erro


@router.get("/auth/entra/retorno")
def retorno(request: Request, code: str | None = None, state: str | None = None,
            error: str | None = None, error_description: str | None = None):
    fluxo = _abrir(request.cookies.get(COOKIE_FLUXO, ""))
    destino = (fluxo or {}).get("destino") or ""   # "" = painel; "campo" = app de campo

    if error:
        if error == "access_denied":
            return _para_entrar("Entrada pela Microsoft cancelada.", destino)
        return _para_entrar(f"A Microsoft recusou a entrada ({error}): {(error_description or '')[:200]}",
                            destino)

    if not code or not state or not fluxo or not hmac.compare_digest(state, fluxo.get("state", "")):
        return _para_entrar("A entrada pela Microsoft expirou ou foi aberta fora de ordem. Tente de novo.",
                            destino)

    with bd.pool.connection() as con:
        linha = _provedor(con)
        if not linha["habilitado"]:
            return _para_entrar("O login pela Microsoft está desativado. Fale com um administrador.", destino)
        try:
            tenant, client_id, redirect_uri, segredo = _config_pronta(linha)
            tokens = _trocar_code(tenant, client_id, segredo, code, fluxo["verifier"], redirect_uri)
        except HTTPException as erro:
            return _para_entrar(str(erro.detail), destino)

        claims = _claims_do_id_token(tokens.get("id_token", ""))
        # Validação das claims; o canal TLS direto com o token endpoint responde pela autenticidade.
        if claims.get("tid") != tenant or claims.get("aud") != client_id \
                or claims.get("iss") != f"https://login.microsoftonline.com/{tenant}/v2.0" \
                or float(claims.get("exp", 0)) <= time.time():
            return _para_entrar("A Microsoft devolveu um token de outro aplicativo ou tenant. "
                                "Confira a configuração do Entra ID.", destino)

        email = (claims.get("email") or claims.get("preferred_username") or "").strip().lower()
        ip = _ip(request)
        if not RE_EMAIL.match(email):
            _auditar(con, "login.entra_recusado", None, "conta sem e-mail", ip)
            return _para_entrar("A conta Microsoft não informou um e-mail. Use a conta corporativa.", destino)

        dominios = bd.configuracao(con, "dominios_permitidos") or []
        if dominios and email.split("@")[1] not in dominios:
            _auditar(con, "login.entra_recusado", None, email, ip)
            return _para_entrar(f"A conta {email} não é @{' ou @'.join(dominios)}. Entre com a conta corporativa.",
                                destino)

        if destino == "campo":   # app de campo: e-mail → matrícula (efetivo) → sessão de operador
            return _entrar_campo(con, request, email, ip)

        usuario = con.execute(
            "SELECT id, nome, email, perfil, ativo FROM sistema.usuarios WHERE lower(email) = %s", (email,)
        ).fetchone()
        if usuario and not usuario["ativo"]:
            _auditar(con, "login.entra_recusado", usuario["id"], email, ip)
            return _para_entrar("Seu acesso está desativado. Fale com um administrador.")
        if not usuario:
            admins_iniciais = [a.lower() for a in (bd.configuracao(con, "admins_iniciais") or [])]
            if email not in admins_iniciais:
                _auditar(con, "login.entra_recusado", None, email, ip)
                return _para_entrar("Seu e-mail não está cadastrado. Peça a um administrador para "
                                    "cadastrar você em Configurações → Usuários.")
            usuario = con.execute(
                "INSERT INTO sistema.usuarios (email, perfil) VALUES (%s, 'administrador') "
                "RETURNING id, nome, email, perfil, ativo", (email,),
            ).fetchone()
        # Nome vindo da Microsoft preenche o cadastro quando ainda está vazio.
        if not usuario["nome"] and claims.get("name"):
            con.execute("UPDATE sistema.usuarios SET nome = %s WHERE id = %s", (claims["name"], usuario["id"]))

        resposta = RedirectResponse(PAINEL, status_code=302)
        resposta.delete_cookie(COOKIE_FLUXO, path=CAMINHO_FLUXO)
        _emitir_sessao(con, usuario, "entra_id", request, resposta)
    return resposta


def _entrar_campo(con, request: Request, email: str, ip: str) -> RedirectResponse:
    """Sessão do app de campo a partir da conta Microsoft.

    Operador: o e-mail leva à matrícula pelo efetivo gravado (sistema.efetivo.email, vindo
    do AD com Notes = matrícula) e a conta precisa existir e estar ativa em public.perfis.
    Administrador (sistema.usuarios): entra mesmo sem estar no efetivo ou sem conta de
    operador — sai a sessão do sistema e o app trabalha com o perfil de administrador."""
    linha = con.execute(
        "SELECT matricula FROM sistema.efetivo WHERE email <> '' AND lower(email) = %s "
        "ORDER BY matricula LIMIT 1", (email,)).fetchone()
    perfil = con.execute(
        "SELECT user_id, matricula, nome, papel, ativo FROM public.perfis WHERE matricula = %s",
        (linha["matricula"],)).fetchone() if linha else None

    if perfil and perfil["ativo"]:   # operador (ou admin com conta de campo) ligado pelo efetivo
        token, max_age = contas.emitir_sessao(con, perfil["user_id"], request)
        _auditar(con, "campo.login_microsoft", None, f"{perfil['matricula']} ({email})", ip)
        resposta = RedirectResponse(CAMPO + "?ms=ok", status_code=302)
        resposta.delete_cookie(COOKIE_FLUXO, path=CAMINHO_FLUXO)
        resposta.set_cookie(contas.COOKIE_CAMPO, token, max_age=max_age, httponly=True,
                            samesite="lax", secure=COOKIE_SEGURO, path="/")
        return resposta

    # Administrador do sistema: entra no campo independente de efetivo/conta de operador.
    admin = con.execute(
        "SELECT id, nome, email, perfil, ativo FROM sistema.usuarios WHERE lower(email) = %s",
        (email,)).fetchone()
    if admin and admin["perfil"] == "administrador" and admin["ativo"]:
        resposta = RedirectResponse(CAMPO + "?ms=admin", status_code=302)
        resposta.delete_cookie(COOKIE_FLUXO, path=CAMINHO_FLUXO)
        _emitir_sessao(con, admin, "entra_id", request, resposta)
        _auditar(con, "campo.login_microsoft", admin["id"], f"administrador {email}", ip)
        return resposta

    if not linha:
        _auditar(con, "campo.entra_recusado", None, f"{email}: sem matrícula no efetivo", ip)
        return _para_entrar(f"A conta {email} não está ligada a nenhuma matrícula do efetivo. "
                            "Peça ao Planejamento para atualizar o efetivo (o e-mail vem do campo "
                            "Notes da conta no AD).", "campo")
    if not perfil:
        _auditar(con, "campo.entra_recusado", None,
                 f"{email}: matrícula {linha['matricula']} sem conta", ip)
        return _para_entrar(f"A matrícula {linha['matricula']} ainda não tem o acesso ao app de "
                            "campo liberado. Peça a liberação ao Planejamento.", "campo")
    _auditar(con, "campo.entra_recusado", None,
             f"{email}: matrícula {linha['matricula']} desativada", ip)
    return _para_entrar("Seu acesso ao app de campo está desativado. Fale com o Planejamento.", "campo")


# ---------------------------------------------------------------- configuração (admin)
@router.get("/auth/entra/configuracao")
def ver_configuracao(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        linha = con.execute(
            "SELECT habilitado, parametros, segredos_cifrados IS NOT NULL AS segredo_definido, "
            "ultimo_teste_em, ultimo_teste_ok, ultimo_teste_msg "
            "FROM sistema.provedores_autenticacao WHERE tipo = 'entra_id'").fetchone()
    parametros = linha["parametros"] or {}
    return {
        "habilitado": linha["habilitado"],
        "tenant_id": parametros.get("tenant_id") or "",
        "client_id": parametros.get("client_id") or "",
        "redirect_uri": parametros.get("redirect_uri") or "",
        "segredo_definido": linha["segredo_definido"],
        "ultimo_teste_em": linha["ultimo_teste_em"].isoformat() if linha["ultimo_teste_em"] else None,
        "ultimo_teste_ok": linha["ultimo_teste_ok"],
        "ultimo_teste_msg": linha["ultimo_teste_msg"],
    }


@router.put("/auth/entra/configuracao")
def gravar_configuracao(dados: ConfiguracaoEntra, request: Request):
    usuario = exigir_admin(request)
    tenant = dados.tenant_id.strip().lower()
    client_id = dados.client_id.strip().lower()
    redirect_uri = dados.redirect_uri.strip()
    if not RE_GUID.match(tenant):
        raise HTTPException(422, "Tenant ID inválido: use o GUID \"Directory (tenant) ID\" do Entra.")
    if not RE_GUID.match(client_id):
        raise HTTPException(422, "Client ID inválido: use o GUID \"Application (client) ID\" do aplicativo.")
    if not (redirect_uri.startswith("https://")
            or re.match(r"^http://(localhost|127\.0\.0\.1)(:\d+)?/", redirect_uri)):
        raise HTTPException(422, "URL de retorno inválida: use https:// (ou http://localhost para teste).")
    if not redirect_uri.endswith("/api/v1/auth/entra/retorno"):
        raise HTTPException(422, "A URL de retorno deve terminar em /api/v1/auth/entra/retorno.")
    segredo = (dados.client_secret or "").strip()
    if segredo and RE_GUID.match(segredo):
        raise HTTPException(422, "Isso parece o Secret ID (um GUID), não o secret. No Entra, em "
                                 "Certificates & secrets, copie a coluna \"Value\" — ela só aparece inteira "
                                 "logo depois de criar o secret; se já fechou a tela, crie um secret novo.")

    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.provedores_autenticacao SET parametros = parametros || %s::jsonb, "
            "atualizado_por = %s WHERE tipo = 'entra_id'",
            (json.dumps({"tenant_id": tenant, "client_id": client_id, "redirect_uri": redirect_uri}),
             usuario["id"]),
        )
        if segredo:
            con.execute(
                "UPDATE sistema.provedores_autenticacao SET segredos_cifrados = %s WHERE tipo = 'entra_id'",
                (segredos.cifrar(segredo).encode(),),
            )
        _auditar(con, "entra.config_alterada", usuario["id"], tenant, _ip(request))
        segredo_definido = con.execute(
            "SELECT segredos_cifrados IS NOT NULL AS tem FROM sistema.provedores_autenticacao "
            "WHERE tipo = 'entra_id'").fetchone()["tem"]
    return {"mensagem": "Parâmetros do Entra ID salvos." +
                        ("" if segredo_definido else " Falta o client secret."),
            "segredo_definido": segredo_definido}


@router.post("/auth/entra/testar")
def testar(request: Request):
    """Confere o tenant (metadados OpenID públicos) e o par client_id + secret
    (client_credentials; recusa por falta de permissão ainda confirma as credenciais)."""
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        linha = _provedor(con)
    parametros = linha["parametros"] or {}
    tenant = (parametros.get("tenant_id") or "").strip()
    if not tenant:
        raise HTTPException(422, "Preencha e salve o Tenant ID antes de testar.")

    try:
        with urllib.request.urlopen(
                f"https://login.microsoftonline.com/{tenant}/v2.0/.well-known/openid-configuration",
                timeout=15) as resposta:
            metadados = json.load(resposta)
        if tenant not in (metadados.get("issuer") or ""):
            raise HTTPException(502, "O tenant respondeu com um issuer inesperado.")
        resultado = "Tenant encontrado na Microsoft."
        ok = True
    except urllib.error.HTTPError as erro:
        resultado, ok = f"Tenant não encontrado (HTTP {erro.code}). Confira o Tenant ID.", False
    except OSError:
        resultado, ok = "Sem conexão com a Microsoft a partir do servidor.", False

    if ok and parametros.get("client_id") and linha["segredos_cifrados"]:
        try:
            segredo = segredos.decifrar(bytes(linha["segredos_cifrados"]).decode())
            corpo = urllib.parse.urlencode({
                "client_id": parametros["client_id"], "client_secret": segredo,
                "grant_type": "client_credentials", "scope": "https://graph.microsoft.com/.default",
            }).encode()
            pedido = urllib.request.Request(f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token",
                                            data=corpo,
                                            headers={"Content-Type": "application/x-www-form-urlencoded"})
            urllib.request.urlopen(pedido, timeout=15).read()
            resultado += " Client ID e secret aceitos."
        except segredos.ErroDeCifra:
            resultado, ok = resultado + " O client secret não pôde ser lido — cadastre de novo.", False
        except urllib.error.HTTPError as erro:
            corpo_erro = erro.read().decode("utf-8", "replace")
            if "AADSTS7000215" in corpo_erro:   # invalid client secret
                resultado, ok = (resultado + " O client secret está errado ou vencido — confira se copiou a "
                                             "coluna \"Value\" (e não o Secret ID) em Certificates & secrets.",
                                 False)
            elif "AADSTS700016" in corpo_erro:  # application not found
                resultado, ok = resultado + " O Client ID não existe neste tenant.", False
            else:
                resultado += " Client ID e secret aceitos (sem permissão de aplicação, o que é esperado)."
        except OSError:
            resultado, ok = resultado + " Falha de rede ao validar o client secret.", False

    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.provedores_autenticacao SET ultimo_teste_em = now(), ultimo_teste_ok = %s, "
            "ultimo_teste_msg = %s WHERE tipo = 'entra_id'", (ok, resultado))
        _auditar(con, "entra.testado", usuario["id"], resultado[:200], _ip(request))
    return {"ok": ok, "mensagem": resultado}

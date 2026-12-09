"""Login pela rede corporativa (LDAP / Active Directory).

Fluxo: bind de serviço (ou anônimo, se não houver bind DN) → busca do usuário pelo filtro
(com {usuario} escapado) → bind com a senha digitada → e-mail e nome dos atributos →
mesmas regras dos demais provedores (domínio permitido, precadastro, bootstrap de
admins_iniciais) → sessão própria em cookie.

A senha do usuário nunca é gravada; a do bind de serviço fica cifrada em
sistema.provedores_autenticacao.segredos_cifrados. Use ldaps:// ou StartTLS para a
senha não viajar em claro na rede.
"""
import json
import re
import ssl

from fastapi import APIRouter, HTTPException, Request, Response
from ldap3 import AUTO_BIND_NO_TLS, AUTO_BIND_TLS_BEFORE_BIND, Connection, Server, Tls
from ldap3.core.exceptions import LDAPBindError, LDAPException
from ldap3.utils.conv import escape_filter_chars
from pydantic import BaseModel

import bd
import segredos
from autenticacao import RE_EMAIL, _auditar, _emitir_sessao, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")


class LoginLdap(BaseModel):
    usuario: str
    senha: str


class ConfiguracaoLdap(BaseModel):
    url: str
    base_dn: str
    bind_dn: str = ""
    bind_senha: str | None = None   # vazio = manter a salva
    start_tls: bool = True
    validar_certificado: bool = True
    filtro_usuario: str = "(&(objectClass=user)(sAMAccountName={usuario}))"
    atributo_email: str = "mail"
    atributo_nome: str = "displayName"
    timeout_s: int = 10


class TesteLdap(BaseModel):
    usuario_exemplo: str | None = None


def _provedor(con) -> dict:
    linha = con.execute(
        "SELECT habilitado, parametros, segredos_cifrados FROM sistema.provedores_autenticacao "
        "WHERE tipo = 'ldap'"
    ).fetchone()
    if not linha:
        raise HTTPException(503, "O provedor LDAP não existe no banco do sistema.")
    return linha


def _config_pronta(linha: dict) -> dict:
    parametros = linha["parametros"] or {}
    if not (parametros.get("url") and parametros.get("base_dn") and parametros.get("filtro_usuario")):
        raise HTTPException(503, "O login pela rede (LDAP) ainda não foi configurado "
                                 "(Configurações → Autenticação → Rede corporativa).")
    senha_bind = ""
    if parametros.get("bind_dn"):
        if not linha["segredos_cifrados"]:
            raise HTTPException(503, "Falta a senha do usuário de serviço do LDAP "
                                     "(Configurações → Autenticação → Rede corporativa).")
        try:
            senha_bind = segredos.decifrar(bytes(linha["segredos_cifrados"]).decode())
        except segredos.ErroDeCifra:
            raise HTTPException(503, "A senha do LDAP não pôde ser lida (o segredo do servidor mudou). "
                                     "Administrador: cadastre de novo em Configurações.")
    return {**parametros, "bind_senha": senha_bind}


def _servidor(config: dict) -> tuple[Server, bool]:
    usar_ldaps = config["url"].lower().startswith("ldaps://")
    usar_start_tls = bool(config.get("start_tls", True)) and not usar_ldaps
    tls = Tls(validate=ssl.CERT_REQUIRED if config.get("validar_certificado", True) else ssl.CERT_NONE)
    servidor = Server(config["url"], use_ssl=usar_ldaps, tls=tls,
                      connect_timeout=int(config.get("timeout_s") or 10))
    return servidor, usar_start_tls


def _conectar(config: dict, dn: str | None, senha: str | None) -> Connection:
    servidor, usar_start_tls = _servidor(config)
    return Connection(
        servidor, user=dn or None, password=senha or None,
        auto_bind=AUTO_BIND_TLS_BEFORE_BIND if usar_start_tls else AUTO_BIND_NO_TLS,
        receive_timeout=int(config.get("timeout_s") or 10), read_only=True,
    )


def mapa_matricula_email() -> dict[str, str]:
    """Cruza o efetivo com o AD: {matrícula → e-mail} das contas cujo campo Notes
    (atributo `info`; configurável em parametros.atributo_matricula) guarda a matrícula.

    Usa a mesma conexão/config do login LDAP (mesmo com o provedor desabilitado para
    login, o diretório ainda serve de fonte dos e-mails). Erros viram HTTPException —
    quem chama decide se a falha derruba a operação ou só deixa os e-mails vazios."""
    with bd.pool.connection() as con:
        linha = _provedor(con)
    config = _config_pronta(linha)
    atributo_email = config.get("atributo_email") or "mail"
    atributo_matricula = config.get("atributo_matricula") or "info"
    filtro = f"(&(objectClass=user)({atributo_matricula}=*)({atributo_email}=*))"
    mapa: dict[str, str] = {}
    try:
        with _conectar(config, config.get("bind_dn"), config.get("bind_senha")) as conexao:
            entradas = conexao.extend.standard.paged_search(
                config["base_dn"], filtro, attributes=[atributo_email, atributo_matricula],
                paged_size=500, generator=True)
            for entrada in entradas:
                atributos = entrada.get("attributes") or {}
                um = lambda v: str(v[0] if isinstance(v, list) and v else v or "").strip()
                matricula = um(atributos.get(atributo_matricula)).lower()
                email = um(atributos.get(atributo_email)).lower()
                if matricula and email:
                    mapa[matricula] = email
    except LDAPBindError as erro:
        raise HTTPException(502, "O LDAP recusou o usuário de serviço na busca dos e-mails — "
                                 "confira o bind DN e a senha em Configurações.") from erro
    except LDAPException as erro:
        raise HTTPException(502, f"Sem conexão com o servidor LDAP para buscar os e-mails "
                                 f"({erro.__class__.__name__}).") from erro
    return mapa


def _buscar_usuario(config: dict, usuario_txt: str) -> tuple[str, str, str] | None:
    """(dn, email, nome) do usuário no diretório, ou None quando não há exatamente um resultado."""
    filtro = config["filtro_usuario"].replace("{usuario}", escape_filter_chars(usuario_txt)) \
                                     .replace("{email}", escape_filter_chars(usuario_txt))
    atributo_email = config.get("atributo_email") or "mail"
    atributo_nome = config.get("atributo_nome") or "displayName"
    with _conectar(config, config.get("bind_dn"), config.get("bind_senha")) as conexao:
        conexao.search(config["base_dn"], filtro, attributes=[atributo_email, atributo_nome])
        if len(conexao.entries) != 1:
            return None
        entrada = conexao.entries[0]
        email = str(entrada[atributo_email].value or "").strip().lower()
        nome = str(entrada[atributo_nome].value or "").strip()
        return entrada.entry_dn, email, nome


@router.post("/auth/ldap")
def entrar_ldap(dados: LoginLdap, request: Request, response: Response):
    usuario_txt = (dados.usuario or "").strip()
    ip = _ip(request)
    if not usuario_txt or not dados.senha:
        raise HTTPException(422, "Informe o usuário da rede e a senha.")

    with bd.pool.connection() as con:
        linha = _provedor(con)
        if not linha["habilitado"]:
            raise HTTPException(503, "O login pela rede (LDAP) está desativado. Fale com um administrador.")
        config = _config_pronta(linha)

        falhas = con.execute(
            "SELECT count(*) AS n FROM sistema.auditoria "
            "WHERE acao = 'login.ldap_errado' AND alvo = %s AND em > now() - interval '5 minutes'",
            (usuario_txt,),
        ).fetchone()["n"]
        if falhas >= 5:
            raise HTTPException(429, "Muitas tentativas. Aguarde 5 minutos e tente de novo.")

        def falha_de_login():
            _auditar(con, "login.ldap_errado", None, usuario_txt, ip)
            con.commit()   # a tentativa errada fica registrada mesmo com o erro
            return HTTPException(401, "Usuário ou senha incorretos.")

        try:
            encontrado = _buscar_usuario(config, usuario_txt)
        except LDAPBindError as erro:
            raise HTTPException(502, "O LDAP recusou o usuário de serviço — confira o bind DN e a senha "
                                     "em Configurações.") from erro
        except LDAPException as erro:
            raise HTTPException(502, f"Sem conexão com o servidor LDAP ({erro.__class__.__name__}). "
                                     "Confira o endereço e a rede.") from erro
        if not encontrado:
            raise falha_de_login()
        dn, email, nome = encontrado

        try:   # a senha do usuário só é usada neste bind; nunca é gravada
            _conectar(config, dn, dados.senha).unbind()
        except LDAPBindError:
            raise falha_de_login()
        except LDAPException as erro:
            raise HTTPException(502, f"Sem conexão com o servidor LDAP ({erro.__class__.__name__}).") from erro

        if not RE_EMAIL.match(email):
            _auditar(con, "login.ldap_recusado", None, f"{usuario_txt}: sem e-mail no diretório", ip)
            raise HTTPException(403, "Sua conta da rede não tem e-mail no diretório. Fale com a TI.")
        dominios = bd.configuracao(con, "dominios_permitidos") or []
        if dominios and email.split("@")[1] not in dominios:
            _auditar(con, "login.ldap_recusado", None, email, ip)
            raise HTTPException(403, f"A conta {email} não é @{' ou @'.join(dominios)}.")

        usuario = con.execute(
            "SELECT id, nome, email, perfil, ativo FROM sistema.usuarios WHERE lower(email) = %s", (email,)
        ).fetchone()
        if usuario and not usuario["ativo"]:
            raise HTTPException(403, "Seu acesso está desativado. Fale com um administrador.")
        if not usuario:
            admins_iniciais = [a.lower() for a in (bd.configuracao(con, "admins_iniciais") or [])]
            if email not in admins_iniciais:
                _auditar(con, "login.ldap_recusado", None, email, ip)
                raise HTTPException(403, "Seu e-mail não está cadastrado. Peça a um administrador para "
                                         "cadastrar você em Configurações → Usuários.")
            usuario = con.execute(
                "INSERT INTO sistema.usuarios (email, perfil) VALUES (%s, 'administrador') "
                "RETURNING id, nome, email, perfil, ativo", (email,),
            ).fetchone()
        if not usuario["nome"] and nome:
            con.execute("UPDATE sistema.usuarios SET nome = %s WHERE id = %s", (nome, usuario["id"]))

        _emitir_sessao(con, usuario, "ldap", request, response)

    return {"nome": usuario["nome"] or nome, "email": usuario["email"], "perfil": usuario["perfil"]}


# ---------------------------------------------------------------- configuração (admin)
@router.get("/auth/ldap/configuracao")
def ver_configuracao_ldap(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        linha = con.execute(
            "SELECT habilitado, parametros, segredos_cifrados IS NOT NULL AS senha_definida, "
            "ultimo_teste_em, ultimo_teste_ok, ultimo_teste_msg "
            "FROM sistema.provedores_autenticacao WHERE tipo = 'ldap'").fetchone()
    parametros = linha["parametros"] or {}
    return {
        "habilitado": linha["habilitado"],
        "url": parametros.get("url") or "",
        "base_dn": parametros.get("base_dn") or "",
        "bind_dn": parametros.get("bind_dn") or "",
        "senha_definida": linha["senha_definida"],
        "start_tls": bool(parametros.get("start_tls", True)),
        "validar_certificado": bool(parametros.get("validar_certificado", True)),
        "filtro_usuario": parametros.get("filtro_usuario") or "(&(objectClass=user)(sAMAccountName={usuario}))",
        "atributo_email": parametros.get("atributo_email") or "mail",
        "atributo_nome": parametros.get("atributo_nome") or "displayName",
        "timeout_s": int(parametros.get("timeout_s") or 10),
        "ultimo_teste_em": linha["ultimo_teste_em"].isoformat() if linha["ultimo_teste_em"] else None,
        "ultimo_teste_ok": linha["ultimo_teste_ok"],
        "ultimo_teste_msg": linha["ultimo_teste_msg"],
    }


@router.put("/auth/ldap/configuracao")
def gravar_configuracao_ldap(dados: ConfiguracaoLdap, request: Request):
    admin = exigir_admin(request)
    url = dados.url.strip()
    if not re.match(r"^ldaps?://\S+$", url, re.I):
        raise HTTPException(422, "Endereço inválido: use ldap://servidor:389 ou ldaps://servidor:636.")
    if not dados.base_dn.strip():
        raise HTTPException(422, "Informe o Base DN (ex.: DC=conorte-br,DC=com).")
    if "{usuario}" not in dados.filtro_usuario and "{email}" not in dados.filtro_usuario:
        raise HTTPException(422, "O filtro precisa conter {usuario} (ou {email}), que é trocado "
                                 "pelo que a pessoa digitar.")
    if not 1 <= dados.timeout_s <= 60:
        raise HTTPException(422, "Tempo limite inválido (1 a 60 segundos).")

    parametros = {
        "url": url, "base_dn": dados.base_dn.strip(), "bind_dn": dados.bind_dn.strip(),
        "start_tls": dados.start_tls, "validar_certificado": dados.validar_certificado,
        "filtro_usuario": dados.filtro_usuario.strip(), "atributo_email": dados.atributo_email.strip() or "mail",
        "atributo_nome": dados.atributo_nome.strip() or "displayName", "timeout_s": dados.timeout_s,
    }
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.provedores_autenticacao SET parametros = parametros || %s::jsonb, "
            "atualizado_por = %s WHERE tipo = 'ldap'",
            (json.dumps(parametros), admin["id"]),
        )
        if dados.bind_senha:
            con.execute("UPDATE sistema.provedores_autenticacao SET segredos_cifrados = %s WHERE tipo = 'ldap'",
                        (segredos.cifrar(dados.bind_senha).encode(),))
        elif not parametros["bind_dn"]:   # sem usuário de serviço, a senha salva não faz sentido
            con.execute("UPDATE sistema.provedores_autenticacao SET segredos_cifrados = NULL WHERE tipo = 'ldap'")
        _auditar(con, "ldap.config_alterada", admin["id"], url, _ip(request))
        senha_definida = con.execute(
            "SELECT segredos_cifrados IS NOT NULL AS tem FROM sistema.provedores_autenticacao "
            "WHERE tipo = 'ldap'").fetchone()["tem"]
    aviso = ""
    if url.lower().startswith("ldap://") and not dados.start_tls:
        aviso = " Atenção: sem ldaps:// e sem StartTLS, as senhas viajam em claro na rede."
    return {"mensagem": "Parâmetros do LDAP salvos." + aviso, "senha_definida": senha_definida}


@router.post("/auth/ldap/testar")
def testar_ldap(dados: TesteLdap, request: Request):
    """Testa o bind de serviço e, se informado, a busca de um usuário de exemplo (sem senha)."""
    admin = exigir_admin(request)
    with bd.pool.connection() as con:
        linha = _provedor(con)
    try:
        config = _config_pronta(linha)
    except HTTPException as erro:
        raise HTTPException(422, str(erro.detail))

    try:
        _conectar(config, config.get("bind_dn"), config.get("bind_senha")).unbind()
        resultado, ok = ("Conexão e bind de serviço OK." if config.get("bind_dn")
                         else "Conexão OK (busca anônima, sem usuário de serviço)."), True
    except LDAPBindError:
        resultado, ok = "O servidor recusou o usuário de serviço: confira o bind DN e a senha.", False
    except LDAPException as erro:
        resultado, ok = (f"Sem conexão com {config['url']} ({erro.__class__.__name__}). "
                         "Confira o endereço, a porta e se o servidor da API alcança o controlador "
                         "de domínio pela rede.", False)

    exemplo = (dados.usuario_exemplo or "").strip()
    if ok and exemplo:
        try:
            encontrado = _buscar_usuario(config, exemplo)
            if encontrado:
                resultado += f" Usuário \"{exemplo}\" encontrado: {encontrado[1] or 'sem e-mail'}" \
                             f" ({encontrado[2] or 'sem nome'})."
            else:
                resultado += f" Usuário \"{exemplo}\" não encontrado (ou mais de um resultado) — " \
                             "confira o filtro e o Base DN."
        except LDAPException as erro:
            resultado, ok = resultado + f" A busca falhou ({erro.__class__.__name__}).", False

    with bd.pool.connection() as con:
        con.execute("UPDATE sistema.provedores_autenticacao SET ultimo_teste_em = now(), "
                    "ultimo_teste_ok = %s, ultimo_teste_msg = %s WHERE tipo = 'ldap'", (ok, resultado))
        _auditar(con, "ldap.testado", admin["id"], resultado[:200], _ip(request))
    return {"ok": ok, "mensagem": resultado}

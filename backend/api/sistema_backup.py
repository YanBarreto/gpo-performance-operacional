"""Backup e restauração das configurações do sistema (Configurações → Backup), para levar o
ambiente ao servidor definitivo. Mesmo formato do painel-gestao-recursos.

O que entra: sistema.configuracoes, provedores de autenticação (com os segredos), conexões
(chave secreta do Supabase, token do PSuite) e usuários (perfis e a senha local do admin).
O que fica de fora: sessões, códigos de e-mail, auditoria, histórico de cópias e importações
e os dados copiados (public.docs/fato/historico — uma cópia nova refaz).

Segredos: no banco eles ficam cifrados com o GPO_SEGREDO do servidor, que muda de máquina
para máquina. O backup os decifra e cifra o ARQUIVO INTEIRO com uma senha escolhida pelo
administrador (PBKDF2-SHA256 de 600 mil iterações + Fernet). Na restauração, a senha abre o
arquivo e cada segredo é recifrado com o GPO_SEGREDO do servidor de destino. Convenção:
toda chave jsonb *_cifrada/_cifrado vira *_aberta/_aberto dentro do arquivo, e volta ao cifrar.
"""
import base64
import datetime
import json
import secrets

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

import bd
import segredos
from autenticacao import _auditar, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")

FORMATO = "gpo-kw-backup"
VERSAO = 1
ITERACOES = 600_000


class PedidoBackup(BaseModel):
    senha: str


class PedidoRestauracao(BaseModel):
    senha: str
    conteudo: str   # o texto do arquivo .gpobak (a tela lê com FileReader)


def _fernet_da_senha(senha: str, salt: bytes) -> Fernet:
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITERACOES)
    return Fernet(base64.urlsafe_b64encode(kdf.derive(senha.encode())))


def _abrir_cifrados(valor):
    """Troca, recursivamente, chaves *_cifrada/_cifrado pelo texto em claro em *_aberta/_aberto."""
    if isinstance(valor, dict):
        novo = {}
        for chave, item in valor.items():
            if chave.endswith(("_cifrada", "_cifrado")) and isinstance(item, str) and item:
                sufixo = "_aberta" if chave.endswith("_cifrada") else "_aberto"
                novo[chave[:-8] + sufixo] = segredos.decifrar(item)
            else:
                novo[chave] = _abrir_cifrados(item)
        return novo
    if isinstance(valor, list):
        return [_abrir_cifrados(item) for item in valor]
    return valor


def _fechar_cifrados(valor):
    """Inverso de _abrir_cifrados: recifra *_aberta/_aberto com o GPO_SEGREDO deste servidor."""
    if isinstance(valor, dict):
        novo = {}
        for chave, item in valor.items():
            if chave.endswith(("_aberta", "_aberto")) and isinstance(item, str) and item:
                sufixo = "_cifrada" if chave.endswith("_aberta") else "_cifrado"
                novo[chave[:-7] + sufixo] = segredos.cifrar(item)
            else:
                novo[chave] = _fechar_cifrados(item)
        return novo
    if isinstance(valor, list):
        return [_fechar_cifrados(item) for item in valor]
    return valor


def _segredo_coluna_aberto(cifrado) -> str | None:
    return segredos.decifrar(bytes(cifrado).decode()) if cifrado else None


@router.post("/sistema/backup")
def gerar_backup(dados: PedidoBackup, request: Request):
    """Gera e baixa o arquivo .gpobak com as configurações e os segredos, cifrado pela senha."""
    usuario = exigir_admin(request)
    if len(dados.senha) < 8:
        raise HTTPException(422, "Escolha uma senha de pelo menos 8 caracteres para proteger o backup "
                                 "(sem ela o arquivo não abre — anote bem).")

    with bd.pool.connection() as con:
        try:
            conteudo = {
                "formato": FORMATO,
                "versao": VERSAO,
                "gerado_em": datetime.datetime.now().astimezone().isoformat(),
                "gerado_por": usuario["email"],
                "configuracoes": con.execute(
                    "SELECT chave, valor, descricao FROM sistema.configuracoes ORDER BY chave").fetchall(),
                "provedores": [
                    {**linha, "parametros": _abrir_cifrados(linha["parametros"]),
                     "segredo_aberto": _segredo_coluna_aberto(linha.pop("segredos_cifrados"))}
                    for linha in con.execute(
                        "SELECT tipo, rotulo, habilitado, ordem, parametros, segredos_cifrados "
                        "FROM sistema.provedores_autenticacao ORDER BY ordem").fetchall()
                ],
                "conexoes": [
                    {**linha, "parametros": _abrir_cifrados(linha["parametros"]),
                     "segredo_aberto": _segredo_coluna_aberto(linha.pop("segredos_cifrados"))}
                    for linha in con.execute(
                        "SELECT tipo, nome, parametros, ativa, segredos_cifrados "
                        "FROM sistema.conexoes ORDER BY id").fetchall()
                ],
                "usuarios": [
                    {**linha, "email": str(linha["email"])}
                    for linha in con.execute(
                        "SELECT email, nome, perfil, ativo, senha_hash FROM sistema.usuarios ORDER BY email"
                    ).fetchall()
                ],
            }
        except segredos.ErroDeCifra:
            raise HTTPException(503, "Um segredo salvo não pôde ser decifrado (o GPO_SEGREDO do servidor "
                                     "mudou desde o cadastro). Cadastre de novo os segredos em Configurações "
                                     "e gere o backup outra vez.")
        _auditar(con, "sistema.backup_gerado", usuario["id"], None, _ip(request))

    salt = secrets.token_bytes(16)
    envelope = {
        "formato": FORMATO + "-cifrado",
        "versao": VERSAO,
        "kdf": "pbkdf2-sha256",
        "iteracoes": ITERACOES,
        "salt": base64.b64encode(salt).decode(),
        "dados": _fernet_da_senha(dados.senha, salt).encrypt(
            json.dumps(conteudo, ensure_ascii=False, default=str).encode()).decode(),
    }
    nome = "gpo-backup-" + datetime.datetime.now().strftime("%Y%m%d-%H%M") + ".gpobak"
    return Response(content=json.dumps(envelope), media_type="application/octet-stream",
                    headers={"Content-Disposition": f'attachment; filename="{nome}"'})


@router.post("/sistema/restaurar")
def restaurar_backup(dados: PedidoRestauracao, request: Request):
    """Aplica um .gpobak neste servidor: configurações e provedores são substituídos, conexões e
    usuários são mesclados (upsert). Nada é apagado; o próprio administrador logado não perde acesso."""
    usuario = exigir_admin(request)
    try:
        envelope = json.loads(dados.conteudo)
        if envelope.get("formato") != FORMATO + "-cifrado":
            raise ValueError
        salt = base64.b64decode(envelope["salt"])
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "Este arquivo não é um backup do GPO (.gpobak).")
    if int(envelope.get("versao", 0)) > VERSAO:
        raise HTTPException(422, "O backup foi gerado por uma versão mais nova do sistema. "
                                 "Atualize este servidor antes de restaurar.")
    try:
        plano = _fernet_da_senha(dados.senha, salt).decrypt(envelope["dados"].encode())
    except InvalidToken:
        raise HTTPException(401, "Senha do backup incorreta (ou o arquivo foi alterado).")
    backup = json.loads(plano)
    if backup.get("formato") != FORMATO:
        raise HTTPException(422, "O conteúdo do backup não tem o formato esperado.")

    contagens = {"configuracoes": 0, "provedores": 0, "conexoes": 0, "usuarios": 0}
    with bd.pool.connection() as con:
        for item in backup.get("configuracoes", []):
            con.execute(
                "INSERT INTO sistema.configuracoes (chave, valor, descricao, atualizado_por) "
                "VALUES (%s, %s, %s, %s) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor, "
                "atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()",
                (item["chave"], json.dumps(item["valor"]), item.get("descricao") or item["chave"],
                 usuario["id"]),
            )
            contagens["configuracoes"] += 1

        for item in backup.get("provedores", []):
            segredo = item.get("segredo_aberto")
            atualizado = con.execute(
                "UPDATE sistema.provedores_autenticacao SET habilitado = %s, ordem = %s, "
                "parametros = %s, segredos_cifrados = %s, atualizado_por = %s WHERE tipo = %s",
                (item["habilitado"], item["ordem"], json.dumps(_fechar_cifrados(item["parametros"])),
                 segredos.cifrar(segredo).encode() if segredo else None, usuario["id"], item["tipo"]),
            ).rowcount
            contagens["provedores"] += atualizado   # tipo desconhecido neste servidor: ignorado

        for item in backup.get("conexoes", []):
            segredo = item.get("segredo_aberto")
            con.execute(
                "INSERT INTO sistema.conexoes (tipo, nome, parametros, ativa, segredos_cifrados, atualizado_por) "
                "VALUES (%s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (nome) DO UPDATE SET tipo = EXCLUDED.tipo, parametros = EXCLUDED.parametros, "
                "ativa = EXCLUDED.ativa, segredos_cifrados = EXCLUDED.segredos_cifrados, "
                "atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()",
                (item["tipo"], item["nome"], json.dumps(_fechar_cifrados(item["parametros"])),
                 item.get("ativa", True),
                 segredos.cifrar(segredo).encode() if segredo else None, usuario["id"]),
            )
            contagens["conexoes"] += 1

        for item in backup.get("usuarios", []):
            email = (item.get("email") or "").strip().lower()
            if not email:
                continue
            if email == usuario["email"].lower():   # quem restaura nunca se tranca para fora
                con.execute(
                    "UPDATE sistema.usuarios SET nome = coalesce(%s, nome), "
                    "senha_hash = coalesce(%s, senha_hash) WHERE id = %s",
                    (item.get("nome"), item.get("senha_hash"), usuario["id"]),
                )
            else:
                con.execute(
                    "INSERT INTO sistema.usuarios (email, nome, perfil, ativo, senha_hash) "
                    "VALUES (%s, %s, %s, %s, %s) "
                    "ON CONFLICT ((lower(email))) DO UPDATE SET nome = coalesce(EXCLUDED.nome, sistema.usuarios.nome), "
                    "perfil = EXCLUDED.perfil, ativo = EXCLUDED.ativo, "
                    "senha_hash = coalesce(EXCLUDED.senha_hash, sistema.usuarios.senha_hash), "
                    "atualizado_em = now()",
                    (email, item.get("nome"), item.get("perfil") or "visualizador",
                     item.get("ativo", True), item.get("senha_hash")),
                )
            contagens["usuarios"] += 1

        _auditar(con, "sistema.restaurado", usuario["id"],
                 f"backup de {backup.get('gerado_em', '?')} por {backup.get('gerado_por', '?')}", _ip(request))

    return {"mensagem": ("Backup restaurado: os segredos foram recifrados com o segredo deste servidor. "
                         "Confira os testes de cada seção (Supabase, SMTP, Entra ID, LDAP, PSuite) e, se o "
                         "endereço do servidor mudou, ajuste a URL de retorno do Entra ID."),
            "contagens": contagens,
            "gerado_em": backup.get("gerado_em"), "gerado_por": backup.get("gerado_por")}

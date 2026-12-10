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
import cadastros
import segredos
from autenticacao import _auditar, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")

FORMATO = "gpo-kw-backup"
VERSAO = 2          # v2: seção opcional "dados" (public.docs / fato / historico)
ITERACOES = 600_000

# colunas exportadas/restauradas dos dados (historico sem o id, que é identity)
COLS_FATO = ("apontamento_id", "data", "data_iso", "mes", "dia_semana", "semana", "responsavel", "cliente",
             "contrato", "area", "subarea", "disciplina", "efetivo", "ordem_etapa", "etapa", "ini_plan",
             "fim_plan", "h_plan", "ini_real", "fim_real", "h_real", "situacao", "grupo", "impacto",
             "origem", "minutos", "pessoas", "pessoa_horas", "na_base", "observacao")
COLS_HISTORICO = ("fonte", "data_iso", "data", "dia_semana", "mes", "periodo", "semana", "unidade", "hora",
                  "planta_total", "planta_parcial", "un", "status", "campo_oficina", "especialidade",
                  "empresa", "amostrador", "cliente", "contrato", "situacao_cod", "situacao", "grupo", "qtde")


class PedidoBackup(BaseModel):
    senha: str
    incluir_dados: bool = False   # além das configurações, leva cadastros/apontamentos (docs), fato e historico


class PedidoRestauracao(BaseModel):
    senha: str
    conteudo: str   # o texto do arquivo .gpobak (a tela lê com FileReader)
    incluir_dados: bool = False    # grava os dados do arquivo (docs/fato/historico)
    incluir_config: bool = True    # False = só os dados: não toca em configurações, provedores e usuários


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
        if dados.incluir_dados:
            conteudo["dados"] = {
                "docs": con.execute(
                    "SELECT store, id, data, usuario FROM public.docs WHERE NOT deleted ORDER BY store, id"
                ).fetchall(),
                "fato": con.execute(
                    f"SELECT {', '.join(COLS_FATO)} FROM public.fato ORDER BY apontamento_id, ordem_etapa"
                ).fetchall(),
                "historico": con.execute(
                    f"SELECT {', '.join(COLS_HISTORICO)} FROM public.historico ORDER BY id"
                ).fetchall(),
            }
        _auditar(con, "sistema.backup_gerado", usuario["id"],
                 "com dados" if dados.incluir_dados else None, _ip(request))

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
    nome = ("gpo-backup-" + datetime.datetime.now().strftime("%Y%m%d-%H%M")
            + ("-com-dados" if dados.incluir_dados else "") + ".gpobak")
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

    if not dados.incluir_config and not dados.incluir_dados:
        raise HTTPException(422, "Escolha o que restaurar: as configurações, os dados, ou os dois.")
    contagens = {}
    with bd.pool.connection() as con:
        if dados.incluir_config:
            contagens.update({"configuracoes": 0, "provedores": 0, "conexoes": 0, "usuarios": 0})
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

        dados_backup = backup.get("dados") or {}
        if dados.incluir_dados:
            if not dados_backup:
                raise HTTPException(422, "Este arquivo não traz dados (foi gerado sem a opção "
                                         "\"incluir os dados\"). Restaure só as configurações ou gere "
                                         "um backup novo com dados.")
            contagens.update({"docs": 0, "fato": 0, "historico": 0})
            # cadastros e apontamentos: mesclados por (store, id); rev nova para os painéis sincronizarem
            for item in dados_backup.get("docs", []):
                con.execute(
                    "INSERT INTO public.docs (store, id, data, rev, deleted, atualizado, usuario) "
                    "VALUES (%s, %s, %s, nextval('public.docs_rev_seq'), false, now(), %s) "
                    "ON CONFLICT (store, id) DO UPDATE SET data = EXCLUDED.data, rev = EXCLUDED.rev, "
                    "deleted = false, atualizado = now(), usuario = EXCLUDED.usuario",
                    (item["store"], item["id"], json.dumps(item.get("data")), item.get("usuario")),
                )
                contagens["docs"] += 1
            # fato: substituído por apontamento presente no arquivo
            aps = sorted({item.get("apontamento_id") for item in dados_backup.get("fato", [])
                          if item.get("apontamento_id")})
            if aps:
                con.execute("DELETE FROM public.fato WHERE apontamento_id = ANY(%s)", (aps,))
            for item in dados_backup.get("fato", []):
                con.execute(
                    f"INSERT INTO public.fato ({', '.join(COLS_FATO)}) "
                    f"VALUES ({', '.join(['%s'] * len(COLS_FATO))})",
                    tuple(item.get(c) for c in COLS_FATO),
                )
                contagens["fato"] += 1
            # historico: substituído por fonte presente no arquivo (idempotente, como a importação)
            fontes = sorted({item.get("fonte") for item in dados_backup.get("historico", []) if item.get("fonte")})
            if fontes:
                con.execute("DELETE FROM public.historico WHERE fonte = ANY(%s)", (fontes,))
            for item in dados_backup.get("historico", []):
                con.execute(
                    f"INSERT INTO public.historico ({', '.join(COLS_HISTORICO)}) "
                    f"VALUES ({', '.join(['%s'] * len(COLS_HISTORICO))})",
                    tuple(item.get(c) for c in COLS_HISTORICO),
                )
                contagens["historico"] += 1

        escopo = ("configurações e dados" if dados.incluir_config and dados.incluir_dados
                  else "somente dados" if dados.incluir_dados else "somente configurações")
        _auditar(con, "sistema.restaurado", usuario["id"],
                 f"backup de {backup.get('gerado_em', '?')} por {backup.get('gerado_por', '?')} ({escopo})",
                 _ip(request))

    if dados.incluir_dados:
        # dados/cadastros.json prevalece sobre o banco quando a API sobe: sem espelhar, os
        # cadastros restaurados seriam marcados como excluídos na próxima inicialização
        cadastros.espelhar()

    partes = []
    if dados.incluir_config:
        partes.append("Backup restaurado: os segredos foram recifrados com o segredo deste servidor. "
                      "Confira os testes de cada seção (Supabase, SMTP, Entra ID, LDAP, PSuite) e, se o "
                      "endereço do servidor mudou, ajuste a URL de retorno do Entra ID.")
    if dados.incluir_dados:
        partes.append(("Os dados também foram gravados" if dados.incluir_config else
                       "Dados do backup gravados (as configurações deste servidor não foram alteradas)")
                      + " — os painéis abertos recebem tudo na próxima sincronização (ou recarregue a página).")
    msg = " ".join(partes)
    return {"mensagem": msg,
            "contagens": contagens,
            "gerado_em": backup.get("gerado_em"), "gerado_por": backup.get("gerado_por")}

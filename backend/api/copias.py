"""Cópia Supabase → PostgreSQL local e escolha da fonte de dados do painel (só administrador).
Mesmo desenho do painel-gestao-recursos, adaptado ao GPO: como o banco local aplica as MESMAS
migrações do Supabase, a cópia substitui public.docs, public.fato e public.historico direto.

O motor roda numa thread da própria API e usa duas conexões próprias com o banco local:
- log (autocommit): sistema.copias / copia_etapas / copia_eventos — o progresso e o log
  ficam salvos mesmo quando a substituição dos dados é desfeita;
- trabalho: UMA transação para limpar e regravar as três tabelas (erro ou cancelamento =
  ROLLBACK; o painel segue na versão anterior).

A leitura do Supabase usa a chave secreta (service_role), cadastrada em Configurações.
"""
import datetime
import json
import re
import threading
import urllib.error
import urllib.request

import psycopg
from fastapi import APIRouter, HTTPException, Request
from psycopg.rows import dict_row
from pydantic import BaseModel

try:
    from zoneinfo import ZoneInfo
    FUSO = ZoneInfo("America/Sao_Paulo")
except Exception:  # sem tzdata na imagem: TZ do ambiente já é America/Sao_Paulo (naive)
    FUSO = None

import bd
from autenticacao import _auditar, _ip, exigir_admin
from supabase_servico import credenciais_leitura

router = APIRouter(prefix="/api/v1")

PAGINA = 1000
CONFIRMACAO = "SUBSTITUIR"

# (chave, título, ordem estável no PostgREST, INSERT da página inteira como jsonb)
EXTRACAO = [
    ("docs", "Cadastros e apontamentos (docs)", "store.asc,id.asc",
     "INSERT INTO public.docs SELECT x.* FROM jsonb_populate_recordset(null::public.docs, %(linhas)s::jsonb) x "
     "ON CONFLICT (store, id) DO NOTHING"),
    ("fato", "Linhas de apontamento (fato)", "apontamento_id.asc,ordem_etapa.asc,etapa.asc,situacao.asc,impacto.asc",
     "INSERT INTO public.fato SELECT x.* FROM jsonb_populate_recordset(null::public.fato, %(linhas)s::jsonb) x"),
    ("historico", "Histórico da amostragem (historico)", "id.asc",
     "INSERT INTO public.historico OVERRIDING SYSTEM VALUE "
     "SELECT x.* FROM jsonb_populate_recordset(null::public.historico, %(linhas)s::jsonb) x"),
]


class PedidoCopia(BaseModel):
    confirmacao: str | None = None


class FonteDados(BaseModel):
    fonte: str


class AgendaCopia(BaseModel):
    ativa: bool
    horarios: list[str] = []


class _Cancelada(Exception):
    pass


# ---------------------------------------------------------------- leitura do Supabase (REST)
def _contar(parametros: dict, cab: dict, tabela: str) -> int | None:
    pedido = urllib.request.Request(
        f"{parametros['url']}/rest/v1/{tabela}?select=*",
        headers={**cab, "Range-Unit": "items", "Range": "0-0", "Prefer": "count=exact"},
    )
    with urllib.request.urlopen(pedido, timeout=30) as resposta:
        total = (resposta.headers.get("Content-Range") or "").split("/")[-1]
    return int(total) if total.isdigit() else None


def _pagina(parametros: dict, cab: dict, tabela: str, ordem: str, inicio: int) -> list:
    pedido = urllib.request.Request(
        f"{parametros['url']}/rest/v1/{tabela}?select=*&order={ordem}",
        headers={**cab, "Range-Unit": "items", "Range": f"{inicio}-{inicio + PAGINA - 1}"},
    )
    with urllib.request.urlopen(pedido, timeout=120) as resposta:
        return json.load(resposta)


def _erro_legivel(erro: Exception) -> str:
    if isinstance(erro, HTTPException):
        return str(erro.detail)
    if isinstance(erro, urllib.error.HTTPError):
        corpo = erro.read().decode("utf-8", "replace")[:300]
        return f"O Supabase respondeu HTTP {erro.code}: {corpo}"
    if isinstance(erro, OSError):
        return f"Falha de rede ao falar com o Supabase: {erro}"
    return str(erro) or erro.__class__.__name__


def _dados_locais(con) -> dict:
    return con.execute(
        "SELECT (SELECT count(*) FROM public.docs WHERE NOT deleted) AS docs, "
        "(SELECT count(*) FROM public.historico) AS historico, "
        "(SELECT count(*) FROM public.fato) AS fato").fetchone()


# ---------------------------------------------------------------- motor
class _Motor:
    def __init__(self, copia_id: int):
        self.copia = copia_id
        self.log = psycopg.connect(bd.URL_BANCO, autocommit=True, row_factory=dict_row)
        self.trab = psycopg.connect(bd.URL_BANCO, autocommit=True, row_factory=dict_row)
        self.etapas: dict[str, int] = {}
        self.avisos = 0

    # -- registro de etapas e log (conexão autocommit: sobrevive ao ROLLBACK da substituição)
    def criar_etapas(self):
        arvore = [("preparacao", "Preparação", None, 1, "testes"),
                  ("extracao", "Extração do Supabase e regravação local", None, 4, "linhas")]
        arvore += [(f"extracao.{chave}", titulo, "extracao", 1, "linhas") for chave, titulo, _, _ in EXTRACAO]
        arvore += [("aplicacao", "Aplicação (transação única)", None, 1, "tabelas"),
                   ("verificacao", "Verificação", None, 1, "tabelas")]
        for ordem, (chave, titulo, pai, peso, unidade) in enumerate(arvore, start=1):
            linha = self.log.execute(
                "INSERT INTO sistema.copia_etapas (copia_id, pai_id, chave, titulo, ordem, peso, unidade) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING id",
                (self.copia, self.etapas.get(pai), chave, titulo, ordem, peso, unidade),
            ).fetchone()
            self.etapas[chave] = linha["id"]

    def evento(self, nivel: str, mensagem: str, etapa: str | None = None, detalhes=None):
        if nivel == "aviso":
            self.avisos += 1
        self.log.execute(
            "INSERT INTO sistema.copia_eventos (copia_id, etapa_id, nivel, mensagem, detalhes) "
            "VALUES (%s, %s, %s, %s, %s)",
            (self.copia, self.etapas.get(etapa), nivel, mensagem,
             json.dumps(detalhes, ensure_ascii=False, default=str) if detalhes is not None else None),
        )

    def etapa_inicia(self, chave: str, total: int | None = None):
        self.checar_cancelamento()
        self.log.execute(
            "UPDATE sistema.copia_etapas SET status = 'executando', iniciado_em = now(), total = coalesce(%s, total) "
            "WHERE id = %s", (total, self.etapas[chave]),
        )

    def etapa_avanca(self, chave: str, concluidos: int, total: int | None = None):
        self.log.execute(
            "UPDATE sistema.copia_etapas SET concluidos = %s, total = coalesce(%s, total) WHERE id = %s",
            (concluidos, total, self.etapas[chave]),
        )

    def etapa_termina(self, chave: str, status: str = "sucesso", mensagem: str | None = None, avisos: int = 0):
        self.log.execute(
            "UPDATE sistema.copia_etapas SET status = %s, mensagem = %s, avisos = avisos + %s, "
            "concluido_em = now(), total = coalesce(total, concluidos), "
            "concluidos = CASE WHEN %s IN ('sucesso', 'aviso') THEN coalesce(total, concluidos) ELSE concluidos END "
            "WHERE id = %s", (status, mensagem, avisos, status, self.etapas[chave]),
        )

    def checar_cancelamento(self):
        pedido = self.log.execute(
            "SELECT cancelamento_pedido_em FROM sistema.copias WHERE id = %s", (self.copia,)
        ).fetchone()
        if pedido and pedido["cancelamento_pedido_em"]:
            raise _Cancelada()

    # -- execução
    def executar(self):
        try:
            self.log.execute("UPDATE sistema.copias SET status = 'executando', iniciado_em = now() WHERE id = %s",
                             (self.copia,))
            self.criar_etapas()
            resumo = self._rodar()
            status = "sucesso_com_avisos" if self.avisos else "sucesso"
            self.log.execute(
                "UPDATE sistema.copias SET status = %s, concluido_em = now(), resumo = %s WHERE id = %s",
                (status, json.dumps(resumo, ensure_ascii=False, default=str), self.copia),
            )
            self.evento("sucesso", "Cópia concluída." if status == "sucesso"
                        else "Cópia concluída com avisos — veja o log.")
        except _Cancelada:
            self.log.execute(
                "UPDATE sistema.copias SET status = 'cancelada', concluido_em = now() WHERE id = %s", (self.copia,))
            self.log.execute(
                "UPDATE sistema.copia_etapas SET status = 'cancelada', concluido_em = now() "
                "WHERE copia_id = %s AND status IN ('pendente', 'executando')", (self.copia,))
            self.evento("aviso", "Cópia cancelada a pedido. Os dados locais anteriores continuam valendo.")
        except Exception as erro:  # qualquer falha termina a cópia com o motivo legível no log
            motivo = _erro_legivel(erro)
            self.log.execute(
                "UPDATE sistema.copias SET status = 'erro', concluido_em = now(), erro = %s WHERE id = %s",
                (motivo, self.copia))
            self.log.execute(
                "UPDATE sistema.copia_etapas SET status = 'erro', concluido_em = now(), erros = erros + 1 "
                "WHERE copia_id = %s AND status = 'executando'", (self.copia,))
            self.log.execute(
                "UPDATE sistema.copia_etapas SET status = 'cancelada' WHERE copia_id = %s AND status = 'pendente'",
                (self.copia,))
            self.evento("erro", f"A cópia falhou: {motivo} Os dados locais anteriores continuam valendo.")
        finally:
            self.log.close()
            self.trab.close()

    def _rodar(self) -> dict:
        # 1 · Preparação: chave secreta do Supabase e dados locais existentes.
        self.etapa_inicia("preparacao", total=2)
        parametros = self.log.execute(
            "SELECT parametros FROM sistema.conexoes WHERE tipo = 'supabase' AND ativa ORDER BY id LIMIT 1"
        ).fetchone()["parametros"]
        cab, credencial = credenciais_leitura(parametros)
        self.etapa_avanca("preparacao", 1)
        locais = _dados_locais(self.log)
        self.evento("info", f"Leitura do Supabase pela {credencial}. Dados locais atuais: "
                            f"{locais['docs']} documentos, {locais['fato']} linhas de fato e "
                            f"{locais['historico']} observações do histórico.", "preparacao")
        self.etapa_termina("preparacao")

        # 2 · Extração + regravação: tudo dentro de UMA transação (erro/cancelamento = ROLLBACK).
        contagens_origem, contagens_gravadas = {}, {}
        self.etapa_inicia("extracao")
        with self.trab.transaction():
            for chave, titulo, ordem, sql in EXTRACAO:
                etapa = f"extracao.{chave}"
                total = _contar(parametros, cab, chave)
                contagens_origem[chave] = total
                self.etapa_inicia(etapa, total=total)
                self.trab.execute(f"DELETE FROM public.{chave}")
                lidas = gravadas = 0
                while True:
                    self.checar_cancelamento()
                    linhas = _pagina(parametros, cab, chave, ordem, lidas)
                    if not linhas:
                        break
                    cursor = self.trab.execute(sql, {"linhas": json.dumps(linhas, ensure_ascii=False)})
                    gravadas += cursor.rowcount
                    lidas += len(linhas)
                    self.etapa_avanca(etapa, lidas, total)
                    if len(linhas) < PAGINA:
                        break
                contagens_gravadas[chave] = gravadas
                if gravadas < lidas:
                    self.evento("aviso", f"{titulo}: {lidas - gravadas} linha(s) repetidas na paginação "
                                         "ficaram fora da cópia.", etapa)
                    self.etapa_termina(etapa, "aviso", avisos=1)
                else:
                    self.evento("info", f"{titulo}: {gravadas} linha(s) copiadas.", etapa)
                    self.etapa_termina(etapa)
            self.etapa_termina("extracao")

            # 3 · Aplicação: sequências alinhadas e commit único.
            self.etapa_inicia("aplicacao", total=2)
            self.trab.execute(
                "SELECT setval('public.docs_rev_seq', greatest(coalesce(max(rev), 0), 1)) FROM public.docs")
            self.trab.execute(
                "SELECT setval(pg_get_serial_sequence('public.historico', 'id'), "
                "greatest(coalesce(max(id), 0), 1)) FROM public.historico")
            self.etapa_avanca("aplicacao", 1)
            self.checar_cancelamento()
        # commit aconteceu aqui (saída do with sem erro)
        self.etapa_avanca("aplicacao", 2)
        self.evento("info", "Transação confirmada: docs, fato e historico substituídos de uma vez.", "aplicacao")
        self.etapa_termina("aplicacao")

        # 4 · Verificação: origem × destino, depois do commit.
        self.etapa_inicia("verificacao", total=len(EXTRACAO))
        destino = self.trab.execute(
            "SELECT (SELECT count(*) FROM public.docs) AS docs, (SELECT count(*) FROM public.fato) AS fato, "
            "(SELECT count(*) FROM public.historico) AS historico").fetchone()
        for n, (chave, titulo, _, _) in enumerate(EXTRACAO, start=1):
            origem = contagens_origem.get(chave)
            if origem is not None and origem != destino[chave]:
                self.evento("aviso", f"{titulo}: {origem} linha(s) na origem e {destino[chave]} no destino.",
                            "verificacao")
            self.etapa_avanca("verificacao", n)
        self.evento("info", f"Destino: {destino['docs']} docs · {destino['fato']} fato · "
                            f"{destino['historico']} historico.", "verificacao")
        self.etapa_termina("verificacao")

        return {"origem": contagens_origem, "gravadas": contagens_gravadas, "destino": dict(destino),
                "avisos": self.avisos}


def encerrar_copias_orfas():
    """Na subida da API: uma cópia 'executando' de um processo anterior nunca vai terminar."""
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.copias SET status = 'erro', concluido_em = now(), "
            "erro = 'A API foi reiniciada durante a cópia.' WHERE status IN ('pendente', 'executando')")


# ---------------------------------------------------------------- cópia agendada
RE_HORARIO = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
JANELA_MIN = 15          # o horário ainda vale até 15 min depois (ex.: API reiniciando às 06:03)
parar_agendador = threading.Event()
_slots_com_falha: set[str] = set()   # evita repetir a mesma falha a cada 30 s dentro da janela


def _agenda(con) -> dict:
    valor = bd.configuracao(con, "copia_agendada") or {}
    horarios = sorted(h for h in (valor.get("horarios") or []) if isinstance(h, str) and RE_HORARIO.match(h))
    return {"ativa": bool(valor.get("ativa")), "horarios": horarios[:2]}


def _proxima_execucao(agenda: dict):
    if not agenda["ativa"] or not agenda["horarios"]:
        return None
    agora = datetime.datetime.now(FUSO)
    for dias in (0, 1):
        dia = agora.date() + datetime.timedelta(days=dias)
        for horario in agenda["horarios"]:
            hora, minuto = map(int, horario.split(":"))
            alvo = datetime.datetime(dia.year, dia.month, dia.day, hora, minuto, tzinfo=FUSO)
            if alvo > agora:
                return alvo
    return None


def _iniciar_copia_agendada(con, conexao: dict, horario: str) -> int:
    locais = _dados_locais(con)
    havia_dados = bool(locais["docs"] or locais["historico"] or locais["fato"])
    copia = con.execute(
        "INSERT INTO sistema.copias (conexao_id, havia_dados_locais, confirmacao_texto) "
        "VALUES (%s, %s, %s) RETURNING id",
        (conexao["id"], havia_dados, f"{CONFIRMACAO} (agendada {horario})" if havia_dados else None),
    ).fetchone()
    _auditar(con, "copia.agendada_iniciada", None, f"{copia['id']} ({horario})", None)
    return copia["id"]


def _tique_agendador():
    with bd.pool.connection() as con:
        agenda = _agenda(con)
        if not agenda["ativa"]:
            return
        agora = datetime.datetime.now(FUSO)
        for horario in agenda["horarios"]:
            hora, minuto = map(int, horario.split(":"))
            alvo = agora.replace(hour=hora, minute=minuto, second=0, microsecond=0)
            if not (alvo <= agora < alvo + datetime.timedelta(minutes=JANELA_MIN)):
                continue
            slot = alvo.isoformat()
            if slot in _slots_com_falha:
                continue
            # Já houve cópia (manual ou agendada) desde o horário? Então este slot está atendido.
            if con.execute("SELECT 1 FROM sistema.copias WHERE solicitado_em >= %s LIMIT 1", (alvo,)).fetchone():
                continue
            conexao = con.execute(
                "SELECT id, parametros FROM sistema.conexoes WHERE tipo = 'supabase' AND ativa ORDER BY id LIMIT 1"
            ).fetchone()
            try:
                if not conexao or not conexao["parametros"].get("url"):
                    raise HTTPException(503, "nenhuma conexão Supabase ativa configurada")
                credenciais_leitura(conexao["parametros"])
                copia_id = _iniciar_copia_agendada(con, conexao, horario)
            except psycopg.errors.UniqueViolation:
                return  # já há uma cópia em andamento; o slot é reavaliado no próximo tique
            except HTTPException as erro:
                _slots_com_falha.add(slot)
                _auditar(con, "copia.agendada_falhou", None, f"{horario}: {erro.detail}", None)
                continue
            threading.Thread(target=_Motor(copia_id).executar, name=f"copia-{copia_id}", daemon=True).start()


def agendador():
    """Thread iniciada na subida da API: confere a agenda a cada 30 s."""
    while not parar_agendador.wait(30):
        try:
            _tique_agendador()
        except Exception as erro:  # o agendador nunca morre por um tique com problema
            print(f"[copia agendada] tique falhou: {erro}", flush=True)


# ---------------------------------------------------------------- endpoints
def _ultima_copia_ok(con) -> dict | None:
    return con.execute(
        "SELECT id, status, concluido_em, resumo FROM sistema.copias "
        "WHERE status IN ('sucesso', 'sucesso_com_avisos') ORDER BY id DESC LIMIT 1").fetchone()


@router.get("/copias")
def listar_copias(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        desligado = bool(bd.configuracao(con, "supabase_desligado"))
        fonte = "postgres" if desligado else (bd.configuracao(con, "fonte_dados_ativa") or "supabase")
        em_andamento = con.execute(
            "SELECT id FROM sistema.copias WHERE status IN ('pendente', 'executando') LIMIT 1").fetchone()
        copias = con.execute(
            "SELECT c.id, c.status, c.solicitado_em, c.iniciado_em, c.concluido_em, c.resumo, c.erro, "
            "coalesce(u.email, 'agendamento') AS solicitado_por "
            "FROM sistema.copias c LEFT JOIN sistema.usuarios u ON u.id = c.solicitado_por "
            "ORDER BY c.id DESC LIMIT 15").fetchall()
        ultima = _ultima_copia_ok(con)
        agenda = _agenda(con)
        locais = _dados_locais(con)
    proxima = _proxima_execucao(agenda)
    return {"fonte": fonte, "supabase_desligado": desligado,
            "em_andamento_id": em_andamento["id"] if em_andamento else None,
            "ultima_ok": ultima, "copias": copias, "locais": dict(locais),
            "agenda": agenda, "proxima": proxima.isoformat() if proxima else None}


@router.post("/copias", status_code=202)
def iniciar_copia(dados: PedidoCopia, request: Request):
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        conexao = con.execute(
            "SELECT id, parametros FROM sistema.conexoes WHERE tipo = 'supabase' AND ativa ORDER BY id LIMIT 1"
        ).fetchone()
        if not conexao or not conexao["parametros"].get("url"):
            raise HTTPException(503, "Nenhuma conexão Supabase ativa está configurada.")
        locais = _dados_locais(con)
        havia_dados = bool(locais["docs"] or locais["historico"] or locais["fato"])
        confirmacao = (dados.confirmacao or "").strip().upper() or None
        if havia_dados and confirmacao != CONFIRMACAO:
            raise HTTPException(428, f"A cópia local já tem {locais['docs']} documentos e "
                                     f"{locais['historico']} observações do histórico, que serão substituídos "
                                     f"pelo que está no Supabase (o Supabase não muda). "
                                     f"Digite {CONFIRMACAO} para confirmar.")

        # Falha rápida e clara se a chave secreta não está cadastrada (nada é gravado).
        credenciais_leitura(conexao["parametros"])
        try:
            copia = con.execute(
                "INSERT INTO sistema.copias (conexao_id, havia_dados_locais, confirmacao_texto, solicitado_por) "
                "VALUES (%s, %s, %s, %s) RETURNING id",
                (conexao["id"], havia_dados, confirmacao if havia_dados else None, usuario["id"]),
            ).fetchone()
        except psycopg.errors.UniqueViolation:
            raise HTTPException(409, "Já há uma cópia em andamento. Acompanhe pela tela ou cancele antes.")
        _auditar(con, "copia.iniciada", usuario["id"], str(copia["id"]), _ip(request))

    threading.Thread(target=_Motor(copia["id"]).executar, name=f"copia-{copia['id']}", daemon=True).start()
    return {"id": copia["id"]}


@router.get("/copias/{copia_id}")
def ver_copia(copia_id: int, request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        copia = con.execute(
            "SELECT c.*, u.email AS solicitado_por_email, sistema.copia_progresso_geral(c.id) AS geral "
            "FROM sistema.copias c LEFT JOIN sistema.usuarios u ON u.id = c.solicitado_por WHERE c.id = %s",
            (copia_id,)).fetchone()
        if not copia:
            raise HTTPException(404, "Cópia não encontrada.")
        etapas = con.execute(
            "SELECT e.id, e.pai_id, e.chave, e.titulo, e.ordem, e.status, e.unidade, e.total, e.concluidos, "
            "e.avisos, e.erros, e.mensagem, e.iniciado_em, e.concluido_em, p.pct "
            "FROM sistema.copia_etapas e JOIN sistema.copia_progresso(%s) p ON p.etapa_id = e.id "
            "ORDER BY e.ordem", (copia_id,)).fetchall()
    copia.pop("confirmacao_texto", None)
    return {**copia, "etapas": etapas}


@router.get("/copias/{copia_id}/eventos")
def eventos_da_copia(copia_id: int, request: Request, apos: int = 0, limite: int = 300):
    exigir_admin(request)
    with bd.pool.connection() as con:
        linhas = con.execute(
            "SELECT v.id, v.em, v.nivel, v.mensagem, e.chave AS etapa "
            "FROM sistema.copia_eventos v LEFT JOIN sistema.copia_etapas e ON e.id = v.etapa_id "
            "WHERE v.copia_id = %s AND v.id > %s ORDER BY v.id LIMIT %s",
            (copia_id, apos, min(max(limite, 1), 1000))).fetchall()
    return linhas


@router.post("/copias/{copia_id}/cancelar")
def cancelar_copia(copia_id: int, request: Request):
    usuario = exigir_admin(request)
    with bd.pool.connection() as con:
        copia = con.execute("SELECT status FROM sistema.copias WHERE id = %s", (copia_id,)).fetchone()
        if not copia:
            raise HTTPException(404, "Cópia não encontrada.")
        if copia["status"] not in ("pendente", "executando"):
            raise HTTPException(409, "Esta cópia já terminou; não há o que cancelar.")
        con.execute("UPDATE sistema.copias SET cancelamento_pedido_em = now() WHERE id = %s", (copia_id,))
        _auditar(con, "copia.cancelamento_pedido", usuario["id"], str(copia_id), _ip(request))
    return {"mensagem": "Cancelamento pedido. O motor interrompe no próximo passo; nada do que estava "
                        "no banco local se perde."}


@router.put("/config/copia-agendada")
def gravar_agenda(dados: AgendaCopia, request: Request):
    """Cópia automática: até 2 horários por dia (fuso de São Paulo), na mesma tela da cópia."""
    usuario = exigir_admin(request)
    horarios: list[str] = []
    for horario in dados.horarios:
        horario = (horario or "").strip()
        if not horario:
            continue
        if not RE_HORARIO.match(horario):
            raise HTTPException(422, f'Horário inválido: "{horario}". Use o formato HH:MM (ex.: 06:00).')
        if horario not in horarios:
            horarios.append(horario)
    if len(horarios) > 2:
        raise HTTPException(422, "No máximo 2 horários por dia.")
    if dados.ativa and not horarios:
        raise HTTPException(422, "Para ligar a cópia automática, informe pelo menos um horário.")

    agenda = {"ativa": dados.ativa, "horarios": sorted(horarios)}
    with bd.pool.connection() as con:
        con.execute(
            "UPDATE sistema.configuracoes SET valor = %s::jsonb, atualizado_por = %s "
            "WHERE chave = 'copia_agendada'",
            (json.dumps(agenda), usuario["id"]),
        )
        _auditar(con, "copia.agenda_alterada", usuario["id"], json.dumps(agenda), _ip(request))
    _slots_com_falha.clear()
    proxima = _proxima_execucao(agenda)
    if not agenda["ativa"]:
        mensagem = "Cópia automática desligada."
    else:
        mensagem = (f"Cópia automática ligada ({' e '.join(agenda['horarios'])}, horário de São Paulo). "
                    "A cópia substitui os dados locais vindos do Supabase, como a manual.")
    return {"agenda": agenda, "proxima": proxima.isoformat() if proxima else None, "mensagem": mensagem}


@router.get("/config/fonte-dados")
def ver_fonte_dados(request: Request):
    exigir_admin(request)
    with bd.pool.connection() as con:
        fonte = bd.configuracao(con, "fonte_dados_ativa") or "supabase"
        ultima = _ultima_copia_ok(con)
    return {"fonte": fonte, "ultima_ok": ultima}


@router.put("/config/fonte-dados")
def trocar_fonte_dados(dados: FonteDados, request: Request):
    usuario = exigir_admin(request)
    if dados.fonte not in ("supabase", "postgres"):
        raise HTTPException(422, "Fonte inválida. Use \"supabase\" ou \"postgres\".")
    with bd.pool.connection() as con:
        if dados.fonte == "postgres" and not _ultima_copia_ok(con):
            raise HTTPException(409, "Ainda não há uma cópia bem-sucedida. Copie os dados do Supabase antes "
                                     "de trocar a fonte para o PostgreSQL local.")
        con.execute("UPDATE sistema.configuracoes SET valor = to_jsonb(%s::text), atualizado_por = %s "
                    "WHERE chave = 'fonte_dados_ativa'", (dados.fonte, usuario["id"]))
        _auditar(con, "fonte.alterada", usuario["id"], dados.fonte, _ip(request))
    rotulo = "PostgreSQL local (cópia)" if dados.fonte == "postgres" else "Supabase (ao vivo, pela API)"
    return {"fonte": dados.fonte,
            "mensagem": f"O painel passa a ler do {rotulo}. Quem está com o painel aberto troca no próximo F5. "
                        "As gravações e as contas do app continuam indo ao Supabase."}

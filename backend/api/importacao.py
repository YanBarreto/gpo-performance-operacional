"""Importação da planilha legada de amostragem (Excel → public.historico).

Mesmo contrato do script scripts/importar_historico.py, agora como serviço da API
(Configurações → Migração legada; só administrador):
 - A planilha (aba ENTRADA DADOS) é enviada pela tela (multipart); nada fica gravado em disco.
 - 17 colunas por posição (A..Q): AMOSTRADOR, ANO, DATA, DIA, MÊS, PERÍODO, UNIDADE, HORA,
   PLANTA TOTAL, PLANTA PARCIAL, UN, STATUS, CAMPO/OFICINA, ESPECIALIDADE, EMPRESA,
   SITUAÇÃO ("01 - Trabalhando"), QTDE.
 - Tolerante ao formato brasileiro: datas como texto dd/mm/aaaa e números com vírgula.
 - IDEMPOTENTE por fonte: reimportar a mesma --fonte substitui os registros dela.
 - TRANSACIONAL: apagar + inserir + log rodam numa única transação; qualquer falha desfaz tudo.
 - Cada execução (sucesso ou erro) fica registrada em sistema.importacoes e na auditoria.
"""
import io
import re
from datetime import datetime, time as dt_time

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile

import bd
from autenticacao import _auditar, _ip, exigir_admin

router = APIRouter(prefix="/api/v1")

TAMANHO_MAX = 30 * 1024 * 1024   # 30 MB
COLUNAS = ("fonte", "data_iso", "data", "dia_semana", "mes", "periodo", "semana", "unidade", "hora",
           "planta_total", "planta_parcial", "un", "status", "campo_oficina", "especialidade",
           "empresa", "amostrador", "cliente", "contrato", "situacao_cod", "situacao", "grupo", "qtde")


def _grupo(cod: str) -> str:
    if cod in ("01", "02"):
        return "PRODUTIVO"
    if cod in ("11", "12"):
        return "NÃO PRODUTIVO"
    if cod == "NC":
        return "NÃO CLASSIFICADO"
    return "SUPLEMENTAR"


def _txt(v):
    return " ".join(str(v).split()) if v is not None and str(v).strip() != "" else None


def _data(v):
    """datetime da célula, aceitando datetime do Excel ou texto dd/mm/aaaa (formato brasileiro)."""
    if isinstance(v, datetime):
        return v
    if isinstance(v, str):
        m = re.match(r"^\s*(\d{1,2})/(\d{1,2})/(\d{2,4})\s*$", v)
        if m:
            d, mes, a = int(m.group(1)), int(m.group(2)), int(m.group(3))
            if a < 100:
                a += 2000
            try:
                return datetime(a, mes, d)
            except ValueError:
                return None
    return None


def _numero(v) -> float:
    """QTDE como número, aceitando vírgula decimal brasileira ("1,5") e milhar ("1.234,5")."""
    if v is None:
        return 0.0
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).strip()
    if not s:
        return 0.0
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def _hora(v):
    if isinstance(v, dt_time):
        return v.strftime("%H:%M")
    if isinstance(v, datetime):
        return v.strftime("%H:%M")
    return _txt(v)


def _ler_planilha(conteudo: bytes, aba: str, fonte: str, cliente: str, contrato: str):
    """Lê e tipa as linhas da planilha; devolve (linhas, ignoradas, sem_situacao)."""
    try:
        import openpyxl
    except ImportError:
        raise HTTPException(500, "O servidor está sem o pacote openpyxl (pip install openpyxl).")
    try:
        wb = openpyxl.load_workbook(io.BytesIO(conteudo), read_only=True, data_only=True)
    except Exception as erro:
        raise HTTPException(422, f"O arquivo não pôde ser aberto como planilha Excel: {erro}") from erro
    if aba not in wb.sheetnames:
        raise HTTPException(422, f'A planilha não tem a aba "{aba}". Abas encontradas: '
                                 + ", ".join(wb.sheetnames[:10]))
    ws = wb[aba]
    linhas, ignoradas, sem_situacao = [], 0, 0
    for r in ws.iter_rows(min_row=2, max_col=17, values_only=True):
        r = tuple(r) + (None,) * (17 - len(r))
        (amostrador, _ano, data_cel, dia, mes, periodo, unidade, hora, p_total, p_parcial,
         un, status, campo, espec, empresa, situacao, qtde) = r[:17]
        data = _data(data_cel)
        if data is None:
            if any(v is not None and str(v).strip() != "" for v in r[:17]):
                ignoradas += 1
            continue
        m = re.match(r"\s*(\d{2})\s*-", str(situacao or ""))
        cod = m.group(1) if m else "NC"
        if cod == "NC":
            sem_situacao += 1
        sem = re.search(r"(\d+)", str(periodo or ""))
        linhas.append((fonte, data.strftime("%Y-%m-%d"), data.strftime("%d/%m/%Y"), _txt(dia), _txt(mes),
                       _txt(periodo), int(sem.group(1)) if sem else None, _txt(unidade), _hora(hora),
                       _txt(p_total), _txt(p_parcial), _txt(un), _txt(status), _txt(campo), _txt(espec),
                       _txt(empresa), _txt(amostrador), cliente, contrato, cod,
                       _txt(situacao) if cod != "NC" else "NC – Não classificado", _grupo(cod), _numero(qtde)))
    wb.close()
    return linhas, ignoradas, sem_situacao


def _registrar(con, usuario_id, fonte, arquivo, aba, cliente, contrato, resumo, status, mensagem):
    con.execute(
        "INSERT INTO sistema.importacoes (usuario_id, fonte, arquivo, aba, cliente, contrato, importados, "
        "ignorados, sem_situacao, inicio, fim, pessoas, wrench_time, utilizacao, status, mensagem) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
        (usuario_id, fonte, arquivo, aba, cliente, contrato,
         resumo.get("importados", 0), resumo.get("ignorados", 0), resumo.get("sem_situacao", 0),
         resumo.get("inicio"), resumo.get("fim"), resumo.get("pessoas"),
         resumo.get("wrench_time"), resumo.get("utilizacao"), status, mensagem),
    )


@router.post("/importacao/historico")
async def importar_historico(request: Request,
                             arquivo: UploadFile = File(...),
                             fonte: str = Form("planilha_TD1_2026"),
                             aba: str = Form("ENTRADA DADOS"),
                             cliente: str = Form("ArcelorMittal"),
                             contrato: str = Form("CONORTE Rotina CE 2026")):
    """Executa o ETL da planilha legada para public.historico (só administrador)."""
    admin = exigir_admin(request)
    fonte = (fonte or "").strip()
    aba = (aba or "").strip() or "ENTRADA DADOS"
    cliente = (cliente or "").strip() or None
    contrato = (contrato or "").strip() or None
    if not re.match(r"^[\w\-. ]{3,80}$", fonte):
        raise HTTPException(422, "Fonte inválida: use 3 a 80 caracteres (letras, números, ponto, hífen).")
    nome = arquivo.filename or "planilha.xlsx"
    if not re.search(r"\.(xlsx|xlsm)$", nome, re.I):
        raise HTTPException(422, "Envie a planilha em formato .xlsx ou .xlsm.")
    conteudo = await arquivo.read()
    if len(conteudo) > TAMANHO_MAX:
        raise HTTPException(413, "Arquivo acima de 30 MB. Confira se é a planilha de amostragem correta.")
    if not conteudo:
        raise HTTPException(422, "O arquivo chegou vazio. Tente enviar de novo.")

    linhas, ignoradas, sem_situacao = _ler_planilha(conteudo, aba, fonte, cliente, contrato)
    if not linhas:
        raise HTTPException(422, "Nenhuma linha com data válida foi encontrada na aba "
                                 f'"{aba}". Confira a planilha (a coluna C precisa ter datas).')

    total = sum(l[-1] for l in linhas)
    por = {}
    for l in linhas:
        por[l[19]] = por.get(l[19], 0) + l[-1]   # l[19] = situacao_cod
    wrench = (por.get("01", 0) / total) if total else None
    utiliz = ((por.get("01", 0) + por.get("02", 0)) / total) if total else None
    resumo = {
        "fonte": fonte, "arquivo": nome, "aba": aba, "cliente": cliente, "contrato": contrato,
        "importados": len(linhas), "ignorados": ignoradas, "sem_situacao": sem_situacao,
        "inicio": min(l[1] for l in linhas), "fim": max(l[1] for l in linhas),
        "pessoas": round(total, 2),
        "wrench_time": round(wrench, 4) if wrench is not None else None,
        "utilizacao": round(utiliz, 4) if utiliz is not None else None,
    }

    try:
        # Uma única transação: apagar a fonte, reinserir e registrar o log. Falhou → rollback de tudo.
        with bd.pool.connection() as con:
            substituidos = con.execute("DELETE FROM public.historico WHERE fonte = %s", (fonte,)).rowcount
            with con.cursor() as cur:
                cur.executemany(
                    f"INSERT INTO public.historico ({', '.join(COLUNAS)}) "
                    f"VALUES ({', '.join(['%s'] * len(COLUNAS))})",
                    linhas,
                )
            _registrar(con, admin["id"], fonte, nome, aba, cliente, contrato, resumo, "sucesso",
                       f"{len(linhas)} observações importadas"
                       + (f"; {substituidos} da importação anterior substituídas" if substituidos else ""))
            _auditar(con, "importacao.historico", admin["id"],
                     f"{fonte}: {len(linhas)} linhas ({nome})", _ip(request))
    except HTTPException:
        raise
    except Exception as erro:
        mensagem = f"{erro.__class__.__name__}: {erro}"
        with bd.pool.connection() as con:   # transação nova, só para o log do erro
            _registrar(con, admin["id"], fonte, nome, aba, cliente, contrato, resumo, "erro", mensagem[:500])
            _auditar(con, "importacao.historico_erro", admin["id"], f"{fonte}: {mensagem[:180]}", _ip(request))
        raise HTTPException(500, "A importação falhou e NADA foi gravado (rollback). Detalhe: "
                                 + mensagem[:300]) from erro

    resumo["substituidos"] = substituidos
    resumo["mensagem"] = (f'Fonte "{fonte}": {len(linhas)} observações importadas '
                          f"({ignoradas} linha(s) sem data ignoradas; {sem_situacao} sem situação → NC). "
                          f"Período {resumo['inicio']} a {resumo['fim']}.")
    return resumo


@router.get("/importacao/historico")
def situacao_importacao(request: Request):
    """Para o card de Migração legada: fontes hoje no histórico + últimas execuções do ETL."""
    exigir_admin(request)
    with bd.pool.connection() as con:
        fontes = con.execute(
            "SELECT fonte, count(*) AS linhas, min(data_iso) AS inicio, max(data_iso) AS fim, "
            "round(sum(qtde)::numeric, 1) AS pessoas FROM public.historico GROUP BY fonte ORDER BY fonte"
        ).fetchall()
        execucoes = con.execute(
            "SELECT i.em, i.fonte, i.arquivo, i.importados, i.ignorados, i.sem_situacao, i.inicio, i.fim, "
            "i.wrench_time, i.utilizacao, i.status, i.mensagem, u.email AS usuario "
            "FROM sistema.importacoes i LEFT JOIN sistema.usuarios u ON u.id = i.usuario_id "
            "ORDER BY i.em DESC LIMIT 20"
        ).fetchall()
    return {
        "fontes": [{**f, "pessoas": float(f["pessoas"]) if f["pessoas"] is not None else None} for f in fontes],
        "execucoes": [{**e, "em": e["em"].isoformat(),
                       "wrench_time": float(e["wrench_time"]) if e["wrench_time"] is not None else None,
                       "utilizacao": float(e["utilizacao"]) if e["utilizacao"] is not None else None}
                      for e in execucoes],
    }

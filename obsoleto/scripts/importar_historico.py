# -*- coding: utf-8 -*-
"""Importa a planilha de amostragem (aba ENTRADA DADOS) como HISTÓRICO no Supabase.

Uso:   python scripts/importar_historico.py "caminho/planilha.xlsx" [--fonte planilha_TD1_2026] [--cliente ArcelorMittal] [--contrato "KW Rotina CE 2026"]
 - Precisa de:  pip install openpyxl   e de SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY (variáveis de ambiente ou arquivo .env).
 - Idempotente: reimportar a mesma --fonte substitui os registros dessa fonte.
"""
import argparse
import os
import re
import sys
import urllib.parse
from datetime import datetime, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from supa_rest import Supa  # noqa: E402




def grupo(cod):
    if cod in ('01', '02'):
        return 'PRODUTIVO'
    if cod in ('11', '12'):
        return 'NÃO PRODUTIVO'
    if cod == 'NC':
        return 'NÃO CLASSIFICADO'
    return 'SUPLEMENTAR'


def txt(v):
    return ' '.join(str(v).split()) if v is not None else None


def main():
    ap = argparse.ArgumentParser(description='Importa a planilha de amostragem como historico')
    ap.add_argument('xlsx')
    ap.add_argument('--aba', default='ENTRADA DADOS')
    ap.add_argument('--fonte', default='planilha_TD1_2026')
    ap.add_argument('--cliente', default='ArcelorMittal')
    ap.add_argument('--contrato', default='KW Rotina CE 2026')
    a = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:  # noqa
        pass
    try:
        import openpyxl
    except ImportError:
        sys.exit('Falta o pacote openpyxl. Instale com:  pip install openpyxl')

    wb = openpyxl.load_workbook(a.xlsx, read_only=True, data_only=True)
    ws = wb[a.aba]
    linhas, ignoradas, sem_situacao = [], 0, 0
    for r in ws.iter_rows(min_row=2, max_col=17, values_only=True):
        (amostrador, _ano, data, dia, mes, periodo, unidade, hora, p_total, p_parcial,
         un, status, campo, espec, empresa, situacao, qtde) = r[:17]
        if not isinstance(data, datetime):
            ignoradas += 1
            continue
        m = re.match(r'\s*(\d{2})\s*-', str(situacao or ''))
        cod = m.group(1) if m else 'NC'
        if cod == 'NC':
            sem_situacao += 1
        try:
            q = float(qtde)
        except (TypeError, ValueError):
            q = 0.0
        sem = re.search(r'(\d+)', str(periodo or ''))
        h = hora.strftime('%H:%M') if isinstance(hora, time) else txt(hora)
        linhas.append((a.fonte, data.strftime('%Y-%m-%d'), data.strftime('%d/%m/%Y'), txt(dia), txt(mes), txt(periodo),
                       int(sem.group(1)) if sem else None, txt(unidade), h, txt(p_total), txt(p_parcial), txt(un),
                       txt(status), txt(campo), txt(espec), txt(empresa), txt(amostrador), a.cliente, a.contrato,
                       cod, txt(situacao) if cod != 'NC' else 'NC – Não classificado', grupo(cod), q))

    cols = ['fonte', 'data_iso', 'data', 'dia_semana', 'mes', 'periodo', 'semana', 'unidade', 'hora', 'planta_total', 'planta_parcial', 'un', 'status',
            'campo_oficina', 'especialidade', 'empresa', 'amostrador', 'cliente', 'contrato', 'situacao_cod', 'situacao', 'grupo', 'qtde']
    registros = [dict(zip(cols, l)) for l in linhas]
    sp = Supa()
    sp.apagar('historico', 'fonte=eq.' + urllib.parse.quote(a.fonte))
    sp.inserir('historico', registros)
    tot = sum(l[-1] for l in linhas)
    por = {}
    for l in linhas:
        por[l[-4]] = por.get(l[-4], 0) + l[-1]
    wt = por.get('01', 0) / tot if tot else 0
    ut = (por.get('01', 0) + por.get('02', 0)) / tot if tot else 0
    print('Fonte "%s": %d observacoes importadas (%d linhas sem data ignoradas; %d sem situacao -> NC)'
          % (a.fonte, len(linhas), ignoradas, sem_situacao))
    print('Periodo: %s a %s | pessoas-observacoes: %d' % (min(l[1] for l in linhas), max(l[1] for l in linhas), tot))
    print('Wrench Time (01): %.1f%% | Taxa de utilizacao (01+02): %.1f%%' % (wt * 100, ut * 100))


if __name__ == '__main__':
    main()

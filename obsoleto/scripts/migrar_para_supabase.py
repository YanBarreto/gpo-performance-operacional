# -*- coding: utf-8 -*-
"""Leva o banco antigo (SQLite do servidor Python) para o Supabase, uma única vez:
cadastros e apontamentos (docs), detalhamento (fato) e histórico da planilha.
As contas de usuário NÃO migram (as senhas antigas não servem): crie-as no painel, em Cadastros › Usuários do app.

Uso:  python scripts/migrar_para_supabase.py [--db dados/performance.db] [--dry-run] [--substituir]
 --dry-run     só mostra o que seria enviado
 --substituir  apaga histórico e fato do Supabase antes (sem isso, recusa se já houver histórico)"""
import argparse
import json
import os
import sqlite3
import sys
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from supa_rest import Supa, RAIZ  # noqa: E402

HIST = ['fonte', 'data_iso', 'data', 'dia_semana', 'mes', 'periodo', 'semana', 'unidade', 'hora', 'planta_total', 'planta_parcial', 'un', 'status',
        'campo_oficina', 'especialidade', 'empresa', 'amostrador', 'cliente', 'contrato', 'situacao_cod', 'situacao', 'grupo', 'qtde']
FATO = ['apontamento_id', 'data', 'data_iso', 'mes', 'dia_semana', 'semana', 'responsavel', 'cliente', 'contrato', 'area', 'subarea', 'disciplina',
        'efetivo', 'ordem_etapa', 'etapa', 'ini_plan', 'fim_plan', 'h_plan', 'ini_real', 'fim_real', 'h_real', 'situacao', 'grupo', 'impacto', 'origem',
        'minutos', 'pessoas', 'pessoa_horas', 'na_base', 'observacao']


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--db', default=os.path.join(RAIZ, 'dados', 'performance.db'))
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--substituir', action='store_true')
    a = ap.parse_args()
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:  # noqa
        pass
    c = sqlite3.connect('file:%s?mode=ro' % os.path.abspath(a.db).replace('\\', '/'), uri=True)
    c.row_factory = sqlite3.Row
    docs = [{'store': r['store'], 'id': r['id'], 'data': json.loads(r['data']), 'usuario': r['usuario'] or None,
             'atualizado': r['atualizado'] or datetime.now().isoformat(timespec='seconds')}
            for r in c.execute('SELECT store,id,data,usuario,atualizado FROM docs WHERE deleted=0 ORDER BY rev')]
    hist = [dict(zip(HIST, r)) for r in c.execute('SELECT %s FROM historico ORDER BY id' % ','.join(HIST)).fetchall()]
    fato = [dict(zip(FATO, r)) for r in c.execute('SELECT %s FROM fato' % ','.join(FATO)).fetchall()]
    por = {}
    for d in docs:
        por[d['store']] = por.get(d['store'], 0) + 1
    print('Origem: %s' % a.db)
    print('  docs: %d  %s' % (len(docs), por))
    print('  historico: %d  | fato: %d' % (len(hist), len(fato)))
    if a.dry_run:
        print('(dry-run: nada foi enviado)')
        return
    s = Supa()
    if s.contar('historico') and not a.substituir:
        sys.exit('O Supabase já tem histórico. Rode com --substituir para refazer (isso apaga histórico e fato do Supabase antes).')

    def pr(t):
        return lambda i, n: print('    %s %d/%d' % (t, i, n), end='\r')

    print('Enviando cadastros e apontamentos…')
    s.inserir('docs', docs, conflito='store,id', progresso=pr('docs'))
    print('\nEnviando fato…')
    s.apagar('fato', 'apontamento_id=neq.__nenhum__')
    s.inserir('fato', fato, progresso=pr('fato'))
    print('\nEnviando histórico…')
    s.apagar('historico', 'fonte=neq.__nenhuma__')
    s.inserir('historico', hist, progresso=pr('historico'))
    print('\nConferência no Supabase: docs=%d historico=%d fato=%d' % (s.contar('docs'), s.contar('historico'), s.contar('fato')))


if __name__ == '__main__':
    main()

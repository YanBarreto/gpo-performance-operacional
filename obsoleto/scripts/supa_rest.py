# -*- coding: utf-8 -*-
"""Acesso de administrador ao Supabase (REST) para os scripts de dados.
Lê SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY do ambiente ou do arquivo .env na raiz do projeto (que NÃO vai para o GitHub).
A chave service_role ignora as regras de acesso: nunca a coloque em arquivos do site nem a envie a ninguém."""
import json
import os
import sys
import urllib.error
import urllib.request

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def carregar_env():
    f = os.path.join(RAIZ, '.env')
    if os.path.exists(f):
        for linha in open(f, encoding='utf-8'):
            linha = linha.strip()
            if linha and not linha.startswith('#') and '=' in linha:
                k, v = linha.split('=', 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class Supa:
    def __init__(self):
        carregar_env()
        self.url = (os.environ.get('SUPABASE_URL') or '').rstrip('/')
        self.key = os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or ''
        if not self.url or not self.key:
            sys.exit('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (variáveis de ambiente ou arquivo .env na raiz do projeto).')

    def req(self, metodo, caminho, corpo=None, extra=None):
        h = {'apikey': self.key, 'Authorization': 'Bearer ' + self.key, 'Content-Type': 'application/json'}
        h.update(extra or {})
        dados = json.dumps(corpo, ensure_ascii=False).encode('utf-8') if corpo is not None else None
        r = urllib.request.Request(self.url + caminho, data=dados, method=metodo, headers=h)
        try:
            with urllib.request.urlopen(r, timeout=120) as resp:
                txt = resp.read().decode('utf-8')
                return json.loads(txt) if txt else None
        except urllib.error.HTTPError as e:
            sys.exit('Erro %s em %s %s: %s' % (e.code, metodo, caminho, e.read().decode('utf-8', 'replace')[:400]))

    def inserir(self, tabela, linhas, lote=500, conflito=None, progresso=None):
        extra = {'Prefer': 'return=minimal' + (',resolution=merge-duplicates' if conflito else '')}
        q = '?on_conflict=' + conflito if conflito else ''
        for i in range(0, len(linhas), lote):
            self.req('POST', '/rest/v1/%s%s' % (tabela, q), linhas[i:i + lote], extra)
            if progresso:
                progresso(min(i + lote, len(linhas)), len(linhas))

    def apagar(self, tabela, filtro):
        self.req('DELETE', '/rest/v1/%s?%s' % (tabela, filtro), None, {'Prefer': 'return=minimal'})

    def contar(self, tabela):
        r = self.req('GET', '/rest/v1/%s?select=count' % tabela)
        return r[0]['count'] if r else 0

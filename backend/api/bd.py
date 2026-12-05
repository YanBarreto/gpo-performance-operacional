"""Conexão com o banco do sistema (schema sistema) e com o histórico (public.historico).

DATABASE_URL aponta para o PostgreSQL que guarda os dois schemas — no desenho vigente,
o Postgres do próprio projeto Supabase (conexão direta ou session pooler); no ambiente
Docker local, o serviço `banco`, que aplica as mesmas migrações de supabase/migrations.
"""
import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

URL_BANCO = os.environ.get("DATABASE_URL", "postgresql://gpo:gpo-local@127.0.0.1:5441/gpo")

pool = ConnectionPool(URL_BANCO, min_size=1, max_size=5, open=False, kwargs={"row_factory": dict_row})


def configuracao(con, chave: str):
    """Lê um valor de sistema.configuracoes (jsonb já convertido para Python)."""
    linha = con.execute("SELECT valor FROM sistema.configuracoes WHERE chave = %s", (chave,)).fetchone()
    return linha["valor"] if linha else None

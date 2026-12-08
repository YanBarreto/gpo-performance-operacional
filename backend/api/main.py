"""API do GPO · Performance Operacional — autenticação híbrida, usuários, conexão Supabase
(só chave secreta), dados do painel pela API, cópia local, backup, PSuite e importação da
planilha legada. Padrão replicado do painel-gestao-recursos."""
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI

import bd
import cadastros
from autenticacao import router as rotas_autenticacao
from campo import router as rotas_campo
from copias import agendador, encerrar_copias_orfas, parar_agendador
from copias import router as rotas_copias
from dados import router as rotas_dados
from entra import router as rotas_entra
from importacao import router as rotas_importacao
from ldap_login import router as rotas_ldap
from psuite import agendador_efetivo
from psuite import router as rotas_psuite
from sistema_backup import router as rotas_backup
from supabase_servico import router as rotas_supabase
from usuarios import router as rotas_usuarios


@asynccontextmanager
async def ciclo_de_vida(_app: FastAPI):
    bd.pool.open()
    bd.pool.wait()
    try:
        cadastros.importar()      # dados/cadastros.json → banco (ou cria o arquivo na primeira vez)
    except Exception:
        cadastros.log.exception("cadastros.json não foi importado na subida")
    encerrar_copias_orfas()   # uma cópia 'executando' de um processo anterior nunca vai terminar
    threading.Thread(target=agendador, name="copia-agendada", daemon=True).start()
    threading.Thread(target=agendador_efetivo, name="efetivo-agendado", daemon=True).start()
    yield
    parar_agendador.set()
    bd.pool.close()


app = FastAPI(title="GPO · Performance Operacional — API", version="0.2.0", lifespan=ciclo_de_vida)
app.include_router(rotas_autenticacao)
app.include_router(rotas_campo)
app.include_router(rotas_supabase)
app.include_router(rotas_dados)
app.include_router(rotas_copias)
app.include_router(rotas_backup)
app.include_router(rotas_psuite)
app.include_router(rotas_usuarios)
app.include_router(rotas_entra)
app.include_router(rotas_ldap)
app.include_router(rotas_importacao)


@app.get("/api/v1/saude")
def saude():
    with bd.pool.connection() as con:
        con.execute("SELECT 1")
    return {"ok": True}

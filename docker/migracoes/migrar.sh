#!/bin/sh
# Migrador do GPO: container one-shot que aplica as migrações pendentes de supabase/migrations
# no Postgres local e termina (fica "Exited (0)" no docker compose ps). Roda a cada
# `docker compose up -d`, antes da API subir (depends_on: service_completed_successfully).
#
# O que já foi aplicado fica registrado em public.migracoes (uma linha por arquivo). Cada
# migração roda numa transação única (-1): ou entra inteira e é registrada, ou nada muda.
set -eu

q() { psql -X -q -v ON_ERROR_STOP=1 -tA -c "$1"; }

echo "== migrador: aguardando o banco ($PGHOST)"
tentativas=0
until psql -X -q -c "SELECT 1" >/dev/null 2>&1; do
  tentativas=$((tentativas + 1))
  [ "$tentativas" -ge 60 ] && { echo "ERRO: o banco não respondeu."; exit 1; }
  sleep 1
done

q "CREATE TABLE IF NOT EXISTS public.migracoes (
     arquivo     text PRIMARY KEY,
     aplicado_em timestamptz NOT NULL DEFAULT now())" >/dev/null

# Linha de base: volume criado ANTES deste migrador já tem migrações aplicadas pelo initdb,
# mas sem registro. Se o registro está vazio e o banco não, cada migração antiga cujo objeto
# já existe é registrada SEM rodar. As que só têm CREATE OR REPLACE ficam de fora de propósito:
# reaplicar não tem efeito colateral e garante a versão mais nova das funções.
linha_de_base() {
  arquivo="$1"; condicao="$2"
  if [ "$(q "SELECT CASE WHEN $condicao THEN 't' ELSE 'f' END")" = "t" ]; then
    q "INSERT INTO public.migracoes (arquivo) VALUES ('$arquivo') ON CONFLICT DO NOTHING" >/dev/null
    echo "   linha de base (já aplicada): $arquivo"
  fi
}
if [ "$(q "SELECT count(*) FROM public.migracoes")" = "0" ] && \
   [ "$(q "SELECT CASE WHEN to_regclass('public.docs') IS NOT NULL THEN 't' ELSE 'f' END")" = "t" ]; then
  echo "== banco existente sem registro de migrações: montando a linha de base"
  linha_de_base 20261126000000_gpo.sql \
    "to_regclass('public.docs') IS NOT NULL"
  linha_de_base 20261203000000_operador_exclui_apontamento.sql \
    "EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='docs' AND column_name='criado_por')"
  linha_de_base 20261204000000_sistema_autenticacao.sql \
    "to_regclass('sistema.usuarios') IS NOT NULL"
  linha_de_base 20261205000000_fonte_copia_psuite.sql \
    "to_regclass('sistema.copias') IS NOT NULL"
  linha_de_base 20261206000000_efetivo_sql.sql \
    "to_regclass('sistema.configuracoes') IS NOT NULL AND EXISTS (SELECT 1 FROM sistema.configuracoes WHERE chave='fonte_efetivo')"
  linha_de_base 20261207000000_auth_operador_local.sql \
    "to_regclass('sistema.sessoes_campo') IS NOT NULL"
  linha_de_base 20261208000000_efetivo_local.sql \
    "to_regclass('sistema.efetivo') IS NOT NULL"
  linha_de_base 20261209000000_efetivo_email.sql \
    "to_regclass('sistema.efetivo') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='sistema' AND table_name='efetivo' AND column_name='email')"
fi

aplicadas=0
for caminho in /migrations/*.sql; do
  [ -e "$caminho" ] || { echo "AVISO: nenhuma migração em /migrations."; break; }
  arquivo="$(basename "$caminho")"
  if [ "$(q "SELECT CASE WHEN EXISTS (SELECT 1 FROM public.migracoes WHERE arquivo = '$arquivo') THEN 't' ELSE 'f' END")" = "t" ]; then
    continue
  fi
  echo "== aplicando: $arquivo"
  psql -X -q -v ON_ERROR_STOP=1 -1 -f "$caminho"
  q "INSERT INTO public.migracoes (arquivo) VALUES ('$arquivo')" >/dev/null
  aplicadas=$((aplicadas + 1))
done
echo "== migrações em dia ($aplicadas aplicada(s) nesta subida)."

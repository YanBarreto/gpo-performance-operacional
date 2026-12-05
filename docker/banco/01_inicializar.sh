#!/bin/sh
# Roda só na primeira subida (volume vazio). Para recriar do zero: docker compose down -v && docker compose up -d
# Aplica o shim do Supabase (00_shim_supabase.sql, montado nesta pasta) e depois TODAS as
# migrações reais de supabase/migrations (montadas em /migrations), em ordem numérica.
set -e

for arquivo in /migrations/*.sql; do
  echo "== migração: $(basename "$arquivo")"
  psql -v ON_ERROR_STOP=1 -q --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -f "$arquivo"
done

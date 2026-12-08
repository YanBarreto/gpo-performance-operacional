#!/bin/sh
# Roda só na primeira subida (volume vazio), depois do shim (00_shim_supabase.sql).
# As migrações de supabase/migrations NÃO rodam mais aqui: quem as aplica — na primeira
# subida e em toda atualização — é o serviço `migracoes` do docker-compose (one-shot),
# que registra cada arquivo em public.migracoes. Log: docker compose logs migracoes
echo "== banco inicializado; as migrações serão aplicadas pelo serviço 'migracoes'."

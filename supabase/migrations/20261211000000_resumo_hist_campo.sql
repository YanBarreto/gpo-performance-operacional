-- resumo_hist_campo: resumo compacto da planilha de amostragem (public.historico) para o app de campo.
-- Devolve uma linha por planta, especialidade e situação (algumas centenas de linhas), sem dado pessoal.
-- Qualquer usuário autenticado (operador ou administrador) pode ler; a função só agrega e não altera nada.
-- Para desfazer: drop function public.resumo_hist_campo();
create or replace function public.resumo_hist_campo() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'inicio', min(data_iso), 'fim', max(data_iso), 'total', coalesce(sum(qtde), 0),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('p', p, 'e', e, 'c', c, 'q', q)), '[]'::jsonb)
              from (select planta_total p, especialidade e, situacao_cod c, sum(qtde) q
                    from public.historico group by 1, 2, 3) x))
  from public.historico
$$;
revoke all on function public.resumo_hist_campo() from public, anon;
grant execute on function public.resumo_hist_campo() to authenticated, service_role;

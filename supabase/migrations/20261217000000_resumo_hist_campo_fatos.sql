-- resumo_hist_campo: acrescenta 'fatos' (data, planta, especialidade, situação e quantidade) para o app de campo
-- somar a planilha aos lançamentos nos mesmos filtros de período, área e disciplina. Só muda a função.
-- Para desfazer, reaplique a definição de 20261212000000_resumo_hist_campo_dias.sql.
create or replace function public.resumo_hist_campo() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'inicio', min(data_iso), 'fim', max(data_iso), 'total', coalesce(sum(qtde), 0),
    'itens', (select coalesce(jsonb_agg(jsonb_build_object('p', p, 'e', e, 'c', c, 'q', q)), '[]'::jsonb)
              from (select planta_total p, especialidade e, situacao_cod c, sum(qtde) q
                    from public.historico group by 1, 2, 3) x),
    'dias',  (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'c', c, 'q', q)), '[]'::jsonb)
              from (select data_iso d, situacao_cod c, sum(qtde) q
                    from public.historico where data_iso is not null group by 1, 2) y),
    'fatos', (select coalesce(jsonb_agg(jsonb_build_array(d, p, e, c, q)), '[]'::jsonb)
              from (select data_iso d, planta_total p, especialidade e, situacao_cod c, sum(qtde) q
                    from public.historico group by 1, 2, 3, 4) z))
  from public.historico
$$;
revoke all on function public.resumo_hist_campo() from public, anon;
grant execute on function public.resumo_hist_campo() to authenticated, service_role;

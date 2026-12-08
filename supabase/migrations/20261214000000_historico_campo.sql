-- historico_campo: consulta paginada e filtrada da planilha de amostragem (public.historico) para o app de campo.
-- O operador não lê a tabela (só o administrador, por RLS); esta função devolve só o que a tela mostra:
-- totais, soma por situação, listas de filtro e uma página de linhas (no máximo 200 por chamada).
-- Só leitura; nenhum dado é alterado. Para desfazer: drop function public.historico_campo(text,text,text,text,text,int,int);
create or replace function public.historico_campo(
  p_de text default null, p_ate text default null, p_planta text default null,
  p_especialidade text default null, p_situacao text default null,
  p_limite int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_lim int := least(greatest(coalesce(p_limite, 50), 1), 200);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  r jsonb;
begin
  if public.papel_atual() is null then raise exception 'acesso negado' using errcode = '42501'; end if;
  with f as (
    select * from public.historico h
    where (nullif(p_de, '') is null or h.data_iso >= p_de)
      and (nullif(p_ate, '') is null or h.data_iso <= p_ate)
      and (nullif(p_planta, '') is null or h.planta_total = p_planta)
      and (nullif(p_especialidade, '') is null or h.especialidade = p_especialidade)
      and (nullif(p_situacao, '') is null or h.situacao_cod = p_situacao))
  select jsonb_build_object(
    'total', (select count(*) from f),
    'qtde', (select coalesce(sum(qtde), 0) from f),
    'por_situacao', (select coalesce(jsonb_agg(jsonb_build_object('c', c, 'q', q) order by c), '[]'::jsonb)
                     from (select situacao_cod c, sum(qtde) q from f group by 1) s),
    'linhas', (select coalesce(jsonb_agg(to_jsonb(l)), '[]'::jsonb)
               from (select data_iso d, hora h, planta_total p, planta_parcial pp, especialidade e, empresa em,
                            amostrador a, situacao_cod c, qtde q
                     from f order by data_iso desc, hora desc, id desc limit v_lim offset v_off) l),
    'opcoes', jsonb_build_object(
      'plantas',        (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (select distinct planta_total x from public.historico where planta_total is not null) a),
      'especialidades', (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (select distinct especialidade x from public.historico where especialidade is not null) b),
      'situacoes',      (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (select distinct situacao_cod x from public.historico where situacao_cod is not null) c),
      'meses',          (select coalesce(jsonb_agg(x order by x), '[]'::jsonb) from (select distinct left(data_iso, 7) x from public.historico where data_iso is not null) d)))
  into r;
  return r;
end $$;
revoke all on function public.historico_campo(text,text,text,text,text,int,int) from public, anon;
grant execute on function public.historico_campo(text,text,text,text,text,int,int) to authenticated, service_role;

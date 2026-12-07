-- resumo_hist: acrescenta a série diária ('dh', chave = data ISO) ao resumo do histórico. Só muda a função; nenhum dado é alterado.
-- Para desfazer, reaplique a definição de 20261126000000_gpo.sql.
create or replace function public.resumo_hist(p_plantas text[] default null, p_de text default null, p_ate text default null,
                                              p_especialidade text default null, p_amostrador text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  w text := '1=1'; v jsonb; r jsonb; t record;
  dims text[][] := array[['situacao','situacao_cod'],['mes','substr(data_iso,1,7)'],['semana','semana'],['planta','planta_total'],
                         ['hora','hora'],['especialidade','especialidade'],['amostrador','amostrador'],['dia','dia_semana'],
                         ['dh','data_iso']];   -- dh: série diária (uma linha por data e situação) para a linha do eixo Dia da evolução
  k int;
begin
  if public.papel_atual() is distinct from 'admin' then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_plantas is not null and cardinality(p_plantas) > 0 then w := w || format(' and planta_total = any(%L::text[])', p_plantas); end if;
  if coalesce(p_de, '') <> ''            then w := w || format(' and data_iso >= %L', p_de); end if;
  if coalesce(p_ate, '') <> ''           then w := w || format(' and data_iso <= %L', p_ate); end if;
  if coalesce(p_especialidade, '') <> '' then w := w || format(' and especialidade = %L', p_especialidade); end if;
  if coalesce(p_amostrador, '') <> ''    then w := w || format(' and amostrador = %L', p_amostrador); end if;

  execute format('select count(*) n, coalesce(sum(qtde),0) s, min(data_iso) i, max(data_iso) f from public.historico where %s', w) into t;
  r := jsonb_build_object('linhas', t.n, 'pessoas', t.s, 'inicio', t.i, 'fim', t.f);
  for k in 1 .. array_length(dims, 1) loop
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''k'', k, ''cod'', cod, ''q'', q)), ''[]''::jsonb) from (' ||
                   'select %s as k, situacao_cod as cod, sum(qtde) as q from public.historico where %s group by 1, 2) x', dims[k][2], w) into v;
    r := r || jsonb_build_object(dims[k][1], v);
  end loop;
  r := r || jsonb_build_object('opcoes', jsonb_build_object(
    'plantas',        (select coalesce(jsonb_agg(d order by d), '[]') from (select distinct planta_total d from public.historico where planta_total is not null) a),
    'especialidades', (select coalesce(jsonb_agg(d order by d), '[]') from (select distinct especialidade d from public.historico where especialidade is not null) b),
    'amostradores',   (select coalesce(jsonb_agg(d order by d), '[]') from (select distinct amostrador d from public.historico where amostrador is not null) c)));
  return r;
end $$;

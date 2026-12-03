-- GPO · Gestão de Performance Operacional  |  esquema do banco (Supabase / Postgres)
-- Modelo: contas no Supabase Auth (matrícula vira o e-mail interno) + perfis + RLS.
-- O app NÃO escreve nas tabelas direto: grava por funções (sync_push) que checam o papel da conta.

-- ============================================================ perfis (contas do app)
create table if not exists public.perfis (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  matricula      text not null unique check (matricula ~ '^[A-Za-z0-9._-]{3,30}$'),
  nome           text not null,
  responsavel_id text,                                   -- id do cadastro "Responsáveis" (docs)
  papel          text not null default 'operador' check (papel in ('admin','operador')),
  ativo          boolean not null default true,
  criado         timestamptz not null default now()
);

-- papel da conta logada (null = sem acesso: conta inexistente ou desativada)
create or replace function public.papel_atual() returns text
language sql stable security definer set search_path = public as $$
  select papel from public.perfis where user_id = auth.uid() and ativo
$$;

-- ============================================================ docs (cadastros e apontamentos, formato de sincronização)
create sequence if not exists public.docs_rev_seq;
create table if not exists public.docs (
  store      text   not null check (store in ('clientes','contratos','areas','subareas','disciplinas','responsaveis',
                                               'impactos','rotinas','apontamentos','categorias','config')),
  id         text   not null check (length(id) between 1 and 120),
  data       jsonb,
  rev        bigint not null default nextval('public.docs_rev_seq'),
  deleted    boolean not null default false,
  atualizado timestamptz not null default now(),
  usuario    text,
  primary key (store, id)
);
create index if not exists docs_rev_idx on public.docs (rev);

-- ============================================================ fato (uma linha por apontamento x etapa x situação x impacto)
create table if not exists public.fato (
  apontamento_id text not null,
  data text, data_iso text, mes text, dia_semana text, semana text,
  responsavel text, cliente text, contrato text, area text, subarea text, disciplina text,
  efetivo numeric, ordem_etapa numeric, etapa text,
  ini_plan text, fim_plan text, h_plan numeric, ini_real text, fim_real text, h_real numeric,
  situacao text, grupo text, impacto text, origem text,
  minutos numeric, pessoas numeric, pessoa_horas numeric, na_base text, observacao text
);
create index if not exists fato_ap_idx on public.fato (apontamento_id);

-- ============================================================ historico (planilha de amostragem 2026)
create table if not exists public.historico (
  id bigint generated always as identity primary key,
  fonte text not null,
  data_iso text, data text, dia_semana text, mes text, periodo text, semana int,
  unidade text, hora text, planta_total text, planta_parcial text, un text, status text,
  campo_oficina text, especialidade text, empresa text, amostrador text,
  cliente text, contrato text, situacao_cod text, situacao text, grupo text, qtde numeric
);
create index if not exists historico_data_idx  on public.historico (data_iso);
create index if not exists historico_fonte_idx on public.historico (fonte);

create table if not exists public.auditoria (
  id bigint generated always as identity primary key,
  quando timestamptz not null default now(),
  usuario text, acao text, store text, doc_id text
);

-- ============================================================ permissões (RLS)
alter table public.perfis     enable row level security;
alter table public.docs       enable row level security;
alter table public.fato       enable row level security;
alter table public.historico enable row level security;
alter table public.auditoria enable row level security;

create policy perfis_ler on public.perfis for select to authenticated
  using (user_id = auth.uid() or public.papel_atual() = 'admin');
create policy docs_ler on public.docs for select to authenticated
  using (public.papel_atual() is not null);
create policy fato_admin on public.fato for select to authenticated using (public.papel_atual() = 'admin');
create policy historico_admin on public.historico for select to authenticated using (public.papel_atual() = 'admin');
create policy auditoria_admin on public.auditoria for select to authenticated using (public.papel_atual() = 'admin');

revoke all on public.perfis, public.docs, public.fato, public.historico, public.auditoria from anon, authenticated;
grant select on public.perfis, public.docs, public.fato, public.historico, public.auditoria to authenticated;

-- ============================================================ funções de sincronização
create or replace function public.fato_gravar(p_id text, p_linhas jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.fato where apontamento_id = p_id;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0
     or jsonb_array_length(p_linhas) > 3000 then
    return;
  end if;
  insert into public.fato
  select x.* from jsonb_populate_recordset(
    null::public.fato,
    (select jsonb_agg(l || jsonb_build_object('apontamento_id', p_id)) from jsonb_array_elements(p_linhas) l)) x;
end $$;

-- envia alterações (mesmo formato do servidor antigo): [{op:'put'|'del', store, id, doc, linhas}]
create or replace function public.sync_push(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_pap text := public.papel_atual();
  v_nome text; op jsonb; st text; i text; tp text; doc jsonb; n int := 0;
begin
  if v_pap is null then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 500 then
    raise exception 'lista de operacoes invalida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(7770001);          -- serializa: as revisões saem na ordem em que são confirmadas
  select nome into v_nome from public.perfis where user_id = auth.uid();
  for op in select * from jsonb_array_elements(p_ops) loop
    st := op->>'store'; i := op->>'id'; tp := op->>'op';
    if st is null or i is null or length(i) not between 1 and 120 then
      raise exception 'operacao invalida' using errcode = '22023';
    end if;
    if v_pap <> 'admin' and st <> 'apontamentos' then
      raise exception 'sem permissao para alterar %', st using errcode = '42501';
    end if;
    if tp = 'put' then
      doc := op->'doc';
      if doc is null or jsonb_typeof(doc) <> 'object' or doc->>'id' is distinct from i then
        raise exception 'documento invalido' using errcode = '22023';
      end if;
      insert into public.docs(store, id, data, rev, deleted, atualizado, usuario)
      values (st, i, doc, nextval('public.docs_rev_seq'), false, now(), v_nome)
      on conflict (store, id) do update
        set data = excluded.data, rev = excluded.rev, deleted = false, atualizado = excluded.atualizado, usuario = excluded.usuario;
      if st = 'apontamentos' then perform public.fato_gravar(i, op->'linhas'); end if;
    elsif tp = 'del' then
      if v_pap <> 'admin' then raise exception 'sem permissao para excluir' using errcode = '42501'; end if;
      insert into public.docs(store, id, data, rev, deleted, atualizado, usuario)
      values (st, i, null, nextval('public.docs_rev_seq'), true, now(), v_nome)
      on conflict (store, id) do update
        set data = null, rev = excluded.rev, deleted = true, atualizado = excluded.atualizado, usuario = excluded.usuario;
      if st = 'apontamentos' then delete from public.fato where apontamento_id = i; end if;
    else
      raise exception 'operacao desconhecida' using errcode = '22023';
    end if;
    if st = 'apontamentos' then
      insert into public.auditoria(usuario, acao, store, doc_id) values (v_nome, tp, st, i);
    end if;
    n := n + 1;
  end loop;
  return jsonb_build_object('rev', (select coalesce(max(rev), 0) from public.docs), 'aplicados', n);
end $$;

-- baixa o que mudou desde a revisão informada; p_corte ('AAAA-MM-DD') limita apontamentos antigos
create or replace function public.sync_pull(p_since bigint default 0, p_corte text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ch jsonb;
begin
  if public.papel_atual() is null then raise exception 'acesso negado' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('store', store, 'id', id, 'deleted', deleted, 'rev', rev, 'doc', data) order by rev), '[]'::jsonb)
    into ch
    from public.docs
   where rev > coalesce(p_since, 0)
     and not (store = 'apontamentos' and p_corte is not null and data is not null and (data->>'data') < p_corte);
  return jsonb_build_object('rev', (select coalesce(max(rev), 0) from public.docs), 'changes', ch);
end $$;

create or replace function public.meu_perfil() returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) - 'user_id' from public.perfis p where p.user_id = auth.uid() and p.ativo
$$;

-- ============================================================ histórico (painel)
create or replace function public.resumo_hist(p_plantas text[] default null, p_de text default null, p_ate text default null,
                                              p_especialidade text default null, p_amostrador text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  w text := '1=1'; v jsonb; r jsonb; t record;
  dims text[][] := array[['situacao','situacao_cod'],['mes','substr(data_iso,1,7)'],['semana','semana'],['planta','planta_total'],
                         ['hora','hora'],['especialidade','especialidade'],['amostrador','amostrador'],['dia','dia_semana']];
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

-- backup lógico dos cadastros e apontamentos (somente admin)
create or replace function public.backup_json() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := '{}'; s text;
begin
  if public.papel_atual() is distinct from 'admin' then raise exception 'acesso negado' using errcode = '42501'; end if;
  foreach s in array array['clientes','contratos','areas','subareas','disciplinas','responsaveis','impactos','rotinas','apontamentos','categorias','config'] loop
    r := r || jsonb_build_object(s, (select coalesce(jsonb_agg(data), '[]') from public.docs where store = s and not deleted));
  end loop;
  return jsonb_build_object('app', 'APP_Performance', 'versao', 1, 'exportado', now(), 'dados', r);
end $$;

-- ============================================================ quem pode chamar o quê
revoke all on function public.papel_atual(), public.fato_gravar(text, jsonb), public.sync_push(jsonb), public.sync_pull(bigint, text),
              public.meu_perfil(), public.resumo_hist(text[], text, text, text, text), public.backup_json() from public, anon;
grant execute on function public.papel_atual(), public.sync_push(jsonb), public.sync_pull(bigint, text), public.meu_perfil(),
              public.resumo_hist(text[], text, text, text, text), public.backup_json() to authenticated;

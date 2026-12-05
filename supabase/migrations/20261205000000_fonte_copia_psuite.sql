-- GPO · Performance Operacional — Supabase só com a chave secreta, cópia local e PSuite (05/12/2026).
--
-- 1) papel_atual(): a API corporativa passa a falar com o banco SEM conta de serviço —
--    pela chave secreta (service_role) no PostgREST ou por conexão direta (psycopg).
--    Nos dois casos ela age como admin; o GUC gpo.servico só é definido pela própria API.
-- 2) sync_push(): quando a gravação chega pela API (service_role), o nome de quem está no
--    painel vem no cabeçalho X-Usuario-GPO (ou no GUC gpo.usuario, na conexão direta).
-- 3) sistema.copias/copia_etapas/copia_eventos: cópia Supabase → PostgreSQL local com
--    progresso e log (mesmo desenho do painel-gestao-recursos).
-- 4) sistema.configuracoes: fonte_dados_ativa (supabase | postgres) e copia_agendada.
-- 5) sistema.conexoes: tipo 'psuite' (API do efetivo) e fim da conta de serviço do Supabase.

-- ---------------------------------------------------------------- 1 · papel da API
create or replace function public.papel_atual() returns text
language sql stable security definer set search_path = public as $$
  select case
    when coalesce(
           nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
           nullif(current_setting('request.jwt.claim.role', true), '')
         ) = 'service_role' then 'admin'
    when coalesce(current_setting('gpo.servico', true), '') = 'api' then 'admin'
    else (select papel from public.perfis where user_id = auth.uid() and ativo)
  end
$$;

-- ---------------------------------------------------------------- 2 · sync_push com carimbo da API
create or replace function public.sync_push(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_pap text := public.papel_atual();
  v_nome text; v_resp text; op jsonb; st text; i text; tp text; doc jsonb; n int := 0;
begin
  if v_pap is null then raise exception 'acesso negado' using errcode = '42501'; end if;
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) > 500 then
    raise exception 'lista de operacoes invalida' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(7770001);          -- serializa: as revisões saem na ordem em que são confirmadas
  select nome, responsavel_id into v_nome, v_resp from public.perfis where user_id = auth.uid();
  if v_nome is null then
    -- gravação vinda da API corporativa: o usuário do painel chega no cabeçalho (PostgREST)
    -- ou no GUC gpo.usuario (conexão direta)
    begin
      v_nome := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-usuario-gpo';
    exception when others then v_nome := null;
    end;
    if v_nome is null then v_nome := nullif(current_setting('gpo.usuario', true), ''); end if;
  end if;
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
      insert into public.docs(store, id, data, rev, deleted, atualizado, usuario, criado_por)
      values (st, i, doc, nextval('public.docs_rev_seq'), false, now(), v_nome, auth.uid())
      on conflict (store, id) do update
        set data = excluded.data, rev = excluded.rev, deleted = false, atualizado = excluded.atualizado, usuario = excluded.usuario;
      if st = 'apontamentos' then perform public.fato_gravar(i, op->'linhas'); end if;
    elsif tp = 'del' then
      -- operador (só chega aqui com apontamentos): exclui o que ele criou ou o que está no nome do seu responsável
      if v_pap <> 'admin' and exists (
           select 1 from public.docs d where d.store = st and d.id = i and not d.deleted
             and not coalesce(d.criado_por = auth.uid() or d.data->>'responsavelId' = v_resp, false)) then
        raise exception 'sem permissao para excluir' using errcode = '42501';
      end if;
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

-- ---------------------------------------------------------------- 3 · cópia Supabase → PostgreSQL local
-- O motor (backend/api/copias.py) grava etapas e eventos por uma conexão separada (autocommit):
-- o log fica salvo e visível mesmo quando a transação que substitui os dados é desfeita.
CREATE TABLE sistema.copias (
  id                     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conexao_id             bigint REFERENCES sistema.conexoes ON DELETE SET NULL,
  status                 text NOT NULL DEFAULT 'pendente'
                         CHECK (status IN ('pendente', 'executando', 'sucesso', 'sucesso_com_avisos', 'erro', 'cancelada')),
  havia_dados_locais     boolean NOT NULL DEFAULT false,   -- o destino já tinha dados e o usuário confirmou a substituição
  confirmacao_texto      text,                             -- o que o usuário digitou na confirmação (ex.: SUBSTITUIR)
  solicitado_por         bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  solicitado_em          timestamptz NOT NULL DEFAULT now(),
  iniciado_em            timestamptz,
  concluido_em           timestamptz,
  cancelamento_pedido_em timestamptz,
  resumo                 jsonb NOT NULL DEFAULT '{}',      -- contagens origem × destino e avisos
  erro                   text,
  CHECK (NOT havia_dados_locais OR confirmacao_texto IS NOT NULL)
);
CREATE UNIQUE INDEX copias_uma_em_andamento ON sistema.copias ((true)) WHERE status IN ('pendente', 'executando');
CREATE INDEX ON sistema.copias (solicitado_em DESC);

CREATE TABLE sistema.copia_etapas (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  copia_id     bigint NOT NULL REFERENCES sistema.copias ON DELETE CASCADE,
  pai_id       bigint REFERENCES sistema.copia_etapas ON DELETE CASCADE,
  chave        text NOT NULL,      -- ex.: extracao.docs
  titulo       text NOT NULL,
  ordem        smallint NOT NULL,
  peso         numeric NOT NULL DEFAULT 1 CHECK (peso > 0),   -- participação no progresso do pai
  status       text NOT NULL DEFAULT 'pendente'
               CHECK (status IN ('pendente', 'executando', 'sucesso', 'aviso', 'erro', 'cancelada', 'ignorada')),
  unidade      text NOT NULL DEFAULT 'itens',
  total        bigint CHECK (total >= 0),
  concluidos   bigint NOT NULL DEFAULT 0 CHECK (concluidos >= 0),
  avisos       integer NOT NULL DEFAULT 0,
  erros        integer NOT NULL DEFAULT 0,
  mensagem     text,
  iniciado_em  timestamptz,
  concluido_em timestamptz,
  UNIQUE (copia_id, chave)
);
CREATE INDEX ON sistema.copia_etapas (copia_id, pai_id, ordem);

CREATE TABLE sistema.copia_eventos (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  copia_id  bigint NOT NULL REFERENCES sistema.copias ON DELETE CASCADE,
  etapa_id  bigint REFERENCES sistema.copia_etapas ON DELETE CASCADE,
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  nivel     text NOT NULL CHECK (nivel IN ('debug', 'info', 'sucesso', 'aviso', 'erro')),
  mensagem  text NOT NULL,
  detalhes  jsonb
);
CREATE INDEX ON sistema.copia_eventos (copia_id, id);

-- Progresso de cada nó da árvore: folha = concluídos ÷ total (ou 100% se terminou); nó interno = média dos filhos
-- ponderada por `peso`. `fatia` é a parte do progresso geral que o nó representa.
CREATE OR REPLACE FUNCTION sistema.copia_progresso(p_copia bigint)
RETURNS TABLE (etapa_id bigint, pai_id bigint, profundidade integer, fatia numeric, pct numeric)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE base AS (
    SELECT e.*, sum(e.peso) OVER (PARTITION BY e.pai_id) AS peso_irmaos
    FROM sistema.copia_etapas e
    WHERE e.copia_id = p_copia
  ), arvore AS (
    SELECT b.id, b.pai_id, ARRAY[b.id] AS caminho, b.peso / b.peso_irmaos AS fatia
    FROM base b WHERE b.pai_id IS NULL
    UNION ALL
    SELECT b.id, b.pai_id, a.caminho || b.id, a.fatia * b.peso / b.peso_irmaos
    FROM base b JOIN arvore a ON b.pai_id = a.id
  ), folhas AS (
    SELECT a.caminho, a.fatia,
           CASE WHEN b.status IN ('sucesso', 'aviso', 'ignorada') THEN 1
                WHEN b.total > 0 THEN least(1, b.concluidos::numeric / b.total)
                ELSE 0 END AS feito
    FROM arvore a JOIN base b ON b.id = a.id
    WHERE NOT EXISTS (SELECT 1 FROM base f WHERE f.pai_id = a.id)
  )
  SELECT a.id, a.pai_id, cardinality(a.caminho) - 1, round(a.fatia, 6),
         round(100 * sum(l.fatia * l.feito) / a.fatia, 2)
  FROM arvore a JOIN folhas l ON a.id = ANY (l.caminho)
  GROUP BY a.id, a.pai_id, a.caminho, a.fatia
$$;

CREATE OR REPLACE FUNCTION sistema.copia_progresso_geral(p_copia bigint) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT coalesce(round(sum(fatia * pct), 2), 0) FROM sistema.copia_progresso(p_copia) WHERE pai_id IS NULL
$$;

-- ---------------------------------------------------------------- 4 · fonte dos dados do painel e agenda
INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES
  ('fonte_dados_ativa', '"supabase"',
   'De onde o painel lê os dados: "supabase" (ao vivo, pela API com a chave secreta) ou "postgres" (cópia local)'),
  ('copia_agendada', '{"ativa": false, "horarios": []}',
   'Cópia automática do Supabase: {"ativa": bool, "horarios": ["HH:MM"]} (América/São Paulo, até 2 por dia)')
ON CONFLICT (chave) DO NOTHING;

-- ---------------------------------------------------------------- 5 · conexões: PSuite e fim da conta de serviço
ALTER TABLE sistema.conexoes DROP CONSTRAINT IF EXISTS conexoes_tipo_check;
ALTER TABLE sistema.conexoes ADD CONSTRAINT conexoes_tipo_check CHECK (tipo IN ('supabase', 'postgres', 'psuite'));

-- O Supabase passa a ser acessado só pela chave secreta (service_role), cadastrada em
-- Configurações → Conexão Supabase e cifrada em parametros.service_role_cifrada.
UPDATE sistema.conexoes SET parametros = parametros - 'conta_servico' WHERE tipo = 'supabase';

-- API do PSuite (efetivo → matrículas do app). O token de login é cadastrado em
-- Configurações → Matrículas (PSuite) e fica cifrado em parametros.token_cifrado.
INSERT INTO sistema.conexoes (tipo, nome, parametros) VALUES
  ('psuite', 'PSuite (efetivo)',
   '{"url": "https://api.psuite.app.br",
     "filtro": {"OS": "TODOS", "TIPO": "TODOS", "FUNCAO": "", "MATRICULA": "", "NOME": "",
                "SITUAC": ["Normal"], "FERIAS": "TODOS"},
     "tamanho_pagina": 200}')
ON CONFLICT (nome) DO NOTHING;

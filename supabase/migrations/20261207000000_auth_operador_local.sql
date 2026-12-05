-- GPO · Performance Operacional — Postgres como ÚNICA fonte; operador autentica local (07/12/2026).
--
-- A pedido: nada mais conectado ao Supabase ao vivo. O painel e o app de campo passam a ler e
-- gravar no PostgreSQL local, e as contas dos operadores deixam o Supabase Auth e passam a viver
-- aqui (public.perfis ganha a senha). A conexão Supabase e o motor de cópia continuam no código,
-- apenas desligados (sistema.configuracoes → supabase_desligado): a cópia ainda pode PUXAR do
-- Supabase sob demanda do administrador, mas o dia a dia não toca mais o Supabase.
--
-- O truque de identidade: auth.uid() lê o GUC request.jwt.claim.sub (shim local em docker/banco).
-- A API, ao agir como um operador, define esse GUC com o user_id dele e as funções já existentes
-- (papel_atual, sync_push, sync_pull, meu_perfil) passam a enxergar o operador — sem alterá-las.

-- ---------------------------------------------------------------- 1 · senha do operador em perfis
ALTER TABLE public.perfis ADD COLUMN IF NOT EXISTS senha_hash text;
ALTER TABLE public.perfis ADD COLUMN IF NOT EXISTS trocar_senha boolean NOT NULL DEFAULT true;
ALTER TABLE public.perfis ADD COLUMN IF NOT EXISTS senha_atualizada_em timestamptz;

-- meu_perfil() nunca pode devolver o hash da senha ao navegador (nem o user_id).
CREATE OR REPLACE FUNCTION public.meu_perfil() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT to_jsonb(p) - 'user_id' - 'senha_hash'
  FROM public.perfis p WHERE p.user_id = auth.uid() AND p.ativo
$$;

-- ---------------------------------------------------------------- 2 · sessões do app de campo
-- Sessão própria do operador (cookie HttpOnly), separada das sessões do painel (sistema.sessoes,
-- que são de sistema.usuarios). Aqui o dono é um perfil (conta do app).
CREATE TABLE IF NOT EXISTS sistema.sessoes_campo (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  perfil_id    uuid NOT NULL REFERENCES public.perfis(user_id) ON DELETE CASCADE,
  token_hash   bytea NOT NULL UNIQUE,
  criada_em    timestamptz NOT NULL DEFAULT now(),
  expira_em    timestamptz NOT NULL,
  revogada_em  timestamptz,
  ip           text,
  user_agent   text
);
CREATE INDEX IF NOT EXISTS sessoes_campo_perfil_idx ON sistema.sessoes_campo (perfil_id);

-- ---------------------------------------------------------------- 3 · Supabase desligado, Postgres fixo
INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES
  ('supabase_desligado', 'true',
   'Quando true, o dia a dia (leitura, gravação e contas do app) usa só o PostgreSQL local; o Supabase fica no código apenas como origem de cópia sob demanda.')
ON CONFLICT (chave) DO UPDATE SET valor = 'true';

UPDATE sistema.configuracoes SET valor = '"postgres"' WHERE chave = 'fonte_dados_ativa';

-- GPO · Performance Operacional — autenticação híbrida e governança (04/12/2026).
-- Schema `sistema`: usuários do painel, provedores de login (senha local, código por e-mail,
-- Microsoft Entra ID, LDAP/AD), sessões próprias (cookie HttpOnly), auditoria e o log das
-- importações da planilha legada. Padrão replicado do projeto painel-gestao-recursos.
--
-- O schema NÃO é exposto pelo PostgREST (só `public` é exposto); quem lê e escreve aqui é a
-- API FastAPI (backend/api), por conexão direta ao Postgres. Segredos (senha SMTP, client
-- secret do Entra, bind password do LDAP, senha da conta de serviço) chegam já cifrados pela
-- API (Fernet com a chave GPO_SEGREDO do ambiente); o banco nunca recebe segredo em claro.
-- A senha do admin local nunca fica em claro: só o hash PBKDF2-SHA256.

CREATE SCHEMA IF NOT EXISTS sistema;

CREATE OR REPLACE FUNCTION sistema.tocar_atualizado_em() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.atualizado_em := now();
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- usuários e perfis
CREATE TABLE sistema.usuarios (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email           text NOT NULL,            -- sempre minúsculo (a API normaliza); 'admin' é a conta local
  nome            text,
  perfil          text NOT NULL DEFAULT 'visualizador'
                  CHECK (perfil IN ('administrador', 'operador', 'visualizador')),
  ativo           boolean NOT NULL DEFAULT true,
  senha_hash      text,                     -- só a conta local: pbkdf2_sha256$iterações$salt$hash (base64)
  ultimo_login_em timestamptz,
  ultimo_provedor text,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX usuarios_email_unico ON sistema.usuarios (lower(email));
CREATE TRIGGER usuarios_atualizado BEFORE UPDATE ON sistema.usuarios
  FOR EACH ROW EXECUTE FUNCTION sistema.tocar_atualizado_em();

-- ---------------------------------------------------------------- configurações editáveis
CREATE TABLE sistema.configuracoes (
  chave          text PRIMARY KEY,
  valor          jsonb NOT NULL,
  descricao      text NOT NULL,
  atualizado_por bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER configuracoes_atualizado BEFORE UPDATE ON sistema.configuracoes
  FOR EACH ROW EXECUTE FUNCTION sistema.tocar_atualizado_em();

INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES
  ('dominios_permitidos', '["kwbrasil.com.br"]', 'Domínios de e-mail aceitos em qualquer provedor de login'),
  ('admins_iniciais',     '["yan.planejati@kwbrasil.com.br"]', 'E-mails que recebem perfil administrador no primeiro login (bootstrap)'),
  ('sessao_horas',        '12', 'Duração da sessão do painel, em horas');

-- ---------------------------------------------------------------- provedores de login
CREATE TABLE sistema.provedores_autenticacao (
  tipo              text PRIMARY KEY CHECK (tipo IN ('email_codigo', 'entra_id', 'ldap', 'senha')),
  rotulo            text NOT NULL,
  habilitado        boolean NOT NULL DEFAULT false,
  ordem             smallint NOT NULL,
  parametros        jsonb NOT NULL DEFAULT '{}',
  segredos_cifrados bytea,
  ultimo_teste_em   timestamptz,
  ultimo_teste_ok   boolean,
  ultimo_teste_msg  text,
  atualizado_por    bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER provedores_atualizado BEFORE UPDATE ON sistema.provedores_autenticacao
  FOR EACH ROW EXECUTE FUNCTION sistema.tocar_atualizado_em();

INSERT INTO sistema.provedores_autenticacao (tipo, rotulo, habilitado, ordem, parametros) VALUES
  ('email_codigo', 'Código por e-mail', true, 1,
   '{"envio": "smtp", "digitos": 6, "validade_min": 10, "max_tentativas": 5, "intervalo_reenvio_s": 60,
     "smtp": {"host": "", "porta": 587, "starttls": true, "usuario": "", "remetente": ""}}'),
  ('entra_id', 'Microsoft (Entra ID)', false, 2,
   '{"tenant_id": "fb3a27e6-c7fe-4f16-96c7-47a2afa7d41a", "client_id": "", "redirect_uri": "",
     "escopos": ["openid", "profile", "email"]}'),
  ('ldap', 'Rede corporativa (LDAP / Active Directory)', false, 3,
   '{"url": "", "start_tls": true, "validar_certificado": true, "base_dn": "", "bind_dn": "",
     "filtro_usuario": "(&(objectClass=user)(sAMAccountName={usuario}))", "atributo_email": "mail",
     "atributo_nome": "displayName", "timeout_s": 10}'),
  ('senha', 'Senha do administrador', true, 4, '{"max_falhas_5min": 5}');

-- Administrador local padrão (usuário: admin). Troque a senha em produção gerando um novo hash
-- (backend/api: python gerar_hash_senha.py) e: UPDATE sistema.usuarios SET senha_hash = '<hash>' WHERE email = 'admin';
INSERT INTO sistema.usuarios (email, nome, perfil, senha_hash) VALUES
  ('admin', 'Administrador', 'administrador',
   'pbkdf2_sha256$600000$UB2R7Lh5glxYPX9voLDi5Q==$qvjqWHT0OZ2RMX0IySwtAN281PfuzqhIOcyl1+GnfFA=');

-- ---------------------------------------------------------------- conexão com o projeto Supabase
-- A API entra no Supabase com a conta de serviço (matrícula precadastrada no GPO) e entrega o
-- access token ao painel; a senha fica cifrada aqui e nunca vai ao navegador.
CREATE TABLE sistema.conexoes (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo              text NOT NULL CHECK (tipo IN ('supabase', 'postgres')),
  nome              text NOT NULL UNIQUE,
  parametros        jsonb NOT NULL DEFAULT '{}',   -- não secretos: url, anon_key (pública)
  segredos_cifrados bytea,
  ativa             boolean NOT NULL DEFAULT true,
  ultimo_teste_em   timestamptz,
  ultimo_teste_ok   boolean,
  ultimo_teste_msg  text,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  atualizado_por    bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  atualizado_em     timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER conexoes_atualizado BEFORE UPDATE ON sistema.conexoes
  FOR EACH ROW EXECUTE FUNCTION sistema.tocar_atualizado_em();

INSERT INTO sistema.conexoes (tipo, nome, parametros) VALUES
  ('supabase', 'Supabase GPO (produção)',
   '{"url": "https://wjmbdrtjjbagthmutopm.supabase.co",
     "anon_key": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndqbWJkcnRqamJhZ3RobXV0b3BtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5OTM3MDIsImV4cCI6MjExMTU2OTcwMn0.VbIII4Jn4luo3eFTSzwOE6IRv_VRBWCGALRWnYdGSVk",
     "email_dominio": "gpo.kwbrasil.com.br"}');

-- ---------------------------------------------------------------- identidades, sessões e códigos
CREATE TABLE sistema.identidades (
  usuario_id    bigint NOT NULL REFERENCES sistema.usuarios ON DELETE CASCADE,
  provedor      text NOT NULL REFERENCES sistema.provedores_autenticacao (tipo),
  sujeito       text NOT NULL,   -- e-mail (código/senha/ldap), e-mail da conta Microsoft
  vinculado_em  timestamptz NOT NULL DEFAULT now(),
  ultimo_uso_em timestamptz,
  PRIMARY KEY (provedor, sujeito)
);
CREATE INDEX ON sistema.identidades (usuario_id);

CREATE TABLE sistema.sessoes (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id bigint NOT NULL REFERENCES sistema.usuarios ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,   -- sha256 do token do cookie HttpOnly; o token não é guardado
  provedor   text NOT NULL,
  criada_em  timestamptz NOT NULL DEFAULT now(),
  expira_em  timestamptz NOT NULL,
  revogada_em timestamptz,
  ip         inet,
  user_agent text
);
CREATE INDEX ON sistema.sessoes (usuario_id) WHERE revogada_em IS NULL;

CREATE TABLE sistema.codigos_email (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email       text NOT NULL,
  enviado_via text NOT NULL CHECK (enviado_via IN ('smtp')),
  codigo_hash bytea NOT NULL,   -- HMAC-SHA256(GPO_SEGREDO, email:codigo); o código em si não é guardado
  criado_em   timestamptz NOT NULL DEFAULT now(),
  expira_em   timestamptz NOT NULL,
  tentativas  smallint NOT NULL DEFAULT 0,
  usado_em    timestamptz,
  ip          inet
);
CREATE INDEX ON sistema.codigos_email (email, criado_em DESC);

-- ---------------------------------------------------------------- auditoria do sistema
CREATE TABLE sistema.auditoria (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  em         timestamptz NOT NULL DEFAULT now(),
  usuario_id bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  acao       text NOT NULL,   -- login, logout, login.senha_errada, provedor.habilitado, importacao.historico ...
  alvo       text,
  detalhes   jsonb,
  ip         inet
);
CREATE INDEX ON sistema.auditoria (em DESC);
CREATE INDEX ON sistema.auditoria (usuario_id, em DESC);

-- ---------------------------------------------------------------- importações da planilha legada
-- Log de cada execução do ETL Excel → public.historico (Configurações → Migração legada).
-- A importação roda numa única transação e é idempotente por fonte (apaga e regrava a fonte).
CREATE TABLE sistema.importacoes (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  em           timestamptz NOT NULL DEFAULT now(),
  usuario_id   bigint REFERENCES sistema.usuarios ON DELETE SET NULL,
  fonte        text NOT NULL,
  arquivo      text NOT NULL,
  aba          text NOT NULL,
  cliente      text,
  contrato     text,
  importados   integer NOT NULL DEFAULT 0,
  ignorados    integer NOT NULL DEFAULT 0,
  sem_situacao integer NOT NULL DEFAULT 0,
  inicio       text,            -- primeira data (AAAA-MM-DD) da fonte importada
  fim          text,
  pessoas      numeric,         -- soma de qtde (pessoas-observações)
  wrench_time  numeric,         -- situação 01 ÷ base, no momento da importação
  utilizacao   numeric,         -- situações 01+02 ÷ base
  status       text NOT NULL CHECK (status IN ('sucesso', 'erro')),
  mensagem     text
);
CREATE INDEX ON sistema.importacoes (em DESC);

-- O schema sistema pertence só ao backend: nenhum acesso aos papéis do PostgREST.
REVOKE ALL ON SCHEMA sistema FROM anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA sistema FROM anon, authenticated;

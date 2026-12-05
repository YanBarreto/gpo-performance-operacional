-- GPO · Performance Operacional — efetivo persistido no PostgreSQL local (08/12/2026).
--
-- A busca do efetivo (Configurações → Matrículas) deixou de ir à fonte ao vivo a cada
-- consulta: o efetivo é gravado em sistema.efetivo (substituição completa a cada
-- atualização, manual ou agendada) e a busca/liberação de acesso lê desta tabela.
-- A última atualização fica em sistema.configuracoes → efetivo_atualizacao e a
-- agenda em efetivo_agendado (mesmo desenho da copia_agendada).

CREATE TABLE IF NOT EXISTS sistema.efetivo (
  matricula      text PRIMARY KEY,
  nome           text NOT NULL,
  funcao         text NOT NULL DEFAULT '',
  cc             text NOT NULL DEFAULT '',
  situacao       text NOT NULL DEFAULT '',
  fonte          text NOT NULL CHECK (fonte IN ('psuite', 'sql')),
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE sistema.efetivo IS
  'Retrato do efetivo (PSuite ou consulta SQL) gravado localmente: a busca de matrículas e a liberação de acesso ao /campo/ leem daqui.';

INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES
  ('efetivo_agendado', '{"ativa": false, "horarios": []}',
   'Atualização automática do efetivo local: {ativa, horarios (até 2, "HH:MM", horário de São Paulo)}'),
  ('efetivo_atualizacao', 'null',
   'Última atualização do efetivo local: {em, fonte, total, por}')
ON CONFLICT (chave) DO NOTHING;

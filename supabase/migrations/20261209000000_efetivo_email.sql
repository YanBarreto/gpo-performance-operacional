-- GPO · Performance Operacional — e-mail no efetivo via Active Directory (09/12/2026).
--
-- A atualização do efetivo (manual ou agendada) passa a cruzar cada matrícula com o
-- campo Notes (atributo LDAP `info`) das contas do AD: quando o conteúdo do Notes é
-- igual à matrícula, o e-mail (`mail`) da conta é gravado junto à pessoa. É esse
-- e-mail que liga a conta Microsoft (Entra ID) à matrícula no login do app de campo.

ALTER TABLE sistema.efetivo ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '';

COMMENT ON COLUMN sistema.efetivo.email IS
  'E-mail corporativo vindo do AD: conta cujo campo Notes (atributo info) é igual à matrícula. Vazio quando não há correspondência.';

-- A busca do login pela Microsoft (destino campo) procura a matrícula pelo e-mail.
CREATE INDEX IF NOT EXISTS efetivo_email_idx ON sistema.efetivo (lower(email)) WHERE email <> '';

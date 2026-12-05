-- GPO · Performance Operacional — efetivo também por consulta SQL (06/12/2026).
--
-- Além da API do PSuite, o efetivo pode vir de uma CONSULTA SQL num banco de dados do
-- cliente (PostgreSQL, SQL Server, MySQL ou Oracle). A consulta precisa devolver as colunas
-- NOME FUNCIONARIO, MATRICULA, CC e SITUACAO. A senha do banco e o texto da consulta ficam
-- CIFRADOS em parametros (senha_cifrada / query_cifrada) e não voltam ao navegador depois
-- de salvos. Qual fonte está em uso fica em sistema.configuracoes → fonte_efetivo.

ALTER TABLE sistema.conexoes DROP CONSTRAINT IF EXISTS conexoes_tipo_check;
ALTER TABLE sistema.conexoes ADD CONSTRAINT conexoes_tipo_check
  CHECK (tipo IN ('supabase', 'postgres', 'psuite', 'efetivo_sql'));

INSERT INTO sistema.conexoes (tipo, nome, parametros) VALUES
  ('efetivo_sql', 'Efetivo (consulta SQL)',
   '{"motor": "sqlserver", "host": "", "porta": null, "banco": "", "usuario": ""}')
ON CONFLICT (nome) DO NOTHING;

INSERT INTO sistema.configuracoes (chave, valor, descricao) VALUES
  ('fonte_efetivo', '"psuite"',
   'De onde vem o efetivo das matrículas do app: "psuite" (API) ou "sql" (consulta num banco de dados)')
ON CONFLICT (chave) DO NOTHING;

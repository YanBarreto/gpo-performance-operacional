-- GPO · Performance Operacional — login com e-mails @conorte-br.com (16/12/2026).
--
-- O domínio entra no início da lista dominios_permitidos, sem tirar os que já estavam liberados.
-- A lista vale para o código por e-mail, o LDAP, o Microsoft Entra ID e o precadastro em
-- Cadastros › Usuários (sem precadastro o usuário continua sem entrar).

update sistema.configuracoes
   set valor = '["conorte-br.com"]'::jsonb || valor
 where chave = 'dominios_permitidos'
   and not valor ? 'conorte-br.com';

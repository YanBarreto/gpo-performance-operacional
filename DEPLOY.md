# Publicar o GPO: Supabase (banco e login) + GitHub (código e site)

```
 operador (celular)  ──►  site no GitHub Pages  ──►  Supabase: Postgres + Auth + função admin-usuarios
 coordenação (painel) ─►web/ : painel + /campo)      (dados, contas, regras de acesso)
 coordenação (rede KW)─►  servidor corporativo (nginx + API FastAPI): login híbrido (admin,
                          LDAP/AD, código por e-mail, Microsoft) + Configurações + migração legada
```

- **Supabase** guarda os dados, faz o login (matrícula + senha) e aplica as regras de acesso.
- **GitHub** guarda o código e publica a pasta `web/` como site (GitHub Pages), com HTTPS.
- O **servidor corporativo** (seção 4) é opcional: acrescenta a autenticação híbrida, as abas
  Configurações e Docs administráveis e a importação da planilha legada pela tela. O site no
  GitHub Pages continua funcionando sem ele (login por matrícula).

## Quem pode o quê
| | Operador (app de campo) | Administrador (painel) |
|---|---|---|
| Ler cadastros e apontamentos | sim | sim |
| Gravar apontamentos | sim | sim |
| Excluir apontamentos | só os próprios | sim |
| Alterar e excluir cadastros, ver histórico e exportar | não | sim |
| Criar/desativar contas | não | sim (aba *Cadastros › Usuários*) |

As regras ficam **no banco** (RLS), não só na tela. Conta desativada perde o acesso na hora.

## 1. Supabase (uma vez)
1. Crie um projeto em https://supabase.com (região **South America (São Paulo)**). Guarde a senha do banco num cofre.
2. Em **Project Settings › API**, anote: **Project URL** e a chave **anon** (pública) e a **service_role** (SECRETA: nunca vai para o GitHub nem para o site).
3. Neste PC, na pasta do projeto:
   ```
   npx supabase login
   npx supabase link --project-ref SEU-REF        # o ref é a parte inicial da URL do projeto
   npx supabase db push                            # cria tabelas, regras de acesso e funções (supabase/migrations)
   npx supabase functions deploy admin-usuarios    # função que cria/desativa contas pelo painel
   ```
4. Crie o arquivo `.env` na raiz (ele é ignorado pelo git):
   ```
   SUPABASE_URL=https://SEU-REF.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=...a chave service_role...
   ```
5. Crie o primeiro administrador e leve os dados atuais:
   ```
   node scripts/criar_admin.mjs MATRICULA "Seu Nome" SUA-SENHA
   pip install openpyxl                             # só se for reimportar planilha
   python scripts/migrar_para_supabase.py --dry-run # confere o que será enviado
   python scripts/migrar_para_supabase.py           # envia cadastros, apontamentos, fato e o histórico de 2026
   ```
6. (Opcional) **Authentication › Providers › Email**: desative *Confirm email* e o cadastro público (*Allow new users to sign up*), para ninguém criar conta por fora. As contas só nascem pelo painel.

> O endereço de e-mail das contas é interno (`matricula@gpo.kwbrasil.com.br`) e nunca recebe mensagens. Para mudar o domínio, defina `EMAIL_DOMINIO` na função (`npx supabase secrets set EMAIL_DOMINIO=...`) e a variável do GitHub de mesmo nome.

## 2. GitHub (uma vez)
1. Crie o repositório e envie o código (a pasta já tem `.gitignore`; `.env`, `dados/` e planilhas não sobem).
2. **Settings › Pages › Source: GitHub Actions**.
3. **Settings › Secrets and variables › Actions › Variables**: crie `SUPABASE_URL` e `SUPABASE_ANON_KEY` (a chave **anon**, nunca a service_role). `EMAIL_DOMINIO` só se mudou o domínio.
4. A cada `push` na branch `main`, o fluxo `.github/workflows/pages.yml` roda os testes das regras de acesso e publica `web/`.
   - Painel: `https://USUARIO.github.io/REPOSITORIO/`
   - App de campo: `https://USUARIO.github.io/REPOSITORIO/campo/`

> **Repositório público ou privado?** O código não tem segredos. O GitHub Pages em repositório *privado* exige plano pago do GitHub; no plano gratuito o repositório precisa ser público. Os dados continuam protegidos pelo login do Supabase de qualquer forma.

## 3. Usar
1. Abra o painel, entre com a conta de administrador e crie as contas dos operadores em **Cadastros › Usuários** (cada conta é de um apontador, com matrícula e senha; o líder ou encarregado da frente de serviço é escolhido em cada apontamento, a partir de Responsáveis).
2. Passe aos operadores o endereço `.../campo/`. No celular: abrir o endereço › menu do navegador › **Adicionar à tela inicial**. Com HTTPS o app instala e **abre sem sinal**; o primeiro login precisa de internet.

## 4. Servidor corporativo (autenticação híbrida + Configurações + migração legada)

O mesmo painel, servido por nginx com a API do sistema (`backend/api`, FastAPI) no mesmo
endereço. **O painel é restrito aos perfis administrador e visualizador** (o operador recebe
a orientação de usar o app de campo, em `/campo/`, que segue aberto a todas as contas do
app — a regra é aplicada no servidor, não só na tela). O painel detecta a API e passa a
oferecer as formas de entrada corporativas:

| Forma de entrada | O que é |
|---|---|
| Senha do administrador | Conta local `admin` (hash PBKDF2-SHA256 em `sistema.usuarios`) |
| Rede corporativa (LDAP/AD) | Usuário e senha do domínio, validados no controlador de domínio |
| Código por e-mail | Código de 6 dígitos por SMTP, 10 min, uso único |
| Microsoft (Entra ID) | OIDC com a conta corporativa (SSO em máquina conectada) |
| Matrícula (modo direto) | O fluxo original do Supabase, mantido como contingência |

Passo a passo:
1. `copy .env.exemplo .env` e defina um `GPO_SEGREDO` forte (cifra os segredos salvos no banco).
2. `docker compose up -d` → painel em `http://servidor:8095`, e-mails de teste no Mailpit
   (`http://localhost:8097`), banco local no Adminer (`:8096`). O Postgres local aplica as
   mesmas migrações de `supabase/migrations/` (com um shim do schema `auth`).
3. **Produção**: preencha `GPO_DATABASE_URL` no `.env` com a connection string do Postgres do
   projeto Supabase (Project Settings › Database) e rode `npx supabase db push` para levar o
   schema `sistema` para lá. A API e o painel passam a usar o banco de verdade.
4. Entre como `admin` e, em **Configurações**:
   - **Conexão Supabase**: cole a **chave secreta** (service_role, em Project Settings › API) —
     é só por ela que o servidor acessa o Supabase após o login corporativo (nada vai ao navegador);
   - **Cópia local e fonte**: faça a primeira cópia Supabase → PostgreSQL local e, se quiser,
     agende horários e troque a fonte do painel para a cópia;
   - **Matrículas (PSuite)**: confira a URL, cole o token de login do PSuite, teste, busque as
     pessoas no efetivo e **selecione quem terá o acesso ao /campo/ liberado** (a conta operador
     é criada/reativada na hora; revogar desativa) — não há mais cadastro manual de matrículas;
   - **Backup do sistema**: gere o `.gpobak` (configurações + segredos, cifrado por senha) para
     levar o ambiente ao servidor definitivo;
   - **Autenticação**: configure SMTP, LDAP e/ou Entra ID e teste pelos botões;
   - **Usuários do painel** (em Cadastros › Usuários): precadastre os e-mails (administrador / operador / visualizador);
   - **Migração legada**: envie a planilha `TD 1 Am KW ROT ArcelorMittal_CE 2026` (.xlsx) e
     importe para o banco — transacional e idempotente por fonte, com log na tela.
5. Troque a senha padrão do `admin`: `python backend/api/gerar_hash_senha.py` e
   `UPDATE sistema.usuarios SET senha_hash = '<hash>' WHERE email = 'admin';`.
6. Em HTTPS, defina `GPO_COOKIE_SEGURO=1`.

> A documentação completa (arquitetura, fluxos de autenticação, dicionário de dados e guias)
> fica dentro do próprio painel, na aba **Docs**.

## Rotina
| Tarefa | Como |
|---|---|
| Atualizar o app/painel | `git push` na `main` (o site é republicado sozinho) |
| Alterar o banco | novo arquivo em `supabase/migrations/` e `npx supabase db push` |
| Atualizar a função de contas | `npx supabase functions deploy admin-usuarios` |
| Reimportar o histórico da planilha | `python scripts/importar_historico.py "planilha.xlsx"` (substitui a mesma fonte) |
| Backup | **Dados / backup** no painel (JSON) e **Supabase › Database › Backups**. O plano gratuito não tem backup diário automático: baixe o JSON com frequência |
| Excel / Power BI | CSV em **Dados / backup**, ou o conector PostgreSQL do Supabase (Project Settings › Database) |
| Testar localmente sem internet | `cd tests && npm install && npm run mock` e abra `http://localhost:54321/` (simulador do Supabase com as regras reais) |

## Segurança, em resumo
- Chaves: `anon` é pública e vai no site; `service_role` fica só no seu `.env` e na função do Supabase.
- Operadores nunca leem histórico, exportação nem lista de contas, e não alteram cadastros (testado em `tests/rls.test.mjs`).
- Sessões por aparelho (JWT do Supabase) renovadas sozinhas; conta desativada fica **banida** e perde também a renovação.
- Senhas guardadas pelo Supabase Auth (bcrypt), nunca pelo app.

## Limites conhecidos
- Plano gratuito do Supabase pausa o projeto após uma semana sem uso e tem limites de armazenamento; para uso contínuo em produção considere o plano pago.
- A função `admin-usuarios` e a publicação real no GitHub Pages só podem ser verificadas depois de feitas no seu projeto: o simulador local reproduz o comportamento, mas não é o Supabase de verdade.
- A senha de um operador só é trocada por um administrador (não há "esqueci minha senha" automático, de propósito: as contas não têm e-mail real).

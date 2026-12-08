# Obsoleto — desenho antigo (Supabase + GitHub Pages)

Em dezembro de 2026 o GPO passou a rodar **só no servidor corporativo** (Docker atrás do NPM, PostgreSQL local).
Os arquivos abaixo só serviam ao desenho antigo. Foram **movidos com `git mv`** (o histórico continua no Git) e nada aqui é
usado pelo sistema. Para restaurar um arquivo: `git mv obsoleto/<caminho> <caminho>`.

| Arquivo | Para que servia |
|---|---|
| `DEPLOY_supabase_github_pages.md` | Guia antigo: projeto Supabase, GitHub Pages, `db push` |
| `scripts/criar_admin.mjs` | Criava o 1º administrador no Supabase Auth |
| `scripts/migrar_para_supabase.py` | Levava o banco antigo para o Supabase |
| `scripts/importar_historico.py` | Importava a planilha como histórico **no Supabase** (hoje: Configurações › Migração legada) |
| `scripts/recadastrar_admin.ps1`, `scripts/supa_rest.py` | Apoio aos scripts acima (REST do Supabase) |
| `supabase/functions/admin-usuarios/` | Edge Function que criava/desativava contas no Supabase (hoje: API `/api/v1`) |
| `supabase/config.jsonc` | Configuração do Supabase CLI |
| `web/config.js` | `config.js` antigo, com `url` e chave `anon` (pública) do projeto Supabase |
| `tests/mock-supabase.mjs` | Simulador local do Supabase (PGlite + REST) |
| `painel-react/playwright.config.ts`, `painel-react/tests/e2e/cadastro.spec.ts` | E2E do Cadastros, que entrava pelo simulador do Supabase |

## O que NÃO foi movido (ainda é usado)
- `supabase/migrations/` — o Docker monta essa pasta e cria o banco local a partir dela.
- `web/gpo-supabase.js` — é o cliente HTTP da API nova (só o nome é histórico).
- `backend/api/supabase_servico.py`, `copias.py` e os trechos de `dados.py`/`psuite.py` — a API importa esses módulos e a aba
  *Configurações › Conexão Supabase / Cópia local* ainda os usa. Estão **inertes**: `supabase_desligado = true` e não há chave secreta
  guardada. A remoção deles exige refatorar API e painel.

## Credenciais
Nenhuma chave do Supabase está nestes arquivos. Se a chave `service_role` do projeto antigo existir em algum lugar, **gire-a** no painel do
Supabase (Project Settings › API).

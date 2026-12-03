// Cria o PRIMEIRO administrador (depois disso, as demais contas são criadas pelo painel).
// Uso:  node scripts/criar_admin.mjs MATRICULA "Nome Completo" [SENHA]
//       (sem SENHA na linha de comando, usa a variável GPO_SENHA)
// Precisa de SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (ambiente ou arquivo .env na raiz). Nunca compartilhe essa chave.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envf = path.join(raiz, '.env');
if (fs.existsSync(envf)) for (const l of fs.readFileSync(envf, 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(l);
  if (m && !l.trim().startsWith('#') && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const [mat, nome, senhaArg] = process.argv.slice(2);
const senha = senhaArg || process.env.GPO_SENHA;
const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const dominio = process.env.EMAIL_DOMINIO || 'gpo.kwbrasil.com.br';
if (!mat || !nome || !senha) { console.error('Uso: node scripts/criar_admin.mjs MATRICULA "Nome Completo" [SENHA]  (ou GPO_SENHA no ambiente)'); process.exit(1); }
if (!url || !key) { console.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY (ambiente ou .env).'); process.exit(1); }
if (!/^[A-Za-z0-9._-]{3,30}$/.test(mat)) { console.error('Matrícula inválida (3 a 30 caracteres: letras, números, ponto, hífen).'); process.exit(1); }
if (senha.length < 6) { console.error('A senha precisa ter ao menos 6 caracteres.'); process.exit(1); }

const h = { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' };
const r1 = await fetch(url + '/auth/v1/admin/users', { method: 'POST', headers: h, body: JSON.stringify({ email: `${mat.toLowerCase()}@${dominio}`, password: senha, email_confirm: true }) });
const j1 = await r1.json().catch(() => ({}));
if (!r1.ok) { console.error('Não foi possível criar a conta:', j1.msg || j1.message || j1.error_description || r1.status); process.exit(1); }
const r2 = await fetch(url + '/rest/v1/perfis', { method: 'POST', headers: { ...h, Prefer: 'return=minimal' }, body: JSON.stringify([{ user_id: j1.id, matricula: mat, nome, papel: 'admin', ativo: true }]) });
if (!r2.ok) {
  console.error('O perfil falhou:', await r2.text());
  await fetch(url + '/auth/v1/admin/users/' + j1.id, { method: 'DELETE', headers: h }).catch(() => {});   // desfaz a conta para poder rodar de novo
  process.exit(1);
}
console.log(`Administrador criado: matrícula ${mat} (${nome}). Entre no painel com ela.`);

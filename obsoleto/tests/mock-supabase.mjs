// Simulador local do Supabase para testar os apps sem internet: Auth (senha/refresh), REST (rpc e tabelas) e a função admin-usuarios,
// sobre um Postgres embutido (PGlite) com a migração REAL e as regras de acesso (RLS) reais.
// Uso: node tests/mock-supabase.mjs [porta]      (serve também a pasta web/ e gera /config.js apontando para si mesmo)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(AQUI, '..', 'web');
const MIG = path.join(AQUI, '..', 'supabase', 'migrations');
const PORT = +(process.argv[2] || 54321);
const DOM = 'gpo.kwbrasil.com.br';
const ANON = 'anon-teste';
const SERVICE = 'service-teste';

const db = new PGlite();
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin;
  create schema auth;
  create table auth.users(id uuid primary key default gen_random_uuid(), email text unique);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true),'')::uuid $$;
  grant usage on schema auth to authenticated; grant usage on schema public to authenticated, anon;
`);
for (const f of fs.readdirSync(MIG).sort()) await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));

const contas = new Map();      // email -> {id, senha, banido}
const refresh = new Map();     // refresh_token -> email
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
let expiraEm = 3600;           // testes podem encurtar (/__test/expira)

const RPC = {
  sync_push: [['p_ops', 'jsonb']], sync_pull: [['p_since', 'bigint'], ['p_corte', 'text']], meu_perfil: [], backup_json: [],
  resumo_hist: [['p_plantas', 'text[]'], ['p_de', 'text'], ['p_ate', 'text'], ['p_especialidade', 'text'], ['p_amostrador', 'text']]
};

function emitir(email) {
  const c = contas.get(email);
  const access = b64({ alg: 'none' }) + '.' + b64({ sub: c.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + expiraEm }) + '.x';
  const rt = crypto.randomUUID(); refresh.set(rt, email);
  return { access_token: access, refresh_token: rt, expires_in: expiraEm, token_type: 'bearer', user: { id: c.id, email } };
}
function uidDoJwt(req) {
  const h = req.headers.authorization || '';
  if (req.headers.apikey !== ANON) return { erro: [401, 'Invalid API key'] };
  const t = h.replace(/^Bearer /, '').split('.');
  if (t.length < 3) return { erro: [401, 'JWT ausente'] };
  try {
    const p = JSON.parse(Buffer.from(t[1], 'base64url').toString());
    if (p.exp < Date.now() / 1000) return { erro: [401, 'JWT expired'] };
    return { uid: p.sub };
  } catch { return { erro: [401, 'JWT invalido'] }; }
}
async function comoUsuario(uid, fn) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub','${uid}',false); set role authenticated;`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const lerCorpo = req => new Promise(r => { let b = ''; req.on('data', d => b += d); req.on('end', () => r(b)); });
const enviar = (res, cod, obj, extra = {}) => {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(cod, Object.assign({ 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' }, extra)); res.end(body);
};
function erroPg(res, e) {
  const m = e.message || String(e);
  const cod = /permission denied|acesso negado|sem permissao/.test(m) ? 403 : 400;
  enviar(res, cod, { message: m, code: cod === 403 ? '42501' : (e.code || 'P0001') });
}

// ---------- reimplementação da Edge Function admin-usuarios (mesma lógica do index.ts)
async function adminUsuarios(uid, d, res) {
  const p = (await db.query(`select papel from perfis where user_id=$1 and ativo`, [uid])).rows[0];
  if (!p || p.papel !== 'admin') return enviar(res, 403, { erro: 'acesso negado' });
  const lista = async () => (await db.query(`select matricula,nome,papel,ativo,responsavel_id as "responsavelId" from perfis order by nome`)).rows;
  if (d.op === 'list') return enviar(res, 200, { usuarios: await lista() });
  const mat = String(d.matricula || '').trim();
  if (!/^[A-Za-z0-9._-]{3,30}$/.test(mat)) return enviar(res, 400, { erro: 'matricula invalida (3 a 30 caracteres: letras, numeros, ponto, hifen)' });
  const alvo = (await db.query(`select user_id from perfis where matricula=$1`, [mat])).rows[0];
  if (d.op === 'del') {
    if (alvo && alvo.user_id === uid) return enviar(res, 400, { erro: 'voce nao pode excluir a propria conta' });
    if (alvo) { contas.delete(DOM && [...contas].find(([, v]) => v.id === alvo.user_id)?.[0]); await db.query(`delete from auth.users where id=$1`, [alvo.user_id]); }
    return enviar(res, 200, { usuarios: await lista() });
  }
  const nome = String(d.nome || '').trim(), senha = String(d.senha || ''), papel = d.papel === 'admin' ? 'admin' : 'operador', ativo = d.ativo !== false;
  if (!nome) return enviar(res, 400, { erro: 'nome obrigatorio' });
  if (senha && senha.length < 6) return enviar(res, 400, { erro: 'a senha precisa ter ao menos 6 caracteres' });
  if (alvo && alvo.user_id === uid && (!ativo || papel !== 'admin')) return enviar(res, 400, { erro: 'voce nao pode desativar nem rebaixar a propria conta' });
  const email = mat.toLowerCase() + '@' + DOM;
  if (!alvo) {
    if (!senha) return enviar(res, 400, { erro: 'informe a senha do novo usuario' });
    const id = (await db.query(`insert into auth.users(email) values($1) returning id`, [email])).rows[0].id;
    contas.set(email, { id, senha, banido: !ativo });
    await db.query(`insert into perfis(user_id,matricula,nome,responsavel_id,papel,ativo) values($1,$2,$3,$4,$5,$6)`, [id, mat, nome, d.responsavelId || null, papel, ativo]);
  } else {
    const c = contas.get(email); if (senha) c.senha = senha; c.banido = !ativo;
    if (senha || !ativo) for (const [k, v] of refresh) if (v === email) refresh.delete(k);
    await db.query(`update perfis set nome=$2,responsavel_id=$3,papel=$4,ativo=$5 where user_id=$1`, [alvo.user_id, nome, d.responsavelId || null, papel, ativo]);
  }
  return enviar(res, 200, { usuarios: await lista() });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'); const p = u.pathname;
  try {
    if (req.method === 'OPTIONS') return enviar(res, 204, '');
    // ---- auxiliares de teste
    if (p === '/__test/conta' && req.method === 'POST') {       // cria conta direto (administrador inicial, etc.)
      const d = JSON.parse(await lerCorpo(req)); const email = String(d.matricula).toLowerCase() + '@' + DOM;
      const id = (await db.query(`insert into auth.users(email) values($1) returning id`, [email])).rows[0].id;
      contas.set(email, { id, senha: d.senha, banido: false });
      await db.query(`insert into perfis(user_id,matricula,nome,responsavel_id,papel,ativo) values($1,$2,$3,$4,$5,true)`, [id, d.matricula, d.nome, d.responsavelId || null, d.papel || 'operador']);
      return enviar(res, 200, { id });
    }
    if (p === '/__test/sql' && req.method === 'POST') { const d = JSON.parse(await lerCorpo(req)); const r = await db.query(d.sql, d.params || []); return enviar(res, 200, r.rows); }
    if (p === '/__test/expira') { expiraEm = +u.searchParams.get('s'); return enviar(res, 200, { expiraEm }); }
    if (p === '/auth/v1/admin/users' && req.method === 'POST' && req.headers.apikey === SERVICE) {   // criar conta (service_role)
      const d = JSON.parse(await lerCorpo(req)); const email = String(d.email).toLowerCase();
      if (contas.has(email)) return enviar(res, 422, { msg: 'A user with this email address has already been registered' });
      const id = (await db.query(`insert into auth.users(email) values($1) returning id`, [email])).rows[0].id;
      contas.set(email, { id, senha: d.password, banido: false });
      return enviar(res, 200, { id, email });
    }
    // ---- Auth
    if (p === '/auth/v1/token' && req.method === 'POST') {
      if (req.headers.apikey !== ANON) return enviar(res, 401, { message: 'Invalid API key' });
      const d = JSON.parse(await lerCorpo(req)); const gt = u.searchParams.get('grant_type');
      if (gt === 'password') {
        const c = contas.get(String(d.email || '').toLowerCase());
        if (!c || c.senha !== d.password || c.banido) return enviar(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        return enviar(res, 200, emitir(String(d.email).toLowerCase()));
      }
      if (gt === 'refresh_token') {
        const em = refresh.get(d.refresh_token); const c = em && contas.get(em);
        if (!c || c.banido) return enviar(res, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
        refresh.delete(d.refresh_token); return enviar(res, 200, emitir(em));
      }
      return enviar(res, 400, { error: 'unsupported_grant_type' });
    }
    // ---- REST / Functions
    if (p.startsWith('/rest/v1/') && req.headers.apikey === SERVICE) {          // administrador (service_role): ignora RLS
      const tab = p.replace('/rest/v1/', ''); if (!/^[a-z_]+$/.test(tab)) return enviar(res, 400, { message: 'tabela invalida' });
      try {
        if (req.method === 'GET') return enviar(res, 200, (await db.query(`select count(*)::int as count from public.${tab}`)).rows);
        if (req.method === 'DELETE') {
          const [k, v] = [...u.searchParams][0] || []; const m = /^(eq|neq)\.(.*)$/.exec(v || ''); if (!m || !/^[a-z_]+$/.test(k)) return enviar(res, 400, { message: 'filtro invalido' });
          await db.query(`delete from public.${tab} where ${k} ${m[1] === 'eq' ? '=' : '<>'} $1`, [decodeURIComponent(m[2])]); return enviar(res, 204, '');
        }
        if (req.method === 'POST') {
          const rows = JSON.parse(await lerCorpo(req)); const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
          const lista = cols.map(c => '"' + c + '"').join(',');
          const upsert = tab === 'docs' && u.searchParams.get('on_conflict') ? ' on conflict (store,id) do update set data=excluded.data, usuario=excluded.usuario, atualizado=excluded.atualizado, deleted=false, rev=nextval(\'public.docs_rev_seq\')' : '';
          await db.query(`insert into public.${tab}(${lista}) select ${lista} from jsonb_populate_recordset(null::public.${tab}, $1::jsonb)${upsert}`, [JSON.stringify(rows)]);
          return enviar(res, 201, '');
        }
      } catch (e) { return enviar(res, 400, { message: e.message }); }
    }
    if (p.startsWith('/rest/v1/') || p.startsWith('/functions/v1/')) {
      const a = uidDoJwt(req); if (a.erro) return enviar(res, a.erro[0], { message: a.erro[1] });
      if (p === '/functions/v1/admin-usuarios') return adminUsuarios(a.uid, JSON.parse(await lerCorpo(req) || '{}'), res);
      if (p.startsWith('/rest/v1/rpc/')) {
        const nome = p.split('/').pop(); const def = RPC[nome]; if (!def) return enviar(res, 404, { message: 'funcao inexistente' });
        const args = JSON.parse(await lerCorpo(req) || '{}');
        const sql = `select public.${nome}(${def.map(([k, t], i) => `${k} => $${i + 1}::${t}`).join(', ')}) as j`;
        const vals = def.map(([k, t]) => args[k] === undefined || args[k] === null ? null : (t === 'jsonb' ? JSON.stringify(args[k]) : args[k]));
        try { const r = await comoUsuario(a.uid, () => db.query(sql, vals)); return enviar(res, 200, JSON.stringify(r.rows[0].j)); }
        catch (e) { return erroPg(res, e); }
      }
      const tab = p.replace('/rest/v1/', '');
      if (!/^[a-z_]+$/.test(tab)) return enviar(res, 400, { message: 'tabela invalida' });
      let sql = `select * from public.${tab}`; const wh = [], ps = [];
      for (const [k, v] of u.searchParams) { if (['select', 'order', 'limit', 'offset'].includes(k)) continue; const m = /^eq\.(.*)$/.exec(v); if (m && /^[a-z_]+$/.test(k)) { ps.push(m[1]); wh.push(`${k}=$${ps.length}`); } }
      if (wh.length) sql += ' where ' + wh.join(' and ');
      const ord = u.searchParams.get('order'); if (ord && /^[a-z_,.]+$/.test(ord)) sql += ' order by ' + ord.split(',').map(x => x.replace(/\.(asc|desc)$/, ' $1')).join(', ');
      const rg = /^(\d+)-(\d+)$/.exec(req.headers.range || ''); if (rg) sql += ` limit ${+rg[2] - +rg[1] + 1} offset ${+rg[1]}`; else sql += ' limit 1000';
      try { const r = await comoUsuario(a.uid, () => db.query(sql, ps)); return enviar(res, 200, r.rows); } catch (e) { return erroPg(res, e); }
    }
    // ---- estáticos (web/)
    if (p === '/config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }); return res.end(`window.GPO_CONFIG={url:'http://localhost:${PORT}',anonKey:'${ANON}',emailDominio:'${DOM}'};`); }
    let f = path.join(WEB, decodeURIComponent(p)); if (!f.startsWith(WEB)) return enviar(res, 403, '');
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!fs.existsSync(f)) return enviar(res, 404, { message: 'nao encontrado' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(f));
  } catch (e) { enviar(res, 500, { message: String(e) }); }
}).listen(PORT, () => console.log('mock supabase em http://localhost:' + PORT));

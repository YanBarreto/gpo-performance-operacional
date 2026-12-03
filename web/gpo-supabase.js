/* GPO · cliente mínimo do Supabase (sem dependências): login por matrícula, funções RPC, tabelas e Edge Functions.
   Lê window.GPO_CONFIG = { url, anonKey, emailDominio } (arquivo config.js). A chave anon é pública; quem protege os dados são as regras do banco. */
(function () {
  'use strict';
  const C = window.GPO_CONFIG || {};
  const KEY = 'gpo_sessao';
  const DOM = C.emailDominio || 'gpo.kwbrasil.com.br';
  const agora = () => Math.floor(Date.now() / 1000);
  let sess = null;
  try { sess = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { sess = null; }
  const salvar = s => { sess = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch (e) {} };
  const erro = (msg, status, code) => Object.assign(new Error(msg), { status, code });
  const base = () => String(C.url || '').replace(/\/+$/, '');
  const emailDe = mat => String(mat || '').trim().toLowerCase() + '@' + DOM;

  async function http(path, opt) {
    let r;
    try { r = await fetch(base() + path, opt); }
    catch (e) { throw erro('sem conexão com o servidor', 0); }
    let j = null; const txt = await r.text(); try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = { message: txt }; }
    if (!r.ok) {
      const msg = (j && (j.message || j.msg || j.error_description || j.error || j.erro)) || ('HTTP ' + r.status);
      throw erro(msg, r.status, j && j.code);
    }
    return { j, r };
  }

  function guarda(j) {
    salvar({ access_token: j.access_token, refresh_token: j.refresh_token, expira: agora() + (j.expires_in || 3600), uid: j.user && j.user.id });
  }

  async function login(matricula, senha) {
    try {
      const { j } = await http('/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailDe(matricula), password: senha })
      });
      guarda(j);
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 422) throw erro('Matrícula ou senha inválida', 401);
      throw e;
    }
  }

  let refazendo = null;
  async function renovar() {
    if (!sess || !sess.refresh_token) throw erro('sessão encerrada', 401);
    if (refazendo) return refazendo;
    refazendo = (async () => {
      try {
        const { j } = await http('/auth/v1/token?grant_type=refresh_token', {
          method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: sess.refresh_token })
        });
        guarda(j);
      } catch (e) {
        if (e.status === 400 || e.status === 401 || e.status === 403) { salvar(null); throw erro('sessão encerrada', 401); }
        throw e;   // sem rede: mantém a sessão e tenta depois
      } finally { refazendo = null; }
    })();
    return refazendo;
  }

  async function cabecalho(extra) {
    if (!sess) throw erro('sessão encerrada', 401);
    if (sess.expira - 30 < agora()) await renovar();
    return Object.assign({ apikey: C.anonKey, Authorization: 'Bearer ' + sess.access_token, 'Content-Type': 'application/json' }, extra || {});
  }

  async function autenticado(path, opt) {
    for (let t = 0; t < 2; t++) {
      try { return await http(path, Object.assign({}, opt, { headers: await cabecalho(opt && opt.headers) })); }
      catch (e) { if (e.status === 401 && t === 0 && sess) { try { await renovar(); continue; } catch (e2) { throw e2; } } throw e; }
    }
  }

  const rpc = async (nome, args) => (await autenticado('/rest/v1/rpc/' + nome, { method: 'POST', body: JSON.stringify(args || {}) })).j;
  const fn = async (nome, corpo) => (await autenticado('/functions/v1/' + nome, { method: 'POST', body: JSON.stringify(corpo || {}) })).j;
  const tabela = async (nome, query) => (await autenticado('/rest/v1/' + nome + (query ? '?' + query : ''), { method: 'GET' })).j;

  // lê a tabela inteira em páginas de 1000 linhas (limite padrão do PostgREST)
  async function todas(nome, query, onPagina) {
    const out = []; let de = 0;
    for (;;) {
      const { j } = await autenticado('/rest/v1/' + nome + (query ? '?' + query : ''), { method: 'GET', headers: { Range: de + '-' + (de + 999), 'Range-Unit': 'items' } });
      out.push(...j); if (onPagina) onPagina(out.length);
      if (j.length < 1000) return out;
      de += 1000;
    }
  }

  window.GPO = {
    config: C, emailDe,
    logado: () => !!sess,
    login, logout: () => salvar(null),
    rpc, fn, tabela, todas
  };
})();

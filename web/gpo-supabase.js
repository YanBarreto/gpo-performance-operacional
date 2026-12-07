/* GPO · cliente mínimo do Supabase (sem dependências): login por matrícula, funções RPC, tabelas e Edge Functions.
   Lê window.GPO_CONFIG = { url, anonKey, emailDominio } (arquivo config.js). A chave anon é pública; quem protege os dados são as regras do banco.
   Dois modos:
   - direto (app de campo e GitHub Pages): matrícula + senha no Supabase Auth, tokens no navegador;
   - pela API (login corporativo do painel): nenhum token do Supabase chega ao navegador — rpc/fn/tabela
     vão a /api/v1/supabase/* com o cookie de sessão, e a API fala com o banco pela chave secreta. */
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

  /* chamadas pela API corporativa (cookie HttpOnly; nada do Supabase no navegador) */
  async function apiHttp(path, opt) {
    let r;
    try { r = await fetch('/api/v1' + path, Object.assign({ credentials: 'same-origin' }, opt)); }
    catch (e) { throw erro('sem conexão com o servidor', 0); }
    let j = null; const txt = await r.text(); try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = { message: txt }; }
    if (!r.ok) {
      if (r.status === 401) salvar(null);                       // sessão do sistema acabou
      const d0 = j && (j.detail || j.message || j.erro);
      const msg = (Array.isArray(d0) ? d0.map(x => ((x && x.loc || []).filter(p => p !== 'body' && p !== 'query' && p !== 'path').join('.') ? (x.loc.filter(p => p !== 'body' && p !== 'query' && p !== 'path').join('.') + ': ') : '') + ((x && x.msg) || 'valor inválido')).join(' · ') : (d0 && typeof d0 === 'object' ? (d0.message || JSON.stringify(d0)) : d0)) || ('HTTP ' + r.status);
      throw erro(msg, r.status, j && j.code);
    }
    return { j, r };
  }

  function guarda(j) {
    salvar({ access_token: j.access_token, refresh_token: j.refresh_token, expira: agora() + (j.expires_in || 3600), uid: j.user && j.user.id });
  }

  async function login(matricula, senha) {
    if (C.modoApi) {                 // app de campo pela API corporativa: conta no Postgres local
      const { j } = await apiHttp('/campo/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matricula: matricula, senha: senha })
      });
      sessaoExterna({ fonte: 'api', campo: true });
      return j;                      // { matricula, nome, papel, trocar_senha }
    }
    try {
      const { j } = await http('/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: C.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: emailDe(matricula), password: senha })
      });
      guarda(j);
      return null;
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 422) throw erro('Matrícula ou senha inválida', 401);
      throw e;
    }
  }

  // troca de senha do operador (primeiro acesso ou a pedido) — só no modo API
  async function trocarSenha(atual, nova) {
    const { j } = await apiHttp('/campo/senha', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha_atual: atual, nova_senha: nova })
    });
    return j;
  }

  /* sessão vinda da API corporativa (login híbrido): só a marca "viaApi" — o cookie manda.
     `campo:true` identifica o app de campo (operador), para a API distinguir das sessões do painel
     quando os dois cookies coexistem no mesmo navegador (mesma origem). */
  function sessaoExterna(s) {
    salvar({ viaApi: true, fonte: (s && s.fonte) || 'api', campo: !!(s && s.campo) });
  }
  const cabApp = () => (sess && sess.campo) ? { 'X-GPO-App': 'campo' } : {};

  let refazendo = null;
  async function renovar() {
    if (sess && sess.viaApi) return;                            // a sessão é o cookie; a API responde 401 se acabou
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

  const viaApi = () => !!(sess && sess.viaApi);
  const rpc = async (nome, args) => viaApi()
    ? (await apiHttp('/supabase/rpc/' + nome, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, cabApp()), body: JSON.stringify(args || {}) })).j
    : (await autenticado('/rest/v1/rpc/' + nome, { method: 'POST', body: JSON.stringify(args || {}) })).j;
  const fn = async (nome, corpo) => viaApi()
    ? (await apiHttp('/supabase/funcao/' + nome, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, cabApp()), body: JSON.stringify(corpo || {}) })).j
    : (await autenticado('/functions/v1/' + nome, { method: 'POST', body: JSON.stringify(corpo || {}) })).j;
  const tabela = async (nome, query) => viaApi()
    ? (await apiHttp('/supabase/tabela/' + nome + (query ? '?' + query : ''), { method: 'GET', headers: cabApp() })).j
    : (await autenticado('/rest/v1/' + nome + (query ? '?' + query : ''), { method: 'GET' })).j;

  // lê a tabela inteira em páginas de 1000 linhas (limite padrão do PostgREST)
  async function todas(nome, query, onPagina) {
    const out = []; let de = 0;
    for (;;) {
      const faixa = Object.assign({ Range: de + '-' + (de + 999), 'Range-Unit': 'items' }, cabApp());
      const { j } = viaApi()
        ? await apiHttp('/supabase/tabela/' + nome + (query ? '?' + query : ''), { method: 'GET', headers: faixa })
        : await autenticado('/rest/v1/' + nome + (query ? '?' + query : ''), { method: 'GET', headers: faixa });
      out.push(...j); if (onPagina) onPagina(out.length);
      if (j.length < 1000) return out;
      de += 1000;
    }
  }

  window.GPO = {
    config: C, emailDe,
    logado: () => !!sess,
    viaApi,
    sessaoExterna, aoRenovar: null,
    login, trocarSenha,
    // sessão de operador (campo) encerra em /campo/sair; a de administrador (sem a marca campo) em /auth/sair
    logout: () => { if (C.modoApi) apiHttp(sess && sess.viaApi && !sess.campo ? '/auth/sair' : '/campo/sair', { method: 'POST' }).catch(() => {}); salvar(null); },
    rpc, fn, tabela, todas
  };
})();

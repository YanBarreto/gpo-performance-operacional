/* GPO campo · service worker: guarda a casca do app para abrir sem sinal (exige HTTPS ou localhost).
   Só arquivos do próprio site entram no cache; as chamadas à API (/api/) e a outras origens nunca passam por aqui.

   Rede lenta (4G, satélite): "rede primeiro, mas com prazo". Com cópia no aparelho, se a rede não responder em ESPERA ms
   (ou responder erro 5xx de proxy/servidor) o app abre a cópia na hora; o pedido segue em segundo plano e atualiza a cópia
   para a próxima abertura. Sem cópia (primeiro acesso) não há o que mostrar: espera a rede. */
const V = 'gpo-campo-v40';
const ESPERA = 3500;          // 1º pedido: quanto esperar a rede antes de abrir a cópia
const ESPERA_CURTA = 400;     // depois que a rede já se mostrou lenta: os demais arquivos da casca não esperam tudo de novo
const MEMORIA_LENTA = 60000;  // por quanto tempo vale "a rede está lenta"
const ABORTA_COM_COPIA = 20000, ABORTA_SEM_COPIA = 60000;   // solta a conexão: pedido pendurado em segundo plano ocupa uma das 6 conexões do navegador
let lentaAte = 0;
const CASCA = ['./', './index.html', './manifest.webmanifest', './icone_campo.svg', './logo_kw.png', '../gpo-supabase.js', '../config.js', '../precisao-amostral.js', '../producao.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(CASCA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const req = e.request;
  e.respondWith(caches.match(req).then(copia => {
    const ctl = new AbortController();
    const corta = setTimeout(() => ctl.abort(), copia ? ABORTA_COM_COPIA : ABORTA_SEM_COPIA);
    const rede = fetch(req, { signal: ctl.signal }).then(r => { if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(req, cp)); } return r; });
    rede.catch(() => {}).then(() => clearTimeout(corta));
    e.waitUntil(rede.catch(() => {}));   // deixa terminar mesmo depois de responder com a cópia
    if (!copia) return rede;             // primeiro acesso: não há o que mostrar, espera a rede
    const espera = Date.now() < lentaAte ? ESPERA_CURTA : ESPERA;
    let respondeu = false;
    const viva = rede.then(r => r.status < 500 ? r : copia).catch(() => copia).then(r => { respondeu = true; return r; });
    // só conta como "rede lenta" se o prazo venceu a rede de fato (e não se a rede já tinha respondido)
    const prazo = new Promise(ok => setTimeout(() => { if (!respondeu) { lentaAte = Date.now() + MEMORIA_LENTA; ok(copia); } }, espera));
    return Promise.race([viva, prazo]);
  }));
});

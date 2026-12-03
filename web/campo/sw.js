/* GPO campo · service worker: guarda a casca do app para abrir sem sinal (exige HTTPS ou localhost).
   Só arquivos do próprio site entram no cache; as chamadas ao Supabase (outra origem) nunca passam por aqui. */
const V = 'gpo-campo-v27';
const CASCA = ['./', './index.html', './manifest.webmanifest', './icone_campo.svg', './logo_kw.png', '../gpo-supabase.js', '../config.js', '../precisao-amostral.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(CASCA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(V).then(c => c.put(e.request, cp)); } return r; }).catch(() => caches.match(e.request)));
});

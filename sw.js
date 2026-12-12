/* GED SST 1.10.4 — página de entrada do endereço fixo sem internet.
   Guarda só a página de entrada e o ícone. Sem sinal, ela abre e oferece o modo campo (que tem o service worker
   dele, em campo/). link.json vai sempre pela rede: sem resposta = sem internet. Nada mais passa por aqui. */
var VERSION = 'entrada-2026-12-12a';
var ARQ = ['./', './icon-192.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll(ARQ.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('entrada-') === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function timeout(ms) { return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); }); }
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var u = new URL(req.url), base = new URL('./', self.location);
  if (u.origin !== base.origin) return;
  var raiz = u.pathname === base.pathname || u.pathname === base.pathname + 'index.html';
  var icone = u.pathname === base.pathname + 'icon-192.png';
  if (!raiz && !icone) return;                       /* campo/, inspecao/, link.json…: rede normal */
  var chave = raiz ? './' : './icon-192.png';
  e.respondWith(caches.open(VERSION).then(function (c) {
    return Promise.race([fetch(req, { cache: 'no-store' }), timeout(4000)]).then(function (r) {
      if (r && r.ok && !u.search) c.put(chave, r.clone());   /* guarda a versão limpa (sem ?c= de link) */
      return r;
    }).catch(function () {
      return c.match(chave).then(function (hit) { return hit || new Response('Sem internet', { status: 503 }); });
    });
  }));
});

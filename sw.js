/* GED SST 1.9.0 — Relatório de Treinamento sem internet (endereço fixo).
   Só cuida do RFT, do ged-envio.js e das bibliotecas de PDF. O resto (index.html, link.json, /inspecao/ com o
   service worker dela) passa direto pela rede. */
var VERSION = 'rft-2026-12-11a';
var PAGINA = './relatorio-treinamento-seguranca-v2.html';
var ARQ = [PAGINA, './ged-envio.js', './inspecao/lib/html2canvas.min.js', './inspecao/lib/jspdf.umd.min.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll(ARQ.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('rft-') === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function timeout(ms) { return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); }); }

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var base = new URL('./', self.location).pathname;
  var rel = url.pathname.indexOf(base) === 0 ? './' + url.pathname.slice(base.length) : '';
  if (ARQ.indexOf(rel) < 0) return;              /* não é nosso: rede normal */
  if (rel === PAGINA || rel === './ged-envio.js') {
    /* rede primeiro (pega a versão nova); sem sinal, a guardada */
    e.respondWith(caches.open(VERSION).then(function (cache) {
      return Promise.race([fetch(req.url, { cache: 'no-store' }), timeout(3500)]).then(function (res) {
        if (res && res.ok) cache.put(rel, res.clone());
        return res;
      }).catch(function () {
        return cache.match(rel).then(function (hit) { return hit || new Response('Sem internet', { status: 503 }); });
      });
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(function (cache) {   /* bibliotecas: cache primeiro */
    return cache.match(rel).then(function (hit) {
      return hit || fetch(req).then(function (res) { if (res && res.ok) cache.put(rel, res.clone()); return res; });
    });
  }));
});

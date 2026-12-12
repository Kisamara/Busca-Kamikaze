/* GED SST — modo campo sem internet: guarda as páginas de campo/ e as bibliotecas de PDF.
   link.json e a raiz do endereço fixo continuam pela rede. */
var VERSION = 'campo-2026-12-12e';
var PAGINAS = ['./', './index.html', './inspecao.html', './rft.html', './ged-envio.js', './campo.js', './manifest.webmanifest',
               './melhorias.html', './melhorias.js'];
var LIBS = ['../inspecao/lib/html2canvas.min.js', '../inspecao/lib/jspdf.umd.min.js'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return c.addAll(PAGINAS.concat(LIBS).map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('campo-') === 0 && k !== VERSION; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
function timeout(ms) { return new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); }); }
function chave(url) {
  var u = new URL(url), base = new URL('./', self.location);
  if (u.origin !== base.origin) return null;
  var todos = PAGINAS.concat(LIBS);
  for (var i = 0; i < todos.length; i++) if (new URL(todos[i], base).pathname === u.pathname) return todos[i];
  return null;
}
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var k = chave(req.url);
  if (!k) return;
  if (k === './') k = './index.html';
  if (LIBS.indexOf(k) >= 0) {   /* bibliotecas: cache primeiro */
    e.respondWith(caches.open(VERSION).then(function (c) {
      return c.match(k).then(function (hit) { return hit || fetch(req).then(function (r) { if (r && r.ok) c.put(k, r.clone()); return r; }); });
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(function (c) {   /* páginas: rede primeiro, sem sinal a guardada */
    return Promise.race([fetch(req.url, { cache: 'no-store' }), timeout(3500)]).then(function (r) {
      if (r && r.ok) c.put(k, r.clone());
      return r;
    }).catch(function () {
      return c.match(k).then(function (hit) { return hit || new Response('Sem internet', { status: 503 }); });
    });
  }));
});

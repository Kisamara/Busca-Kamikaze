/* GED SST 1.9.0 — "Enviar ao GED" para as páginas do endereço fixo (Relatório de Treinamento e Inspeção).
   - Ligar o celular: código de uso único gerado no GED (Caixa de entrada → Gerar código). O celular recebe uma
     chave que só serve para ENVIAR relatórios.
   - Fila: o PDF fica guardado neste aparelho (IndexedDB) até haver internet; vai sozinho quando o sinal volta,
     ou no botão "Enviar agora".
   - No GED o relatório entra na Caixa de entrada para conferência.
   Uso na página: <script src="ged-envio.js" data-raiz="./"></script> e GEDEnvio.guardar({tipo, pdf, nome, dados}). */
(function () {
  'use strict';
  if (window.GEDEnvio) return;
  var SCRIPT = document.currentScript;
  var RAIZ = (SCRIPT && SCRIPT.getAttribute('data-raiz')) || './';
  var K_LIG = 'ged_envio_ligacao_v1', K_ENV = 'ged_envio_enviados_v1', K_URL = 'ged_envio_url_v1';
  var URL_OK = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/?$/i;
  var enviando = false, dbp = null;

  /* ---------------- armazenamento ---------------- */
  function lsGet(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function ligacao() {
    var l = lsGet(K_LIG, null);
    return l && l.chave && (!l.expira_em || l.expira_em * 1000 > Date.now()) ? l : null;
  }
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, no) {
      var r = indexedDB.open('ged-envio', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('fila', { keyPath: 'id', autoIncrement: true }); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { no(r.error); };
    });
    return dbp;
  }
  function tx(modo, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, no) {
        var t = d.transaction('fila', modo), st = t.objectStore('fila'), out = fn(st);
        t.oncomplete = function () { ok(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { no(t.error); };
        t.onabort = function () { no(t.error || new Error('Sem espaço no aparelho')); };
      });
    });
  }
  function fila() { return tx('readonly', function (st) { return st.getAll(); }).then(function (l) { return l || []; }); }
  function filaPor(id, item) { return tx('readwrite', function (st) { return st.put(item); }); }
  function filaTira(id) { return tx('readwrite', function (st) { return st.delete(id); }); }

  /* ---------------- servidor ---------------- */
  function servidor() {
    return fetch(RAIZ + 'link.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); })
      .then(function (j) {
        var u = j && typeof j.url === 'string' && URL_OK.test(j.url) ? j.url.replace(/\/$/, '') : '';
        if (!u) throw new Error('Endereço do GED indisponível');
        lsSet(K_URL, u);
        return u;
      });
  }
  function chamar(metodo, rota, corpo, chave) {
    return servidor().then(function (base) {
      var h = { 'Accept': 'application/json' };
      if (corpo !== undefined) h['Content-Type'] = 'application/json';
      if (chave) h['Authorization'] = 'Bearer ' + chave;
      return fetch(base + rota, { method: metodo, headers: h, body: corpo === undefined ? undefined : JSON.stringify(corpo),
        mode: 'cors', credentials: 'omit', cache: 'no-store' });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || ('Erro ' + r.status)); e.status = r.status; e.religar = !!j.religar; throw e; }
        return j;
      });
    });
  }
  function b64(buf) {
    var bytes = new Uint8Array(buf), s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function nomeAparelho() {
    var ua = navigator.userAgent || '';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    var m = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\sBuild|\))/);
    if (m && m[1] && !/^wv$/i.test(m[1])) return m[1].trim().slice(0, 40);
    return /Android/.test(ua) ? 'Android' : 'Celular';
  }

  /* ---------------- ações ---------------- */
  function ligar(codigo, nome) {
    return chamar('POST', '/api/celular/ligar', { codigo: codigo, nome: nome || nomeAparelho() }).then(function (j) {
      lsSet(K_LIG, { chave: j.chave, usuario: j.usuario, nome: j.nome, expira_em: j.expira_em, servidor: j.servidor });
      return j;
    });
  }
  function desligar() {
    var l = ligacao();
    lsSet(K_LIG, null);
    if (l) chamar('POST', '/api/celular/desligar', {}, l.chave).catch(function () {});
  }
  function guardar(o) {
    if (!o || !o.pdf) return Promise.reject(new Error('Gere o PDF primeiro'));
    var p = o.pdf.arrayBuffer ? o.pdf.arrayBuffer() : new Promise(function (ok, no) {
      var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.onerror = function () { no(fr.error); }; fr.readAsArrayBuffer(o.pdf);
    });
    return p.then(function (buf) {
      var d = o.dados || {};
      return fila().then(function (l) {
        for (var i = 0; i < l.length; i++) if (l[i].tipo === o.tipo && l[i].numero && l[i].numero === (d.numero || '')) {
          l[i].pdf = buf; l[i].dados = d; l[i].nome = o.nome || l[i].nome; l[i].criado = Date.now(); l[i].erro = '';
          return filaPor(l[i].id, l[i]);  /* mesmo relatório gerado de novo: troca pelo mais novo */
        }
        return tx('readwrite', function (st) {
          return st.add({ tipo: o.tipo, nome: o.nome || 'relatorio.pdf', numero: d.numero || '', titulo: o.titulo || '',
            dados: d, pdf: buf, criado: Date.now(), erro: '' });
        });
      });
    }).then(function () { abrir(); return enviarTudo(true); });
  }
  function enviarTudo(silencioso) {
    if (enviando) return Promise.resolve();
    var l = ligacao();
    if (!l) { pintar(); return Promise.resolve(); }
    if (navigator.onLine === false) { aviso('Sem internet: o relatório fica guardado aqui e vai quando o sinal voltar.'); pintar(); return Promise.resolve(); }
    enviando = true; pintar();
    var feitos = 0;
    return fila().then(function (itens) {
      var seq = Promise.resolve();
      itens.forEach(function (it) {
        seq = seq.then(function () {
          return chamar('POST', '/api/celular/enviar', { tipo: it.tipo, pdf: b64(it.pdf), dados: it.dados }, l.chave).then(function (j) {
            var env = lsGet(K_ENV, []);
            env.unshift({ id: j.id, tipo: it.tipo, nome: it.nome, numero: it.numero, quando: Date.now(), status: j.status || 'pendente' });
            lsSet(K_ENV, env.slice(0, 15));
            feitos++;
            return filaTira(it.id);
          }).catch(function (e) {
            if (e.status === 401) { lsSet(K_LIG, null); throw e; }
            it.erro = e.status ? e.message : 'Sem conexão com o GED (o PC do servidor está ligado?)';
            return filaPor(it.id, it).then(function () { if (!e.status) throw e; });
          });
        });
      });
      return seq;
    }).then(function () {
      if (feitos) aviso(feitos + (feitos === 1 ? ' relatório enviado' : ' relatórios enviados') + ' ao GED. Aguarda conferência na Caixa de entrada.', true);
    }).catch(function (e) {
      if (e.status === 401) aviso('A ligação deste celular venceu ou foi desligada. Ligue de novo com um código do GED.');
      else if (!silencioso || feitos) aviso(e.message || 'Não foi possível enviar agora. Tente de novo com sinal.');
    }).then(function () { enviando = false; pintar(); atualizarSituacao(); });
  }
  function atualizarSituacao() {
    var l = ligacao(), env = lsGet(K_ENV, []);
    var ids = env.filter(function (e) { return e.status === 'pendente'; }).map(function (e) { return e.id; });
    if (!l || !ids.length || navigator.onLine === false) return;
    chamar('POST', '/api/celular/situacao', { ids: ids }, l.chave).then(function (j) {
      var m = {}; (j.itens || []).forEach(function (i) { m[i.id] = i; });
      env.forEach(function (e) { if (m[e.id]) { e.status = m[e.id].status; e.resultado = m[e.id].resultado || ''; e.motivo = m[e.id].motivo || ''; } });
      lsSet(K_ENV, env); pintar();
    }).catch(function () {});
  }

  /* ---------------- tela ---------------- */
  var css = '.gedv-pill{position:fixed;left:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483000;border:0;border-radius:999px;' +
    'background:#0f5a5f;color:#fff;font:600 14px/1 system-ui,-apple-system,"Segoe UI",sans-serif;padding:10px 14px;box-shadow:0 2px 10px rgba(0,0,0,.25);cursor:pointer}' +
    '.gedv-pill b{display:inline-block;min-width:20px;margin-left:6px;padding:3px 6px;border-radius:999px;background:#fbbc04;color:#202124;font-size:12px}' +
    '.gedv-bg{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483001;display:none}' +
    '.gedv-bg.on{display:block}.gedv-p{position:fixed;left:0;right:0;bottom:0;max-height:88vh;overflow:auto;background:#fff;color:#202124;' +
    'border-radius:16px 16px 0 0;padding:18px 16px calc(18px + env(safe-area-inset-bottom));font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}' +
    '.gedv-p h2{margin:0 0 6px;font-size:18px}.gedv-p h3{margin:16px 0 6px;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#5f6368}' +
    '.gedv-p p{margin:6px 0}.gedv-n{color:#5f6368;font-size:13px}.gedv-in{width:100%;font:700 22px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.12em;' +
    'text-transform:uppercase;padding:10px 12px;border:1px solid #dadce0;border-radius:10px;margin:6px 0}' +
    '.gedv-b{display:block;width:100%;border:0;border-radius:10px;padding:12px;margin:8px 0 0;font:600 15px system-ui,-apple-system,sans-serif;cursor:pointer;' +
    'background:#0f5a5f;color:#fff}.gedv-b.sec{background:#e8eaed;color:#202124}.gedv-b.lnk{background:none;color:#5f6368}.gedv-b:disabled{opacity:.6}' +
    '.gedv-it{border:1px solid #dadce0;border-radius:10px;padding:8px 10px;margin:6px 0;display:flex;justify-content:space-between;gap:8px;align-items:center}' +
    '.gedv-it small{display:block;color:#5f6368}.gedv-it .x{border:0;background:none;font-size:18px;color:#5f6368;cursor:pointer}' +
    '.gedv-e{color:#c5221f}.gedv-s{font-size:12px;font-weight:700;border-radius:999px;padding:2px 8px;white-space:nowrap}' +
    '.gedv-s.pendente{background:#fef7e0;color:#8a5a00}.gedv-s.aprovado{background:#e6f4ea;color:#137333}.gedv-s.recusado{background:#fce8e6;color:#a50e0e}' +
    '.gedv-msg{padding:8px 10px;border-radius:10px;background:#fef7e0;color:#5c4400;font-size:14px;margin:8px 0;display:none}.gedv-msg.ok{background:#e6f4ea;color:#0d652d}' +
    '@media print{.gedv-pill,.gedv-bg{display:none!important}} body.pdf-mode .gedv-pill{display:none!important}';
  var pill, bg, painel, msgTxt = '', msgOk = false;
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function dia(ts) { return ts ? new Date(ts).toLocaleDateString('pt-BR') : ''; }
  function kb(n) { return n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  function aviso(t, ok) { msgTxt = t; msgOk = !!ok; pintar(); }
  function montar() {
    if (pill) return;
    var st = el('style'); st.textContent = css; document.head.appendChild(st);
    pill = el('button', 'gedv-pill', 'GED'); pill.type = 'button'; pill.setAttribute('aria-label', 'Enviar ao GED');
    pill.onclick = abrir;
    bg = el('div', 'gedv-bg'); painel = el('div', 'gedv-p'); painel.setAttribute('role', 'dialog');
    bg.appendChild(painel);
    bg.addEventListener('click', function (e) { if (e.target === bg) fechar(); });
    document.body.appendChild(pill); document.body.appendChild(bg);
  }
  function abrir() { montar(); bg.classList.add('on'); pintar(); atualizarSituacao(); conferirLigacao(); }

  /* 1.10.3: o GED pode ter desligado este celular (ou a ligação venceu). Sem conferir, o celular continuava
     mostrando "Ligado como…" e não oferecia o campo do código para ligar de novo. */
  var conferindo = false;
  function conferirLigacao() {
    var l = ligacao();
    if (!l || conferindo || navigator.onLine === false) return;
    conferindo = true;
    chamar('GET', '/api/celular/estado', undefined, l.chave).then(function (j) {
      var atual = lsGet(K_LIG, null);
      if (atual && atual.chave === l.chave) {
        atual.usuario = j.usuario || atual.usuario; atual.expira_em = j.expira_em || atual.expira_em;
        atual.servidor = j.servidor || atual.servidor; lsSet(K_LIG, atual);
      }
    }).catch(function (e) {
      if (e.status === 401) {
        var atual = lsGet(K_LIG, null);
        if (atual && atual.chave === l.chave) lsSet(K_LIG, null);
        aviso('Este celular foi desligado no GED (ou a ligação venceu). Para voltar a enviar, gere um código novo na Caixa de entrada e digite abaixo.');
      }
    }).then(function () { conferindo = false; pintar(); });
  }
  function fechar() { if (bg) bg.classList.remove('on'); msgTxt = ''; }
  function pintar() {
    if (!pill) return;
    fila().then(function (itens) {
      pill.innerHTML = 'GED' + (itens.length ? '<b>' + itens.length + '</b>' : '');
      if (!bg.classList.contains('on')) return;
      var l = ligacao(), env = lsGet(K_ENV, []), h = '<h2>Enviar ao GED</h2>';
      h += '<div class="gedv-msg' + (msgOk ? ' ok' : '') + '" style="display:' + (msgTxt ? 'block' : 'none') + '">' + esc(msgTxt) + '</div>';
      if (l) {
        h += '<p>Ligado como <b>' + esc(l.usuario) + '</b>' + (l.servidor ? ' no GED de ' + esc(l.servidor) : '') + '.' +
          (l.expira_em ? ' <span class="gedv-n">Vale até ' + dia(l.expira_em * 1000) + '.</span>' : '') + '</p>';
      } else {
        h += '<p>Este celular ainda <b>não está ligado</b> ao GED. No GED (computador), abra <b>Caixa de entrada → Gerar código</b> e digite aqui:</p>' +
          '<input class="gedv-in" id="gedvCod" maxlength="9" autocomplete="off" autocapitalize="characters" placeholder="XXXX-XXXX"/>' +
          '<button type="button" class="gedv-b" id="gedvLigar">Ligar ao GED</button>' +
          '<p class="gedv-n">A ligação só serve para enviar relatórios. Precisa de internet só neste momento.</p>';
      }
      h += '<h3>Esperando para enviar (' + itens.length + ')</h3>';
      if (itens.length) {
        h += itens.map(function (it) {
          return '<div class="gedv-it"><div><b>' + esc(it.nome) + '</b><small>' + (it.tipo === 'rft' ? 'Treinamento' : 'Inspeção') + ' · ' + dia(it.criado) +
            ' · ' + kb(it.pdf ? it.pdf.byteLength : 0) + '</small>' + (it.erro ? '<small class="gedv-e">' + esc(it.erro) + '</small>' : '') +
            '</div><button type="button" class="x" data-gedv-tira="' + it.id + '" aria-label="Tirar da fila">✕</button></div>';
        }).join('');
        h += l ? '<button type="button" class="gedv-b" id="gedvEnviar"' + (enviando ? ' disabled' : '') + '>' + (enviando ? 'Enviando…' : 'Enviar agora') + '</button>'
          : '<p class="gedv-n">Ligue o celular ao GED para enviar. Os relatórios continuam guardados aqui.</p>';
      } else {
        h += '<p class="gedv-n">Nada na fila. Depois de gerar o PDF, toque em <b>Enviar ao GED</b>.</p>';
      }
      if (env.length) {
        h += '<h3>Enviados</h3>' + env.slice(0, 8).map(function (e) {
          var st = e.status === 'aprovado' ? 'aprovado' : e.status === 'recusado' ? 'recusado' : 'pendente';
          return '<div class="gedv-it"><div><b>' + esc(e.nome || e.numero) + '</b><small>' + dia(e.quando) +
            (e.resultado ? ' · ' + esc(e.resultado) : '') + (e.motivo ? ' · ' + esc(e.motivo) : '') + '</small></div>' +
            '<span class="gedv-s ' + st + '">' + (st === 'pendente' ? 'aguardando conferência' : st) + '</span></div>';
        }).join('');
      }
      if (l) h += '<button type="button" class="gedv-b lnk" id="gedvDesligar">Desligar este celular do GED</button>';
      h += '<button type="button" class="gedv-b sec" id="gedvFechar">Fechar</button>';
      painel.innerHTML = h;
      var q = function (id) { return painel.querySelector('#' + id); };
      if (q('gedvFechar')) q('gedvFechar').onclick = fechar;
      if (q('gedvEnviar')) q('gedvEnviar').onclick = function () { msgTxt = ''; enviarTudo(false); };
      if (q('gedvDesligar')) q('gedvDesligar').onclick = function () {
        if (confirm('Desligar este celular do GED? Para enviar de novo, será preciso um código novo.')) { desligar(); aviso('Celular desligado do GED.'); }
      };
      if (q('gedvLigar')) {
        var inp = q('gedvCod');
        if (abrir.codigo) { inp.value = abrir.codigo; abrir.codigo = ''; }
        q('gedvLigar').onclick = function () {
          var b = this, c = inp.value.trim();
          if (c.replace(/[^A-Za-z0-9]/g, '').length !== 8) { aviso('O código tem 8 letras e números (ex.: K7PQ-4XRT).'); return; }
          if (navigator.onLine === false) { aviso('Para ligar, o celular precisa de internet só agora.'); return; }
          b.disabled = true; b.textContent = 'Ligando…';
          ligar(c).then(function (j) { aviso('Pronto! Celular ligado ao GED como ' + j.usuario + '.', true); enviarTudo(true); })
            .catch(function (e) { b.disabled = false; aviso(e.message || 'Não foi possível ligar. Confira a internet.'); });
        };
      }
      painel.querySelectorAll('[data-gedv-tira]').forEach(function (b) {
        b.onclick = function () {
          if (!confirm('Tirar este relatório da fila? Ele NÃO será enviado ao GED (o PDF continua onde você salvou).')) return;
          filaTira(+b.getAttribute('data-gedv-tira')).then(pintar);
        };
      });
    }).catch(function () { pill.innerHTML = 'GED'; });
  }

  function iniciar() {
    montar();
    var m = /[#&]ligar=([A-Za-z0-9-]{8,9})/.exec(location.hash || '');
    if (m) {
      abrir.codigo = decodeURIComponent(m[1]);
      if (ligacao()) desligar();   /* 1.10.3: veio com código novo: ele substitui a ligação antiga */
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
      abrir();
    } else {
      pintar();
    }
    setTimeout(function () { fila().then(function (l) { if (l.length) enviarTudo(true); else atualizarSituacao(); }).catch(function () {}); }, 1500);
    window.addEventListener('online', function () { conferirLigacao(); enviarTudo(true); });
    if (!m) conferirLigacao();
  }
  /* 1.13.0: outras páginas do modo campo (Melhorias) falam com o GED com a chave deste celular */
  function api(metodo, rota, corpo) {
    var l = ligacao();
    if (!l) { var e0 = new Error('Este celular não está ligado ao GED'); e0.status = 401; e0.religar = true; return Promise.reject(e0); }
    return chamar(metodo, rota, corpo, l.chave).catch(function (e) {
      if (e.status === 401) { var at = lsGet(K_LIG, null); if (at && at.chave === l.chave) lsSet(K_LIG, null); pintar(); }
      throw e;
    });
  }
  function apiBlob(rota) {
    var l = ligacao();
    if (!l) return Promise.reject(new Error('Este celular não está ligado ao GED'));
    return servidor().then(function (base) {
      return fetch(base + rota, { headers: { 'Authorization': 'Bearer ' + l.chave }, mode: 'cors', credentials: 'omit', cache: 'no-store' });
    }).then(function (r) { if (!r.ok) throw new Error('Erro ' + r.status); return r.blob(); });
  }
  window.GEDEnvio = { guardar: guardar, abrir: abrir, enviar: enviarTudo, ligado: function () { return !!ligacao(); },
    usuario: function () { var l = ligacao(); return l ? l.usuario : ''; }, api: api, apiBlob: apiBlob };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

/* GED SST 1.13.0 — Melhorias no modo campo (concluir pelo celular, também sem internet).
   - Com sinal: baixa a lista de melhorias abertas do GED (e uma miniatura da foto de cada item) e guarda no celular.
   - Sem sinal: mostra a lista guardada. "Concluir" pede a foto do depois e guarda a conclusão numa fila.
   - Quando a internet volta (ou ao abrir a página), a fila vai para o GED: lá a melhoria fica "aguardando validação"
     do Gestor SST, igual a quem conclui pelo computador. */
(function () {
  'use strict';
  var okMsg = { t: '', ate: 0 };
  var DBN = 'ged-melhorias', dbp = null, D = { itens: [], quando: 0 }, FILA = [], atual = null, fotoUrl = '', enviando = false;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function quando(ts) { if (!ts) return ''; var d = new Date(ts); return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); }
  function online() { return navigator.onLine !== false; }
  function G() { return window.GEDEnvio; }

  /* ---------------- IndexedDB: lista guardada + fila de conclusões ---------------- */
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, no) {
      var r = indexedDB.open(DBN, 1);
      r.onupgradeneeded = function () {
        r.result.createObjectStore('lista');
        r.result.createObjectStore('fila', { keyPath: 'fid', autoIncrement: true });
      };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { no(r.error); };
    });
    return dbp;
  }
  function tx(store, modo, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, no) {
        var t = d.transaction(store, modo), out = fn(t.objectStore(store));
        t.oncomplete = function () { ok(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { no(t.error); };
        t.onabort = function () { no(t.error || new Error('Sem espaço no celular')); };
      });
    });
  }
  function lerLista() { return tx('lista', 'readonly', function (s) { return s.get('atual'); }).then(function (v) { return v || { itens: [], quando: 0 }; }); }
  function gravarLista(v) { return tx('lista', 'readwrite', function (s) { return s.put(v, 'atual'); }); }
  function lerFila() { return tx('fila', 'readonly', function (s) { return s.getAll(); }).then(function (l) { return l || []; }); }
  function porFila(it) { return tx('fila', 'readwrite', function (s) { return s.put(it); }); }
  function tiraFila(fid) { return tx('fila', 'readwrite', function (s) { return s.delete(fid); }); }

  /* ---------------- imagens ---------------- */
  function reduzir(src, max, q) {
    return new Promise(function (ok, no) {
      var url = typeof src === 'string' ? src : URL.createObjectURL(src), im = new Image();
      im.onload = function () {
        var k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
        cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        if (typeof src !== 'string') URL.revokeObjectURL(url);
        ok(cv.toDataURL('image/jpeg', q || 0.85));
      };
      im.onerror = function () { if (typeof src !== 'string') URL.revokeObjectURL(url); no(new Error('Não consegui abrir essa imagem')); };
      im.src = url;
    });
  }

  /* ---------------- GED ---------------- */
  function chaveItem(a) { return a.id + ':' + a.idx + ':' + a.oque; }
  function atualizar() {
    if (!online() || !G() || !G().ligado()) { pintar(); return Promise.resolve(); }
    if (okMsg.ate <= Date.now()) status('Atualizando a lista do GED…');
    return G().api('GET', '/api/celular/acoes').then(function (j) {
      var antigas = {};
      (D.itens || []).forEach(function (a) { if (a.foto && a.thumb) antigas[a.foto] = a.thumb; });
      var itens = j.itens || [];
      itens.forEach(function (a) { if (a.foto && antigas[a.foto]) a.thumb = antigas[a.foto]; });
      D = { itens: itens, quando: Date.now(), usuario: j.usuario };
      return gravarLista(D).then(function () {
        pintar();
        var faltam = itens.filter(function (a) { return a.foto && !a.thumb; }), seq = Promise.resolve();
        faltam.forEach(function (a) {   /* miniaturas para ver sem sinal */
          seq = seq.then(function () {
            return G().apiBlob('/api/celular/foto?id=' + encodeURIComponent(a.foto)).then(function (b) { return reduzir(b, 360, 0.75); })
              .then(function (t) { a.thumb = t; }).catch(function () {});
          });
        });
        return seq.then(function () { return gravarLista(D); }).then(pintar);
      });
    }).then(function () { status(''); }).catch(function (e) {
      status(e.status === 401 ? 'Este celular não está ligado ao GED. Toque em GED (canto de baixo) e ligue com o código.' :
        'Não consegui falar com o GED agora (' + (e.message || 'sem conexão') + '). Mostrando a lista guardada.');
    });
  }
  function enviarFila() {
    if (enviando || !online() || !G() || !G().ligado()) return Promise.resolve();
    enviando = true;
    var ok = 0;
    return lerFila().then(function (l) {
      var seq = Promise.resolve();
      l.forEach(function (it) {
        if (it.falhou) return;
        seq = seq.then(function () {
          return G().api('POST', '/api/celular/concluir', { id: it.id, idx: it.idx, oque: it.oque, foto: it.foto, obs: it.obs }).then(function () {
            ok++; return tiraFila(it.fid);
          }).catch(function (e) {
            if (!e.status) { it.erro = 'Sem conexão com o GED: tenta de novo quando tiver sinal.'; return porFila(it).then(function () { throw e; }); }
            if (/já foi concluída/i.test(e.message || '')) { ok++; return tiraFila(it.fid); }   /* já estava lá (envio repetido) */
            it.erro = e.message || ('Erro ' + e.status); it.falhou = e.status !== 401; return porFila(it);
          });
        });
      });
      return seq;
    }).catch(function () {}).then(function () {
      enviando = false;
      if (ok) { status(ok + (ok === 1 ? ' melhoria concluída enviada' : ' melhorias concluídas enviadas') + ' ao GED. O Gestor SST vai validar.', 'ok'); return atualizar(); }
      pintar();
    });
  }

  /* ---------------- tela ---------------- */
  function status(t, cls) {
    var el = $('st');
    if (cls === 'ok') okMsg = { t: t, ate: Date.now() + 20000 };
    if (!t && okMsg.ate > Date.now()) { t = okMsg.t; cls = 'ok'; }
    if (!t && !online()) { t = 'Sem internet agora: dá para concluir normalmente, a conclusão vai quando o sinal voltar.'; cls = 'off'; }
    if (!t && D.quando) t = 'Lista atualizada em ' + quando(D.quando) + '.';
    el.textContent = t || ''; el.className = 'st' + (cls ? ' ' + cls : '');
  }
  function pintar() {
    return lerFila().then(function (fila) {
      FILA = fila;
      var naFila = {}; fila.forEach(function (f) { naFila[f.chave] = f; });
      $('fila').innerHTML = fila.length ? '<h2>Esperando enviar ao GED (' + fila.length + ')</h2>' + fila.map(function (f) {
        return '<div class="q"><b>' + esc(f.oque || 'Melhoria') + '</b><div class="m">' + esc(f.item) + ' · ' + esc(f.codigo) + ' · concluída em ' + quando(f.criado) + '</div>' +
          (f.erro ? '<div class="e">' + esc(f.erro) + '</div>' : '') +
          (f.falhou ? '<button type="button" class="bt sec" style="margin-top:6px" data-tira="' + f.fid + '">Tirar da fila</button>' : '') + '</div>';
      }).join('') + (online() && G() && G().ligado() ? '<button type="button" class="bt" id="bEnv" style="margin:6px 0 4px">Enviar agora</button>' : '') : '';
      var q = norm($('q').value);
      var L = (D.itens || []).filter(function (a) {
        return !naFila[chaveItem(a)] && (!q || norm([a.oque, a.item, a.codigo, a.obra, a.local, a.responsavel, a.comentario].join(' ')).indexOf(q) >= 0);
      });
      var ligado = G() && G().ligado();
      $('lista').innerHTML = L.length ? '<h2>Para fazer (' + L.length + ')</h2>' + L.map(function (a, i) {
        return '<div class="it' + (a.vencida ? ' venc' : '') + '"><div class="th">' + (a.thumb ? '<img src="' + a.thumb + '" alt="">' : (a.foto ? 'foto' : 'sem foto')) + '</div>' +
          '<div><h3>' + (a.oque ? esc(a.oque) : '<span class="v">Melhoria sem descrição</span>') + '</h3>' +
          '<div class="m">' + esc(a.item) + (a.comentario ? ' · <i>' + esc(a.comentario) + '</i>' : '') + '</div>' +
          '<div class="m"><span class="chip ' + esc(a.prio) + '">' + esc(a.prio) + '</span> ' + (a.vencida ? '<span class="chip atr">atrasada</span> ' : '') +
            (a.prazo_br ? 'prazo ' + esc(a.prazo_br) + ' · ' : '') + (a.responsavel ? esc(a.responsavel) + ' · ' : '') + esc(a.codigo) + (a.obra ? ' · ' + esc(a.obra) : '') + '</div>' +
          (a.devolvida ? '<div class="dev"><b>Devolvida:</b> ' + esc(a.devolvida.motivo) + '</div>' : '') + '</div>' +
          '<button type="button" class="bt" data-c="' + i + '">Concluir</button></div>';
      }).join('') : '<div class="empty">' + (!ligado && !(D.itens || []).length ? 'Ligue este celular ao GED (toque em <b>GED</b>, no canto de baixo) para ver as melhorias.' :
        (D.itens || []).length ? (q ? 'Nada com esse filtro.' : 'Tudo concluído por aqui. 👍') : (D.quando ? 'Nenhuma melhoria aberta no GED. 👍' : 'Abra esta página uma vez com internet para baixar a lista.')) + '</div>';
      document.querySelectorAll('[data-c]').forEach(function (b) { b.onclick = function () { abrir(L[+b.getAttribute('data-c')]); }; });
      document.querySelectorAll('[data-tira]').forEach(function (b) {
        b.onclick = function () { if (confirm('Tirar esta conclusão da fila? Ela não será enviada ao GED.')) tiraFila(+b.getAttribute('data-tira')).then(pintar); };
      });
      if ($('bEnv')) $('bEnv').onclick = function () { enviarFila(); };
      if ($('st').className.indexOf('off') < 0 || online()) status('');
    });
  }
  function abrir(a) {
    atual = a; fotoUrl = '';
    $('dInfo').innerHTML = '<b>' + esc(a.oque || 'Melhoria sem descrição') + '</b><br>' + esc(a.item) + ' · ' + esc(a.codigo);
    $('dPick').className = 'pick'; $('dPick').innerHTML = '📷 Tirar ou escolher a foto';
    $('dObs').value = ''; $('dMsg').textContent = ''; $('dOk').disabled = true; $('dFile').value = '';
    $('ov').classList.add('on');
  }
  function fechar() { $('ov').classList.remove('on'); atual = null; }
  $('dPick').onclick = function () { $('dFile').click(); };
  $('dFile').onchange = function (e) {
    var f = e.target.files && e.target.files[0]; if (!f) return;
    reduzir(f, 1600, 0.85).then(function (u) {
      fotoUrl = u; $('dPick').className = 'pick tem'; $('dPick').innerHTML = '<img src="' + u + '" alt="Foto do depois"><div class="m">Toque para trocar</div>';
      $('dOk').disabled = false;
    }).catch(function (err) { $('dMsg').textContent = err.message; });
  };
  $('dNo').onclick = fechar;
  $('dOk').onclick = function () {
    if (!atual || !fotoUrl) return;
    var a = atual;
    porFila({ chave: chaveItem(a), id: a.id, idx: a.idx, oque: a.oque || '', item: a.item, codigo: a.codigo, foto: fotoUrl,
              obs: $('dObs').value, criado: Date.now(), erro: '' })
      .then(function () {
        fechar();
        status(online() ? 'Enviando ao GED…' : 'Guardado no celular. Vai para o GED quando o sinal voltar.', online() ? '' : 'off');
        return pintar().then(enviarFila);
      }).catch(function (err) { $('dMsg').textContent = 'Não consegui guardar: ' + (err && err.message || 'sem espaço no celular'); });
  };
  $('q').addEventListener('input', pintar);
  window.addEventListener('online', function () { enviarFila().then(atualizar); });
  window.addEventListener('offline', function () { status(''); });

  lerLista().then(function (v) { D = v; return pintar(); }).then(function () { return enviarFila(); }).then(atualizar).catch(function () { pintar(); });
  window.GEDMelhorias = { atualizar: atualizar, enviar: enviarFila };
})();

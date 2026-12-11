/* GED SST 1.9.1 — modo campo: o editor do GED (Inspeção ou RFT) no endereço fixo, sem sinal.
   Põe o botão "Enviar ao GED" na tela "PDF pronto" e guarda o rascunho do RFT no aparelho. */
(function () {
  'use strict';
  var TIPO = window.GED_CAMPO_TIPO === 'rft' ? 'rft' : 'inspecao';

  /* foto do RFT no modo campo: está no <img> do quadro (data:image/...) */
  window.__gedFotoCampo = function (slot) {
    var im = slot && slot.querySelector('[data-role="preview"]');
    var s = (im && im.getAttribute('src')) || '';
    return s.indexOf('data:image/') === 0 ? s : '';
  };

  function aviso(t) {
    if (typeof window.showToast === 'function') { window.showToast(t); return; }
    alert(t);
  }

  function enviar(e) {
    e.preventDefault();
    if (!window.GEDEnvio || !window.__lastPdfBlob) { aviso('Gere o PDF primeiro.'); return; }
    var d;
    try { d = window.__gedColeta(); } catch (err) { aviso('Não consegui ler o formulário: ' + err.message); return; }
    var fechar = document.getElementById('btnClosePdfSheet');
    if (fechar) fechar.click();
    window.GEDEnvio.guardar({ tipo: TIPO, pdf: window.__lastPdfBlob, nome: window.__lastPdfName || (TIPO + '.pdf'), dados: d })
      .then(function () { if (TIPO === 'rft') rascunho.limpar(); })
      .catch(function (err) { aviso(err.message || 'Não foi possível guardar o relatório.'); });
  }

  function botao() {
    var box = document.querySelector('#pdfReadySheet .pdf-ready-actions');
    if (!box || document.getElementById('btnEnviarGed')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'btnEnviarGed'; b.className = 'btn btn-primary btn-block';
    b.textContent = 'Enviar ao GED';
    b.addEventListener('click', enviar);
    box.insertBefore(b, box.firstChild);
    var share = document.getElementById('btnSharePdf');
    if (share) { share.classList.remove('btn-primary'); share.classList.add('btn-secondary'); }
  }

  /* RFT: o editor do sistema guarda no servidor; no campo, o rascunho fica neste aparelho (IndexedDB) */
  var rascunho = {
    db: null,
    abrir: function () {
      if (this.db) return this.db;
      this.db = new Promise(function (ok, no) {
        var r = indexedDB.open('ged-campo-rft', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('r'); };
        r.onsuccess = function () { ok(r.result); };
        r.onerror = function () { no(r.error); };
      });
      return this.db;
    },
    op: function (modo, fn) {
      return this.abrir().then(function (db) {
        return new Promise(function (ok, no) {
          var t = db.transaction('r', modo), q = fn(t.objectStore('r'));
          t.oncomplete = function () { ok(q && q.result); };
          t.onerror = function () { no(t.error); };
        });
      });
    },
    salvar: function () {
      try { var d = window.__gedColeta(); } catch (e) { return; }
      var tem = d.empresa || d.local || d.participantes || d.introducao || (d.slots || []).some(function (s) { return s.foto || s.descricao; });
      if (tem) this.op('readwrite', function (st) { return st.put({ d: d, em: Date.now() }, 'atual'); }).catch(function () {});
    },
    limpar: function () { this.op('readwrite', function (st) { return st.delete('atual'); }).catch(function () {}); },
    restaurar: function () {
      var self = this;
      return this.op('readonly', function (st) { return st.get('atual'); }).then(function (r) {
        if (!r || !r.d) return;
        var quando = new Date(r.em).toLocaleString('pt-BR');
        if (!confirm('Há um relatório de treinamento não enviado, de ' + quando + '. Continuar nele?')) {
          if (confirm('Apagar esse rascunho?')) self.limpar();
          return;
        }
        var d = JSON.parse(JSON.stringify(r.d)), fotos = (d.slots || []).map(function (s) { var f = s.foto; s.foto = ''; return f; });
        window.__gedRestaura(d);
        var slots = document.querySelectorAll('#slotsContainer .slot');
        fotos.forEach(function (f, i) { if (f && slots[i]) window.__gedFoto(slots[i], f); });
      }).catch(function () {});
    }
  };

  function iniciar() {
    botao();
    if (TIPO === 'rft' && window.__gedColeta && window.indexedDB) {
      setTimeout(function () { rascunho.restaurar(); }, 400);
      var t = null;
      var marca = function () { clearTimeout(t); t = setTimeout(function () { rascunho.salvar(); }, 1500); };
      document.addEventListener('input', marca, true);
      document.addEventListener('change', marca, true);
      document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') rascunho.salvar(); });
    }
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();

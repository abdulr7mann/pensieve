/* PENSIEVE handbook — local app JS (no external services) */
(function () {
  'use strict';
  window.__errors = [];
  window.onerror = function (m) { window.__errors.push(String(m)); };

  /* Mermaid init (local UMD build) — only when diagrams exist; restore title
     (mermaid 10.9.x prepends a horse emoji to document.title on initialize) */
  if (window.mermaid && document.querySelector('.mermaid')) {
    var __title = document.title;
    mermaid.initialize({
      startOnLoad: false, theme: 'base', securityLevel: 'loose',
      themeVariables: {
        primaryColor: '#eef2ff', primaryBorderColor: '#4338ca', primaryTextColor: '#0f172a',
        lineColor: '#64748b', secondaryColor: '#f1f5f9', tertiaryColor: '#f8fafc',
        fontSize: '13px', fontFamily: '-apple-system,Segoe UI,Roboto,sans-serif'
      },
      flowchart: { curve: 'basis', htmlLabels: true, useMaxWidth: true },
      sequence: { useMaxWidth: true }, state: { useMaxWidth: true }
    });
    document.title = __title;
    var run = mermaid.run({ querySelector: '.mermaid' });
    if (run && run.then) run.then(function () { document.title = __title; }, function () {});
  }
  /* belt-and-braces: strip the mermaid horse if it ever appears */
  var __t0 = document.title;
  setTimeout(function () { if (document.title.indexOf('\uD83D\uDC34') === 0) document.title = __t0; }, 1500);

  /* Diagram zoom overlay */
  var overlay = document.getElementById('overlay');
  if (overlay) {
    var ovbody = document.getElementById('ovbody');
    document.addEventListener('click', function (e) {
      var btn = e.target.closest('.dbtn');
      if (btn && overlay && !overlay.hidden === true) { /* fallthrough */ }
      if (btn) {
        var fig = btn.closest('figure.diagram');
        var src = fig && fig.querySelector('.mermaid');
        if (src) {
          ovbody.innerHTML = '';
          var clone = src.cloneNode(true);
          clone.querySelectorAll('svg').forEach(function (s) { s.removeAttribute('style'); s.style.maxWidth = 'none'; });
          ovbody.appendChild(clone);
          overlay.hidden = false;
          document.body.style.overflow = 'hidden';
          var scale = 1;
          clone.onwheel = function (ev) {
            ev.preventDefault();
            scale = Math.min(4, Math.max(0.4, scale + (ev.deltaY < 0 ? 0.12 : -0.12)));
            clone.style.transform = 'scale(' + scale + ')';
          };
        }
      }
    });
    var close = document.getElementById('ovclose');
    if (close) close.addEventListener('click', function () { overlay.hidden = true; document.body.style.overflow = ''; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && overlay && !overlay.hidden) { overlay.hidden = true; document.body.style.overflow = ''; } });
  }

  /* TOC toggle (mobile) */
  var tocb = document.getElementById('tocbtn'), toc = document.getElementById('toc');
  if (tocb && toc) tocb.addEventListener('click', function () { toc.classList.toggle('open'); });
  if (toc) toc.addEventListener('click', function (e) { if (e.target.tagName === 'A' && innerWidth <= 1000) toc.classList.remove('open'); });

  /* In-document search: live match list + highlight + Enter-to-jump */
  var q = document.getElementById('q');
  var count = document.getElementById('qcount');
  var content = document.getElementById('content') || document.getElementById('main');
  if (!q || !content) return;
  var sections = Array.prototype.slice.call(content.querySelectorAll('h2[id],h3[id]')).map(function (h) {
    var el = h.nextElementSibling, buf = [h];
    while (el && !/^H[23]$/.test(el.tagName)) { buf.push(el); el = el.nextElementSibling; }
    return { id: h.id, title: h.textContent.trim(), text: buf.map(function (n) { return n.textContent; }).join(' ').toLowerCase(), nodes: buf };
  });
  var baseHTML = null;
  function clearMarks() {
    if (baseHTML) { content.innerHTML = baseHTML; baseHTML = null; }
  }
  q.addEventListener('input', function () {
    var v = q.value.trim().toLowerCase();
    if (v.length < 2) { count.textContent = ''; clearMarks(); return; }
    if (!baseHTML) baseHTML = content.innerHTML;
    var hits = sections.filter(function (s) { return s.text.indexOf(v) !== -1; });
    count.textContent = hits.length + ' section' + (hits.length === 1 ? '' : 's');
    /* highlight occurrences */
    var rx = new RegExp('(' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
    var walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, null);
    var nodes = [], n;
    while ((n = walker.nextNode())) { if (n.nodeValue.length < 4000 && rx.test(n.nodeValue)) nodes.push(n); }
    nodes.slice(0, 200).forEach(function (tn) {
      var sp = document.createElement('span');
      sp.innerHTML = tn.nodeValue.replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }).replace(rx, '<mark>$1</mark>');
      tn.parentNode.replaceChild(sp, tn);
    });
    q.hits = hits;
  });
  q.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && q.hits && q.hits.length) {
      location.hash = '#' + q.hits[0].id;
    }
  });
})();

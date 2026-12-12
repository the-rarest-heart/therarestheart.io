/**
 * Gerdie's eyes follow you.
 *
 *   TRHEyes.follow(box, { src, viewBox, reach, label, scrollLook })
 *
 * Fetches his SVG, puts it inline in `box` (replacing the <img> there) so the
 * pupils can move, and points them at the pointer. `viewBox` crops him (the
 * dock shows only his head). Under reduced motion, or if anything fails, the
 * plain image stays and he simply looks ahead.
 */
(function () {
  'use strict';

  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var watchers = [];
  var target = null, frame = 0;

  function look() {
    frame = 0;
    if (!target) return;
    watchers.forEach(function (w) {
      var box = w.svg.getBoundingClientRect();
      if (!box.width) return;
      var cx = box.left + box.width * 0.5;
      var cy = box.top + box.height * w.eyeY;
      var dx = target.x - cx, dy = target.y - cy;
      var dist = Math.sqrt(dx * dx + dy * dy) || 1;
      var pull = Math.min(1, dist / 260);
      var sx = dx / dist * w.reach * pull;
      var sy = dy / dist * w.reach * pull;
      w.movers.forEach(function (m, i) {
        var ctm = m.parentNode.getScreenCTM && m.parentNode.getScreenCTM();
        if (!ctm) return;
        var det = ctm.a * ctm.d - ctm.b * ctm.c || 1;
        var lx = (ctm.d * sx - ctm.c * sy) / det;
        var ly = (-ctm.b * sx + ctm.a * sy) / det;
        m.setAttribute('transform', 'translate(' + lx.toFixed(2) + ' ' + ly.toFixed(2) + ') ' + w.base[i]);
      });
    });
  }

  function aim(x, y) {
    target = { x: x, y: y };
    if (!frame) frame = requestAnimationFrame(look);
  }

  var listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    window.addEventListener('pointermove', function (e) { aim(e.clientX, e.clientY); }, { passive: true });
    window.addEventListener('pointerdown', function (e) { aim(e.clientX, e.clientY); }, { passive: true });
    window.addEventListener('scroll', function () {
      if (window.matchMedia('(hover: hover)').matches) return;
      if (!watchers.some(function (w) { return w.scrollLook; })) return;
      aim(window.innerWidth / 2, window.innerHeight * 0.9);
    }, { passive: true });
  }

  function follow(box, opts) {
    opts = opts || {};
    if (!box || still || !window.fetch || !window.DOMParser) return;
    var img = box.querySelector('img');
    var src = opts.src || (img && img.getAttribute('src'));
    if (!src) return;
    fetch(src)
      .then(function (r) { if (!r.ok) throw new Error(); return r.text(); })
      .then(function (txt) {
        var svg = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement;
        if (!svg || svg.nodeName.toLowerCase() !== 'svg') return;
        svg = document.importNode(svg, true);
        var label = opts.label != null ? opts.label : (img ? img.getAttribute('alt') : '');
        if (label) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label); }
        else svg.setAttribute('aria-hidden', 'true');
        if (opts.viewBox) svg.setAttribute('viewBox', opts.viewBox);
        if (opts.className) svg.setAttribute('class', opts.className);
        svg.removeAttribute('width');
        svg.removeAttribute('height');
        if (img) img.replaceWith(svg); else box.appendChild(svg);
        var movers = Array.prototype.slice.call(svg.querySelectorAll('.pupil, .glint'));
        watchers.push({
          svg: svg,
          movers: movers,
          base: movers.map(function (m) { return m.getAttribute('transform') || ''; }),
          reach: opts.reach || 6,
          eyeY: opts.eyeY || 0.22,
          scrollLook: !!opts.scrollLook,
        });
        listen();
      })
      .catch(function () { /* the plain image stays */ });
  }

  window.TRHEyes = { follow: follow };
})();

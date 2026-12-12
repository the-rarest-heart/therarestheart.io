/**
 * The desk: the homepage's notes as real things you handle.
 *
 *   Writing   a stack of paper     the top page turns over from the side
 *   Research  a spiral notepad     each page flips up over the rings
 *   Builds    a blueprint          it rolls up and unrolls the next sheet
 *   Commons   a sticky note wall   notes drop on, answers pile on top
 *   Weekly    a folded letter      it unfolds when it comes into view
 *
 * Every object is built from plain links and text, so search engines, screen
 * readers and copy and paste see ordinary content. The motion is layered on
 * top. With reduced motion asked for, nothing moves: the sheets turn without
 * animating, the letter is open, the stickies are already on the wall.
 */
(function () {
  'use strict';

  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var MAX = 5;

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else if (k === 'style') n.setAttribute('style', attrs[k]);
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c == null) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }

  function api(path) {
    return fetch('/api' + path).then(function (res) {
      if (!res.ok) throw new Error('Could not load that.');
      return res.json();
    });
  }

  function when(iso, long) {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString(undefined, long
      ? { month: 'long', day: 'numeric', year: 'numeric' }
      : { month: 'short', day: 'numeric' });
  }

  function noteHref(n) { return 'note.html?n=' + encodeURIComponent(n.slug); }

  function ready(box) {
    box.innerHTML = '';
    box.removeAttribute('aria-busy');
    box.classList.add('is-live');
  }

  /* Run once, the first time a thing is mostly on screen. */
  function onSight(node, fn, threshold) {
    if (still || !('IntersectionObserver' in window)) { fn(); return; }
    var io = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      io.disconnect();
      fn();
    }, { threshold: threshold || 0.35 });
    io.observe(node);
  }

  /* Swipe left or up for next, right or down for back. Taps are left alone
     so the links on each sheet still work. */
  function swipe(node, axis, next, prev) {
    var x0 = null, y0 = null;
    node.addEventListener('pointerdown', function (e) { x0 = e.clientX; y0 = e.clientY; });
    node.addEventListener('pointerup', function (e) {
      if (x0 === null) return;
      var dx = e.clientX - x0, dy = e.clientY - y0;
      x0 = y0 = null;
      var d = axis === 'y' ? dy : dx;
      var other = axis === 'y' ? dx : dy;
      if (Math.abs(d) < 40 || Math.abs(d) < Math.abs(other)) return;
      if (d < 0) next(); else prev();
    });
  }

  /* Back, "Page 1 of 4", Next. The count is announced politely. */
  function controls(box, noun, nextLabel) {
    var back = el('button', { class: 'desk__btn', type: 'button', text: 'Back' });
    var count = el('span', { class: 'desk__count', 'aria-live': 'polite' });
    var next = el('button', { class: 'desk__btn desk__btn--go', type: 'button', text: nextLabel });
    box.appendChild(el('div', { class: 'desk__controls' }, [back, count, next]));
    return {
      back: back, next: next,
      set: function (i, n) { count.textContent = noun + ' ' + (i + 1) + ' of ' + n; },
    };
  }

  /* ── a pile you turn through: the paper stack and the notepad ─────────
     Sheets keep their DOM order; --pos says where each sits in the pile
     (0 is on top). Turning plays the leave animation on the top sheet, then
     sends it to the bottom. Going back plays it in reverse on the bottom
     sheet as it comes up to the top. */
  function pile(box, sheets, opts) {
    var holder = el('div', { class: opts.cls + '__pile' });
    sheets.forEach(function (s) { holder.appendChild(s); });
    if (opts.before) box.appendChild(opts.before);
    box.appendChild(holder);
    var ctl = controls(box, opts.noun, opts.nextLabel);

    var order = sheets.map(function (_, i) { return i; });
    var busy = false;
    var n = sheets.length;

    function place() {
      order.forEach(function (sheetIdx, pos) {
        var s = sheets[sheetIdx];
        s.style.setProperty('--pos', pos);
        s.style.zIndex = String(n - pos);
        s.setAttribute('aria-hidden', pos === 0 ? 'false' : 'true');
        Array.prototype.forEach.call(s.querySelectorAll('a,button'), function (a) {
          a.tabIndex = pos === 0 ? 0 : -1;
        });
      });
      ctl.set(order[0], n);
    }

    function go(dir) {
      if (busy || n < 2) return;
      if (still) {
        if (dir > 0) order.push(order.shift()); else order.unshift(order.pop());
        place();
        return;
      }
      busy = true;
      if (dir > 0) {
        var top = sheets[order[0]];
        top.classList.add('is-leaving');
        setTimeout(function () {
          order.push(order.shift());
          top.classList.remove('is-leaving');
          place();
          busy = false;
        }, opts.ms);
      } else {
        order.unshift(order.pop());
        var back = sheets[order[0]];
        place();
        back.classList.add('is-returning');
        setTimeout(function () { back.classList.remove('is-returning'); busy = false; }, opts.ms);
      }
    }

    ctl.next.addEventListener('click', function () { go(1); });
    ctl.back.addEventListener('click', function () { go(-1); });
    swipe(holder, opts.axis, function () { go(1); }, function () { go(-1); });
    place();

    /* the corner lifts once, so it reads as something you can turn */
    onSight(box, function () {
      if (still) return;
      var top = sheets[order[0]];
      top.classList.add('is-nudge');
      setTimeout(function () { top.classList.remove('is-nudge'); }, 1400);
    }, 0.6);
  }

  function endSheet(cls, title, text, href, label) {
    return el('article', { class: cls + ' ' + cls + '--end' }, [
      el('h3', { class: cls + '__title', text: title }),
      el('p', { class: cls + '__sum', text: text }),
      el('a', { class: cls + '__go', href: href, text: label }),
    ]);
  }

  /* ── Writing: a stack of paper ───────────────────────────── */

  function paperStack(box, notes) {
    ready(box);
    var tilts = [-1.6, 1.2, -0.6, 2, -2.2, 0.8];
    var sheets = notes.map(function (n, i) {
      return el('article', { class: 'sheet', style: '--tilt:' + tilts[i % tilts.length] + 'deg' }, [
        el('p', { class: 'sheet__meta', text: when(n.publishedAt, true) + ', ' + n.readMinutes + ' min read' }),
        el('h3', { class: 'sheet__title' }, [el('a', { href: noteHref(n), text: n.title })]),
        n.summary ? el('p', { class: 'sheet__sum', text: n.summary }) : null,
        el('a', { class: 'sheet__go', href: noteHref(n), text: 'Read this page' }),
      ]);
    });
    var end = endSheet('sheet', 'That’s the newest ' + notes.length + '.',
      'Every piece of writing is on the notes page, newest first.', 'notes.html?kind=write', 'See all the writing');
    end.style.setProperty('--tilt', '1deg');
    sheets.push(end);
    pile(box, sheets, { cls: 'paper-stack', noun: 'Page', nextLabel: 'Turn the page', axis: 'x', ms: 820 });
  }

  /* ── Research: a spiral notepad ──────────────────────────── */

  function notepad(box, notes) {
    ready(box);
    var rings = el('div', { class: 'notepad__rings', 'aria-hidden': 'true' });
    for (var r = 0; r < 11; r++) rings.appendChild(el('span'));

    var sheets = notes.map(function (n) {
      return el('article', { class: 'pad' }, [
        el('p', { class: 'pad__meta', text: 'Found ' + when(n.publishedAt) + ', ' + n.readMinutes + ' min read' }),
        el('h3', { class: 'pad__title' }, [el('a', { href: noteHref(n), text: n.title })]),
        n.summary ? el('p', { class: 'pad__sum', text: n.summary }) : null,
        el('p', { class: 'pad__hand', text: 'Use it this week' }),
        el('a', { class: 'pad__go', href: noteHref(n), text: 'Read the find' }),
      ]);
    });
    sheets.push(endSheet('pad', 'More finds are on the way.',
      'Something you want looked into? Ask in the Commons and it may end up on this pad.',
      'commons.html#start', 'Ask for a find'));
    pile(box, sheets, { cls: 'notepad', noun: 'Page', nextLabel: 'Flip the page', axis: 'y', ms: 760, before: rings });
  }

  /* ── Builds: a blueprint that unrolls ────────────────────── */

  function blueprint(box, notes) {
    ready(box);
    var at = 0;
    var busy = false;
    var n = notes.length;

    var title = el('h3', { class: 'bp__title' });
    var sum = el('p', { class: 'bp__sum' });
    var go = el('a', { class: 'bp__go', text: 'Open this build' });
    var cells = {
      project: el('dd'), status: el('dd'), date: el('dd'), sheet: el('dd'),
    };
    var block = el('dl', { class: 'bp__block' }, [
      el('div', {}, [el('dt', { text: 'Project' }), cells.project]),
      el('div', {}, [el('dt', { text: 'Status' }), cells.status]),
      el('div', {}, [el('dt', { text: 'Drawn' }), cells.date]),
      el('div', {}, [el('dt', { text: 'Sheet' }), cells.sheet]),
    ]);
    var sheet = el('div', { class: 'bp__sheet' }, [
      el('span', { class: 'bp__dim bp__dim--h', 'aria-hidden': 'true' }),
      el('span', { class: 'bp__dim bp__dim--v', 'aria-hidden': 'true' }),
      el('div', { class: 'bp__main', 'aria-live': 'polite' }, [title, sum, go]),
      block,
    ]);
    var roll = el('span', { class: 'bp__roll', 'aria-hidden': 'true' });
    box.appendChild(el('div', { class: 'bp' }, [sheet, roll]));
    var ctl = controls(box, 'Sheet', 'Next sheet');

    function fill() {
      var b = notes[at];
      title.textContent = b.title;
      sum.textContent = b.summary || '';
      go.setAttribute('href', noteHref(b));
      cells.project.textContent = b.title.length > 42 ? b.title.slice(0, 40).replace(/\s+\S*$/, '') + '…' : b.title;
      cells.status.textContent = b.buildState || 'Logged';
      cells.date.textContent = when(b.publishedAt, true);
      cells.sheet.textContent = (at + 1) + ' of ' + n;
      ctl.set(at, n);
    }

    function turn(dir) {
      if (busy || n < 2) return;
      if (still) { at = (at + dir + n) % n; fill(); return; }
      busy = true;
      box.classList.add('is-rolled');
      setTimeout(function () {
        at = (at + dir + n) % n;
        fill();
        box.classList.remove('is-rolled');
        setTimeout(function () { busy = false; }, 1000);
      }, 760);
    }

    ctl.next.addEventListener('click', function () { turn(1); });
    ctl.back.addEventListener('click', function () { turn(-1); });
    swipe(sheet, 'x', function () { turn(1); }, function () { turn(-1); });
    fill();

    /* it arrives rolled up and unrolls the first time you reach it */
    if (!still) {
      box.classList.add('is-rolled');
      onSight(box, function () {
        setTimeout(function () { box.classList.remove('is-rolled'); }, 150);
      }, 0.45);
    }
  }

  /* ── The Commons: a wall of sticky notes ─────────────────── */

  var COLORS = ['var(--sticky-1)', 'var(--sticky-2)', 'var(--sticky-3)', 'var(--sticky-4)', 'var(--sticky-5)', 'var(--sticky-6)'];
  var TILTS = [-3, 2.5, -1.5, 3.5, -2.5, 1.5];

  /* opts: { room, starter, blankTitle, blankFoot } */
  function stickyWall(box, threads, opts) {
    opts = opts || {};
    ready(box);
    box.classList.remove('is-dropped', 'is-settled');
    var notes = [];
    var at = 0;

    if (opts.starter) {
      box.appendChild(el('button', {
        class: 'sticky sticky--starter',
        type: 'button',
        'data-compose': '',
        'data-compose-room': opts.room || '',
        'data-compose-hint': opts.starter,
        style: '--c:#FFFFFF;--r:1.5deg;--d:0ms',
      }, [el('span', { class: 'sticky__face' }, [
        el('span', { class: 'sticky__tag sticky__tag--starter', text: 'Starter question' }),
        el('span', { class: 'sticky__title', text: opts.starter }),
        el('span', { class: 'sticky__foot', text: 'Tap to answer it with a thread' }),
      ])]));
      at = 1;
    }

    threads.forEach(function (t, j) {
      var i = j + at;
      var answers = Math.min(t.replyCount || 0, 4);
      var under = [];
      for (var k = answers; k >= 1; k--) {
        under.push(el('span', {
          class: 'sticky__answer',
          style: '--k:' + k + ';--c:' + COLORS[(i + k) % COLORS.length] + ';--r:' + (TILTS[(i + k) % TILTS.length] * 1.4) + 'deg',
          'aria-hidden': 'true',
        }));
      }
      var replies = t.replyCount === 1 ? '1 answer stuck on' : t.replyCount + ' answers stuck on';
      var note = el('a', {
        class: 'sticky' + (t.newHere ? ' sticky--pinned' : ''),
        href: 'thread.html?id=' + t.id,
        style: '--c:' + COLORS[i % COLORS.length] + ';--r:' + TILTS[i % TILTS.length] + 'deg;--d:' + (i * 140) + 'ms',
      }, under.concat([
        el('span', { class: 'sticky__face' }, [
          t.newHere ? el('span', { class: 'sticky__tag', text: 'New here' }) : null,
          el('span', { class: 'sticky__title', text: t.title }),
          el('span', { class: 'sticky__foot', text: t.replyCount ? replies : 'Be the first to answer' }),
        ]),
      ]));
      notes.push(note);
      box.appendChild(note);
    });

    var n = threads.length + at;
    var blank = el('a', {
      class: 'sticky sticky--blank',
      href: 'commons.html' + (opts.room ? '?room=' + opts.room : '') + '#start',
      style: '--r:-1deg;--d:' + (n * 140 + 200) + 'ms',
    }, [el('span', { class: 'sticky__face' }, [
      el('span', { class: 'sticky__title', text: opts.blankTitle || 'Your question goes here.' }),
      el('span', { class: 'sticky__foot', text: opts.blankFoot || 'Tap to stick one on' }),
    ])]);
    notes.push(blank);
    box.appendChild(blank);

    if (still) { box.classList.add('is-dropped', 'is-settled'); return; }
    onSight(box, function () {
      box.classList.add('is-dropped');
      /* once everything has landed, hand transform back to hover */
      setTimeout(function () { box.classList.add('is-settled'); }, n * 140 + 1900);
    }, 0.15);
  }

  window.TRHDesk = { stickyWall: stickyWall };

  /* ── Gerdie's Weekly: a letter folded in three ───────────── */

  function letter(box, issue) {
    ready(box);
    function panel(where, front) {
      return el('div', { class: 'letter__panel letter__panel--' + where }, [
        el('div', { class: 'letter__face' }, front),
        el('div', { class: 'letter__back', 'aria-hidden': 'true' }),
      ]);
    }
    box.appendChild(el('div', { class: 'letter__paper' }, [
      panel('top', [
        el('p', { class: 'letter__mast', text: 'Gerdie’s Weekly' }),
        el('p', { class: 'letter__date', text: issue ? when(issue.publishedAt, true) : 'Every Monday' }),
      ]),
      panel('mid', [
        el('h3', { class: 'letter__title', text: issue ? issue.title.replace(/^Gerdie.s Weekly:\s*/i, 'The week of ') : 'The first issue is on its way.' }),
        el('p', { class: 'letter__sum', text: issue ? (issue.summary || '') : 'Each one goes to email first and lands here a week later.' }),
      ]),
      panel('bot', [
        issue ? el('a', { class: 'letter__go', href: noteHref(issue), text: 'Read this issue' }) : el('a', { class: 'letter__go', href: '#nl-email', text: 'Get it by email' }),
        el('p', { class: 'letter__sig', text: 'Love, Gerdie' }),
      ]),
    ]));
    if (still) { box.classList.add('is-open'); return; }
    onSight(box, function () { box.classList.add('is-open'); }, 0.5);
  }

  /* ── wiring ──────────────────────────────────────────────── */

  function failed(box, href, label) {
    ready(box);
    box.classList.add('is-failed');
    box.appendChild(el('p', { class: 'desk__loading' }, [
      'This one would not load. ', el('a', { href: href, text: label }), '.',
    ]));
  }

  function emptyNote(box, text, href, label) {
    ready(box);
    box.classList.add('is-failed');
    box.appendChild(el('p', { class: 'desk__loading' }, [text + ' ', el('a', { href: href, text: label }), '.']));
  }

  function notesFor(kind, box, build, empty) {
    if (!box) return;
    api('/notes?kind=' + kind)
      .then(function (data) {
        var list = (data.notes || []).slice(0, MAX);
        if (!list.length) { empty(); return; }
        build(box, list);
      })
      .catch(function () { failed(box, 'notes.html?kind=' + kind, 'Open the notes page'); });
  }

  var write = document.querySelector('[data-desk="write"]');
  var find = document.querySelector('[data-desk="find"]');
  var build = document.querySelector('[data-desk="build"]');
  var wall = document.querySelector('[data-desk="commons"]');
  var mail = document.querySelector('[data-desk="weekly"]');

  notesFor('write', write, paperStack, function () { emptyNote(write, 'The first page is being written.', 'commons.html', 'The Commons is open meanwhile'); });
  notesFor('find', find, notepad, function () { emptyNote(find, 'The first find is on its way.', 'commons.html#start', 'Ask for one'); });
  notesFor('build', build, blueprint, function () { emptyNote(build, 'The first plans are on the table.', 'notes.html', 'See every note'); });

  if (wall) {
    api('/threads?room=all')
      .then(function (data) { stickyWall(wall, (data.threads || []).slice(0, MAX)); })
      .catch(function () { failed(wall, 'commons.html', 'Go to the Commons'); });
  }

  if (mail) {
    api('/notes?kind=weekly')
      .then(function (data) { letter(mail, (data.notes || [])[0]); })
      .catch(function () { failed(mail, 'weekly.html', 'Read past issues'); });
  }

  /* ── Gerdie's eyes follow you ─────────────────────────────
     The SVG is fetched and put inline so the pupils can move. Pointer on a
     computer; on a phone he looks where you tap and drifts with the scroll.
     If anything fails, the plain <img> stays and he simply looks ahead. */

  var eyesBox = document.querySelector('[data-gerdie-eyes]');
  if (eyesBox && !still && window.fetch && window.DOMParser) {
    var img = eyesBox.querySelector('img');
    fetch(img.getAttribute('src'))
      .then(function (r) { if (!r.ok) throw new Error(); return r.text(); })
      .then(function (txt) {
        var svg = new DOMParser().parseFromString(txt, 'image/svg+xml').documentElement;
        if (!svg || svg.nodeName.toLowerCase() !== 'svg') return;
        svg = document.importNode(svg, true);
        svg.setAttribute('role', 'img');
        svg.setAttribute('aria-label', img.getAttribute('alt'));
        svg.setAttribute('class', 'hero__svg');
        svg.removeAttribute('width');
        svg.removeAttribute('height');
        img.replaceWith(svg);

        var movers = Array.prototype.slice.call(svg.querySelectorAll('.pupil, .glint'));
        var base = movers.map(function (m) { return m.getAttribute('transform') || ''; });
        var reach = 7;      /* how far a pupil can travel, in screen pixels at full size */
        var target = null, frame = 0;

        function look() {
          frame = 0;
          if (!target) return;
          var box = svg.getBoundingClientRect();
          var cx = box.left + box.width * 0.5;
          var cy = box.top + box.height * 0.22;   /* the eyes sit high on the heart */
          var dx = target.x - cx, dy = target.y - cy;
          var dist = Math.sqrt(dx * dx + dy * dy) || 1;
          var pull = Math.min(1, dist / 260);
          var scale = box.width / 300;
          var sx = dx / dist * reach * pull * scale;
          var sy = dy / dist * reach * pull * scale;

          movers.forEach(function (m, i) {
            var ctm = m.parentNode.getScreenCTM && m.parentNode.getScreenCTM();
            if (!ctm) return;
            var det = ctm.a * ctm.d - ctm.b * ctm.c || 1;
            var lx = (ctm.d * sx - ctm.c * sy) / det;
            var ly = (-ctm.b * sx + ctm.a * sy) / det;
            m.setAttribute('transform', 'translate(' + lx.toFixed(2) + ' ' + ly.toFixed(2) + ') ' + base[i]);
          });
        }
        function aim(x, y) {
          target = { x: x, y: y };
          if (!frame) frame = requestAnimationFrame(look);
        }
        window.addEventListener('pointermove', function (e) { aim(e.clientX, e.clientY); }, { passive: true });
        window.addEventListener('pointerdown', function (e) { aim(e.clientX, e.clientY); }, { passive: true });
        /* on a phone, scrolling down makes him glance down the page */
        window.addEventListener('scroll', function () {
          if (window.matchMedia('(hover: hover)').matches) return;
          aim(window.innerWidth / 2, window.innerHeight * 0.9);
        }, { passive: true });
      })
      .catch(function () { /* the plain image stays */ });
  }
})();

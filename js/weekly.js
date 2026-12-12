/**
 * Gerdie's Weekly page: the latest issue as an open letter, the try-this
 * sticky beside it, past issues as envelopes in a tray, and the glossary as
 * index cards you flip. Everything comes from the same /api the rest of the
 * site reads; nothing here is typed in by hand.
 */
(function () {
  'use strict';

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) {
      if (c == null) return;
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return n;
  }
  function api(path) {
    return fetch('/api' + path).then(function (r) { if (!r.ok) throw new Error('Could not load that.'); return r.json(); });
  }
  function date(iso, opts) { return iso ? new Date(iso).toLocaleDateString(undefined, opts) : ''; }
  function href(n) { return 'note.html?n=' + encodeURIComponent(n.slug); }
  function weekOf(title) { return String(title || '').replace(/^Gerdie.s Weekly:\s*/i, 'The week of '); }
  /* markdown links and emphasis down to plain words */
  function plain(text) {
    return String(text || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();
  }
  function done(box) { box.innerHTML = ''; box.removeAttribute('aria-busy'); }
  function fail(box, text, link, label) {
    done(box);
    box.appendChild(el('p', { class: 'desk__loading' }, [text + ' ', link ? el('a', { href: link, text: label }) : null]));
  }

  var letterBox = document.querySelector('[data-weekly-letter]');
  var tryBox = document.querySelector('[data-weekly-try]');
  var tray = document.querySelector('[data-weekly-tray]');
  var words = document.querySelector('[data-weekly-words]');

  /* ── the issues ─────────────────────────────────────────── */

  var latestBody = null;   /* resolves to the newest issue's text, for the word cards */
  var issuesP = api('/notes?kind=weekly');
  latestBody = issuesP.then(function (d) {
    var n = (d.notes || [])[0];
    return n ? api('/notes/' + encodeURIComponent(n.slug)).then(function (x) { return x.note.body || ''; }) : '';
  }).catch(function () { return ''; });

  issuesP
    .then(function (data) {
      var issues = data.notes || [];
      if (!issues.length) {
        fail(letterBox, 'The first issue is on its way. It goes to email first and lands here a week later.');
        fail(tray, 'Past issues will stack up here.');
        return;
      }
      openLetter(issues[0]);
      fillTray(issues.slice(1));
    })
    .catch(function () {
      fail(letterBox, 'This week’s letter would not load.', 'notes.html', 'Try the notes page');
      fail(tray, '');
    });

  function openLetter(issue) {
    api('/notes/' + encodeURIComponent(issue.slug))
      .then(function (d) { return d.note.body || ''; })
      .catch(function () { return ''; })
      .then(function (body) {
        done(letterBox);
        var stories = [];
        var tryThis = '';
        body.split('\n').forEach(function (line) {
          var h = line.match(/^##\s+(?:\d+\.\s*)?(.+)/);
          if (h && stories.length < 6) stories.push(plain(h[1]));
          var t = line.match(/^Try this:\s*(.+)/i);
          if (t && !tryThis) tryThis = plain(t[1]);
        });

        letterBox.appendChild(el('header', { class: 'open-letter__head' }, [
          el('p', { class: 'open-letter__mast', text: 'Gerdie’s Weekly' }),
          el('p', { class: 'open-letter__date', text: date(issue.publishedAt, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) }),
        ]));
        letterBox.appendChild(el('h2', { class: 'open-letter__title', id: 'latest-title', text: weekOf(issue.title) }));
        if (issue.summary) letterBox.appendChild(el('p', { class: 'open-letter__sum', text: issue.summary }));
        if (stories.length) {
          letterBox.appendChild(el('p', { class: 'open-letter__in', text: 'In this issue' }));
          letterBox.appendChild(el('ol', { class: 'open-letter__list' }, stories.map(function (s) { return el('li', { text: s }); })));
        }
        letterBox.appendChild(el('div', { class: 'open-letter__foot' }, [
          el('a', { class: 'btn btn--primary', href: href(issue), text: 'Read this issue' }),
          el('a', { class: 'open-letter__ask', href: 'commons.html?note=' + encodeURIComponent(issue.slug) + '#start', text: 'Ask about this issue' }),
          el('p', { class: 'open-letter__sig', text: 'Love, Gerdie' }),
        ]));

        if (tryThis && tryBox) {
          tryBox.appendChild(el('p', { class: 'try-sticky__head', text: 'Try this week' }));
          tryBox.appendChild(el('p', { class: 'try-sticky__text', text: tryThis }));
          tryBox.hidden = false;
        }
      });
  }

  function fillTray(past) {
    done(tray);
    if (!past.length) { tray.appendChild(el('p', { class: 'desk__loading', text: 'This is the first issue. Past ones will stack up here.' })); return; }
    past.forEach(function (n, i) {
      var day = date(n.publishedAt, { month: 'short', day: 'numeric' }).toUpperCase();
      var year = date(n.publishedAt, { year: 'numeric' });
      tray.appendChild(el('a', { class: 'envelope', href: href(n), style: '--r:' + [-1.2, 0.8, -0.4, 1.4, -0.9][i % 5] + 'deg' }, [
        el('span', { class: 'envelope__letter', 'aria-hidden': 'true' }, [
          el('span', { class: 'envelope__peek', text: n.summary || weekOf(n.title) }),
        ]),
        el('span', { class: 'envelope__body' }, [
          el('span', { class: 'envelope__post', 'aria-hidden': 'true' }, [
            el('span', { text: 'TRH' }), el('strong', { text: day }), el('span', { text: year }),
          ]),
          el('img', { class: 'envelope__stamp', src: 'images/gerdie-head.svg', alt: '' }),
          el('span', { class: 'envelope__title', text: weekOf(n.title) }),
          el('span', { class: 'envelope__meta', text: n.readMinutes + ' min read' }),
        ]),
      ]));
    });
  }

  /* ── the glossary, as index cards ───────────────────────── */

  /* ── the glossary, as index cards that change every week ──
     This week's new words come first: the newest issue's Word of the Week
     and anything added to the glossary in the last seven days. The rest of
     the eight cards rotate through the older words by week number, so the
     set is never the same two weeks running, and a word does not come back
     until the whole glossary has had a turn. */

  var CARDS = 8;
  var WEEK = 7 * 24 * 3600 * 1000;
  function norm(w) { return String(w || '').trim().toLowerCase().replace(/[-_\s]+/g, ' ').replace(/(ies)$/, 'y').replace(/(es|s)$/, ''); }

  function pickWords(terms, body) {
    var wotw = (String(body || '').match(/^##\s*Word of the Week:\s*(.+)$/mi) || [])[1] || '';
    var now = Date.now();
    var fresh = terms.filter(function (t) {
      return (wotw && norm(t.term) === norm(wotw)) || (t.addedAt && now - new Date(t.addedAt).getTime() < WEEK);
    }).slice(0, CARDS);
    var freshIds = {};
    fresh.forEach(function (t) { freshIds[t.id] = 1; });
    var rest = terms.filter(function (t) { return !freshIds[t.id]; }).sort(function (a, b) { return a.id - b.id; });
    var room = CARDS - fresh.length;
    var pick = [];
    if (rest.length && room > 0) {
      var week = Math.floor((now - Date.UTC(2026, 0, 5)) / WEEK);   /* weeks counted from a Monday */
      var start = (week * room) % rest.length;
      for (var i = 0; i < Math.min(room, rest.length); i++) pick.push(rest[(start + i) % rest.length]);
    }
    return { fresh: fresh, rest: pick };
  }

  function card(t, i, isNew) {
    var meaning = t.meaning.charAt(0).toUpperCase() + t.meaning.slice(1);
    var c = el('button', { class: 'word' + (isNew ? ' word--new' : ''), type: 'button', 'aria-pressed': 'false', style: '--r:' + [-1.5, 1, -0.5, 1.8][i % 4] + 'deg' }, [
      el('span', { class: 'word__inner' }, [
        el('span', { class: 'word__front' }, [
          isNew ? el('span', { class: 'word__tag', text: 'New this week' }) : null,
          el('span', { class: 'word__term', text: t.term }),
          el('span', { class: 'word__hint', text: 'Tap to flip' }),
        ]),
        el('span', { class: 'word__back', text: meaning }),
      ]),
    ]);
    c.addEventListener('click', function () { c.setAttribute('aria-pressed', c.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); });
    return c;
  }

  if (words) {
    Promise.all([api('/glossary'), latestBody])
      .then(function (r) {
        var terms = r[0].terms || [];
        done(words);
        if (!terms.length) { words.appendChild(el('p', { class: 'desk__loading', text: 'The first word is coming in the next issue.' })); return; }
        var p = pickWords(terms, r[1]);
        var i = 0;
        p.fresh.forEach(function (t) { words.appendChild(card(t, i++, true)); });
        p.rest.forEach(function (t) { words.appendChild(card(t, i++, false)); });
      })
      .catch(function () { fail(words, 'The cards would not load.'); });
  }
})();

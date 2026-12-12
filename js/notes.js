/**
 * Field Notes — reads from the API. Notes are written in /admin.html.
 */
(function () {
  'use strict';

  var KIND = { write: 'Writing', build: 'Build log', find: 'Research', weekly: 'Gerdie\u2019s Weekly' };
  var CAP = { write: '', build: ' card__cap--build', find: ' card__cap--find', weekly: ' card__cap--weekly' };

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') n.className = attrs[k];
      else if (k === 'text') n.textContent = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  function when(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /**
   * The little formatting a note understands. The email in _worker.js reads
   * the same marks, so keep the two in step:
   *   ## Heading, **bold**, [words](https://…), a bare https://… address,
   *   and the labels "What it is:", "Why it matters to you:", "Try this:",
   *   "Source:" at the start of a line, which are made bold.
   * Everything is built as text nodes and elements, never as HTML, so
   * whatever is typed still cannot turn into markup.
   */
  var LINE_LABEL = /^(What it is|Why it matters to you|Why it matters|Try this|Source):/;
  var INLINE_MARK = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g;

  function inline(parent, line) {
    var rest = line;
    var label = LINE_LABEL.exec(line);
    if (label) {
      parent.appendChild(el('strong', { text: label[0] }));
      rest = line.slice(label[0].length);
    }
    var last = 0;
    var hit;
    INLINE_MARK.lastIndex = 0;
    while ((hit = INLINE_MARK.exec(rest))) {
      if (hit.index > last) parent.appendChild(document.createTextNode(rest.slice(last, hit.index)));
      if (hit[1]) parent.appendChild(el('strong', { text: hit[1] }));
      else if (hit[2]) parent.appendChild(el('a', { href: hit[3], rel: 'noopener', text: hit[2] }));
      else parent.appendChild(el('a', { href: hit[4], rel: 'noopener', text: hit[4].replace(/^https?:\/\/(www\.)?/, '').split('/')[0] }));
      last = hit.index + hit[0].length;
    }
    if (last < rest.length) parent.appendChild(document.createTextNode(rest.slice(last)));
  }

  /**
   * Paragraphs as text nodes. Whatever is typed stays text.
   *
   * A line of its own reading [media:2] is swapped for the second attached
   * file, which is how a photo lands between two paragraphs instead of in a
   * heap at the end. Anything not placed that way follows the body.
   */
  function paragraphs(text, files) {
    var wrap = el('div', { class: 'stack' });
    var media = files || [];
    var placed = {};

    String(text || '').split(/\n{2,}/).forEach(function (chunk) {
      var line = chunk.trim();
      if (!line) return;

      var marker = /^\[media:(\d{1,2})\]$/.exec(line);
      if (marker) {
        var at = Number(marker[1]) - 1;
        if (media[at] && !placed[at]) {
          placed[at] = true;
          wrap.appendChild(window.TRHMedia.render([media[at]]));
        }
        return;
      }

      // A heading on the first line, then the rest of the chunk as one
      // paragraph with its line breaks kept.
      var lines = line.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
      var chart = parseChart(lines);
      if (chart) { wrap.appendChild(chartNode(chart)); return; }
      var h = /^(#{2,3})\s+(.+)$/.exec(lines[0]);
      if (h) {
        var heading = el(h[1].length === 2 ? 'h2' : 'h3', { class: h[1].length === 2 ? 'journal__h2' : 'journal__h3' });
        inline(heading, h[2]);
        wrap.appendChild(heading);
        lines.shift();
      }
      if (lines.length) {
        var p = el('p', {});
        lines.forEach(function (l, i) {
          if (i) p.appendChild(document.createElement('br'));
          inline(p, l);
        });
        wrap.appendChild(p);
      }
    });

    var left = media.filter(function (a, i) { return !placed[i]; });
    var rest = window.TRHMedia.render(left);
    if (rest) wrap.appendChild(rest);

    return wrap;
  }

  /**
   * A chart is a block of lines with no blank line inside it:
   *   [chart: Internet speed]
   *   unit: Mbps
   *   What I have now | 1000
   *   Starlink (best case) | 150 | 100 to 150
   *   caption: One line under the chart.
   * label | number | (optional) the words to show instead of the number.
   * The email in _worker.js reads the same block, so keep the two in step.
   * A block that does not add up is left as plain text so the slip is visible.
   */
  function parseChart(lines) {
    var head = /^\[chart(?::\s*(.*?))?\]$/i.exec(lines[0]);
    if (!head) return null;
    var chart = { title: (head[1] || '').slice(0, 120), unit: '', caption: '', rows: [] };
    for (var i = 1; i < lines.length; i++) {
      var meta = /^(unit|caption):\s*(.*)$/i.exec(lines[i]);
      if (meta) { chart[meta[1].toLowerCase()] = meta[2].slice(0, 300); continue; }
      var parts = lines[i].split('|').map(function (s) { return s.trim(); });
      var value = parseFloat((parts[1] || '').replace(/[$,~+\s]/g, ''));
      if (parts.length < 2 || !parts[0] || !isFinite(value) || value < 0) return null;
      chart.rows.push({
        label: parts[0].slice(0, 80),
        value: value,
        shown: (parts[2] || (value.toLocaleString() + (chart.unit ? ' ' + chart.unit : ''))).slice(0, 40),
      });
    }
    return chart.rows.length && chart.rows.length <= 12 ? chart : null;
  }

  function chartNode(chart) {
    var top = Math.max.apply(null, chart.rows.map(function (r) { return r.value; })) || 1;
    var fig = el('figure', { class: 'chart', role: 'group' });
    if (chart.title) {
      fig.setAttribute('aria-label', chart.title);
      fig.appendChild(el('p', { class: 'chart__title', text: chart.title }));
    }
    var ul = el('ul', { class: 'chart__rows' });
    chart.rows.forEach(function (r, i) {
      var bar = el('span', { class: 'chart__bar chart__bar--' + (i % 3), 'aria-hidden': 'true' });
      bar.style.setProperty('--w', Math.max(2, (r.value / top) * 100).toFixed(1) + '%');
      ul.appendChild(el('li', { class: 'chart__row' }, [
        el('span', { class: 'chart__head' }, [
          el('span', { class: 'chart__label', text: r.label }),
          el('span', { class: 'chart__value', text: r.shown }),
        ]),
        el('span', { class: 'chart__track', 'aria-hidden': 'true' }, [bar]),
      ]));
    });
    fig.appendChild(ul);
    if (chart.caption) fig.appendChild(el('figcaption', { class: 'chart__caption', text: chart.caption }));
    return fig;
  }

  function api(path) {
    return fetch('/api' + path).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Could not load that.');
        return data;
      });
    });
  }

  /* ── the list ─────────────────────────────────────────── */

  var list = document.querySelector('[data-notes-list]');

  if (list) {
    var pills = document.querySelectorAll('[data-notes-kind]');
    var count = document.querySelector('[data-notes-count]');
    var kind = 'all';

    /* weekly.html shows one kind only and has no filter pills */
    var fixed = list.getAttribute('data-notes-fixed');
    if (fixed && KIND[fixed]) kind = fixed;

    /* notes.html?kind=build opens already filtered (the homepage links here) */
    var wanted = fixed ? '' : new URLSearchParams(window.location.search).get('kind');
    if (wanted && KIND[wanted]) {
      kind = wanted;
      Array.prototype.forEach.call(pills, function (p) {
        p.setAttribute('aria-pressed', p.getAttribute('data-notes-kind') === kind ? 'true' : 'false');
      });
    }

    function card(n) {
      var capText = KIND[n.kind] + ' · ' + n.readMinutes + ' min';
      var cap = el('div', { class: 'card__cap' + (CAP[n.kind] || '') }, [el('span', { text: capText })]);
      if (n.buildState) cap.appendChild(el('span', { text: n.buildState }));

      return el('a', { class: 'card', href: 'note.html?n=' + encodeURIComponent(n.slug) }, [
        cap,
        el('div', { class: 'card__body' }, [
          el('h2', { class: 'h-card', text: n.title }),
          n.summary ? el('p', { class: 'muted', text: n.summary }) : null,
          el('div', { class: 'card__foot' }, [
            el('span', { class: 'hand', text: when(n.publishedAt) }),
            isNew(n) ? el('span', { class: 'flag-new', text: 'new since your last visit' }) : null,
          ]),
        ]),
      ]);
    }

    var lastHere = window.TRHMotion.since();
    function isNew(n) { return !!lastHere && !!n.publishedAt && n.publishedAt > lastHere; }
    list.classList.add('journal-list');

    function load() {
      window.TRHMotion.skeletons(list, 'note', 3);

      api('/notes?kind=' + encodeURIComponent(kind))
        .then(function (data) {
          list.innerHTML = '';
          list.removeAttribute('aria-busy');

          if (!data.notes.length) {
            list.appendChild(el('div', { class: 'panel panel--paper stack stack--sm' }, [
              el('h2', { class: 'h-card', text: kind === 'all' ? 'Nothing published yet.' : 'Nothing here yet.' }),
              el('p', { class: 'muted', text: kind === 'weekly'
                ? 'Each issue goes to email first and lands here a week later. The first one is on its way.'
                : 'The first notes are being written. The Commons is open in the meantime.' }),
            ]));
          } else {
            var cards = data.notes.map(function (n) {
              var node = card(n);
              list.appendChild(node);
              return node;
            });
            window.TRHMotion.reveal(cards);
          }

          if (count) {
            var nouns = {
              all: ['note', 'notes'],
              write: ['essay', 'essays'],
              build: ['build log', 'build logs'],
              find: ['research note', 'research notes'],
              weekly: ['issue', 'issues'],
            };
            var n = data.notes.length;
            count.textContent = 'Showing ' + n + ' ' + nouns[kind][n === 1 ? 0 : 1] + '.';
          }
        })
        .catch(function (err) {
          list.innerHTML = '';
          list.removeAttribute('aria-busy');
          list.appendChild(el('p', { class: 'muted form-error', text: err.message }));
        });
    }

    Array.prototype.forEach.call(pills, function (pill) {
      pill.addEventListener('click', function () {
        kind = pill.getAttribute('data-notes-kind');
        Array.prototype.forEach.call(pills, function (p) {
          p.setAttribute('aria-pressed', p === pill ? 'true' : 'false');
        });
        load();
      });
    });

    load();
  }

  /* ── one note ─────────────────────────────────────────── */

  var root = document.querySelector('[data-note]');

  if (root) {
    var slug = new URLSearchParams(window.location.search).get('n');

    /** The panel beside the note: the conversations on it, or a way to start one. */
    function conversation(n) {
      var text = document.querySelector('[data-note-cta-text]');
      var list = document.querySelector('[data-note-cta-list]');
      var btn = document.querySelector('[data-note-cta-btn]');
      var ask = document.querySelector('[data-note-ask]');
      if (ask) ask.setAttribute('href', 'commons.html?note=' + encodeURIComponent(n.slug) + '#start');
      if (!text || !list || !btn) return;

      var threads = n.threads || [];
      list.innerHTML = '';

      if (!threads.length) {
        text.textContent = 'Nobody has started a conversation on this one yet. Yours can be the first.';
        btn.textContent = 'Start the conversation';
        btn.setAttribute('href', 'commons.html?note=' + encodeURIComponent(n.slug) + '#start');
        return;
      }

      text.textContent = threads.length === 1 ? 'The conversation on this note:' : 'The conversations on this note:';
      threads.forEach(function (t) {
        var count = t.replyCount === 1 ? '1 sticky note' : t.replyCount + ' sticky notes';
        list.appendChild(el('a', { class: 'thread__link', href: 'thread.html?id=' + t.id }, [
          el('strong', { text: t.title }),
          el('span', { text: count }),
        ]));
      });
      btn.textContent = 'Add your sticky note';
      btn.setAttribute('href', 'thread.html?id=' + threads[0].id + '#reply');
    }

    function show(n) {
      root.innerHTML = '';
      document.title = n.title + ' | Field Notes';

      var meta = [KIND[n.kind], n.readMinutes + ' min'];
      if (n.buildState) meta.push(n.buildState);

      // A page from the journal: the date in the margin hand, the title
      // underlined in pen, and the body written onto ruled paper.
      root.classList.add('journal');
      root.appendChild(el('p', { class: 'journal__date', text: when(n.publishedAt) }));
      root.appendChild(el('p', { class: 'eyebrow', text: meta.join(' · ') }));
      root.appendChild(el('h1', { class: 'h-hero journal__title', text: n.title }));
      if (n.summary) root.appendChild(el('p', { class: 'lede', text: n.summary }));

      var body = paragraphs(n.body, n.attachments);
      body.classList.add('journal__body');
      root.appendChild(body);
      window.TRHMotion.ink(body.querySelectorAll(':scope > p'));

      conversation(n);

      // Gerdie underlines the glossary words once the note is on the page.
      window.TRHNote = n;
      document.dispatchEvent(new CustomEvent('trh:note'));

      // Only worth drawing once there is a note to measure against.
      window.TRHMotion.readingProgress(root);
    }

    if (!slug) {
      root.innerHTML = '';
      root.appendChild(el('h1', { class: 'h-sect', text: 'No note chosen.' }));
    } else {
      api('/notes/' + encodeURIComponent(slug))
        .then(function (data) { show(data.note); })
        .catch(function (err) {
          root.innerHTML = '';
          root.appendChild(el('h1', { class: 'h-sect', text: 'That note is not here.' }));
          root.appendChild(el('p', { class: 'muted', text: err.message }));
        });
    }
  }

  /* the admin preview draws a note with exactly this renderer */
  window.TRHRender = { body: paragraphs };
})();

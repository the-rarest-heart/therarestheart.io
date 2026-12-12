/**
 * The Commons — talks to the Worker API.
 * Plain JS, no dependencies, same as the rest of the site.
 */
(function () {
  'use strict';

  var API = '/api';

  /* ── small helpers ────────────────────────────────────── */

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else node.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function when(iso) {
    if (!iso) return '';
    var then = new Date(iso), mins = Math.round((Date.now() - then) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + (mins === 1 ? ' minute ago' : ' minutes ago');
    var hrs = Math.round(mins / 60);
    if (hrs < 24) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
    var days = Math.round(hrs / 24);
    if (days < 30) return days + (days === 1 ? ' day ago' : ' days ago');
    return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  /** Paragraphs from plain text. Never innerHTML — whatever people type stays text. */
  function paragraphs(text) {
    var wrap = el('div', { class: 'stack stack--sm' });
    String(text || '').split(/\n{2,}/).forEach(function (chunk) {
      if (chunk.trim()) wrap.appendChild(el('p', { text: chunk.trim() }));
    });
    return wrap;
  }

  function api(path, options) {
    return fetch(API + path, Object.assign({ headers: { 'content-type': 'application/json' } }, options))
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || 'Something went wrong (' + res.status + ').');
          return data;
        });
      });
  }

  function note(container, message, kind) {
    container.textContent = message;
    container.className = 'muted' + (kind === 'bad' ? ' form-error' : '');
    container.hidden = !message;
  }

  /* ── the six boards ───────────────────────────────────── */

  var ROOMS = [
    { id: 'ask', label: 'Ask anything', blurb: 'Questions you think are too basic. They are not.' },
    { id: 'time', label: 'Time back', blurb: 'Tools and habits that free up hours for learning, family, and side projects.' },
    { id: 'setup', label: 'Show your setup', blurb: 'What you run every day, however unglamorous.' },
    { id: 'comply', label: 'Compliance corner', blurb: 'Audits, policies, and the paperwork nobody enjoys.' },
    { id: 'wins', label: 'Wins and warnings', blurb: 'What worked, and what went wrong so it does not go wrong twice.' },
    { id: 'build', label: 'Build along', blurb: 'Following the builds, and sharing your own.' },
  ];
  /* An easy first question for a board with little on it. */
  var STARTERS = {
    ask: 'What\u2019s a tech word you nod along to but couldn\u2019t explain?',
    time: 'What\u2019s one thing you\u2019d automate if you knew how?',
    setup: 'What\u2019s on your desk right now? Phone photos count.',
    comply: 'What paperwork do you dread every year?',
    wins: 'What worked this week, or what broke so nobody else has to learn it the hard way?',
    build: 'What are you building, even if it\u2019s half done?',
  };

  var boardsRoot = document.querySelector('[data-commons-boards]');

  if (boardsRoot) {
    var view = document.querySelector('[data-board-view]');
    var wall = document.querySelector('[data-board-wall]');
    var label = document.querySelector('[data-board-label]');
    var blurb = document.querySelector('[data-board-blurb]');
    var countLine = document.querySelector('[data-board-count]');
    var back = document.querySelector('[data-board-back]');

    function roomById(id) {
      for (var i = 0; i < ROOMS.length; i++) if (ROOMS[i].id === id) return ROOMS[i];
      return null;
    }

    function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

    function drawBoards(threads) {
      boardsRoot.innerHTML = '';
      boardsRoot.removeAttribute('aria-busy');
      ROOMS.forEach(function (r, i) {
        var mine = threads.filter(function (t) { return t.room === r.id; });
        var latest = mine.reduce(function (m, t) { return !m || t.updatedAt > m ? t.updatedAt : m; }, '');
        var minis = el('span', { class: 'room-board__notes', 'aria-hidden': 'true' });
        mine.slice(0, 3).forEach(function (t, k) {
          minis.appendChild(el('span', { class: 'room-board__mini' + (t.newHere ? ' room-board__mini--pinned' : ''), style: '--r:' + [-3, 2, -1][k] + 'deg', text: t.title }));
        });
        if (!mine.length) {
          minis.appendChild(el('span', { class: 'room-board__mini room-board__mini--starter', style: '--r:2deg', text: STARTERS[r.id] }));
        }
        var meta = mine.length
          ? plural(mine.length, 'thread', 'threads') + (mine.length >= 100 ? '+' : '') + ', last note ' + when(latest)
          : 'Nobody\u2019s posted yet. Be the first.';
        var board = el('button', {
          class: 'room-board room-tint--' + r.id,
          type: 'button',
          style: '--r:' + [-0.6, 0.5, -0.3, 0.7, -0.5, 0.4][i] + 'deg',
          'aria-label': r.label + '. ' + meta + '. Open this board.',
        }, [
          el('span', { class: 'room-board__tape', text: r.label }),
          el('span', { class: 'room-board__blurb', text: r.blurb }),
          minis,
          el('span', { class: 'room-board__meta', text: meta }),
        ]);
        board.addEventListener('click', function () { showRoom(r.id, true); });
        boardsRoot.appendChild(board);
      });
    }

    function showBoards(push) {
      view.hidden = true;
      boardsRoot.hidden = false;
      if (push) history.pushState({}, '', 'commons.html#rooms');
      loadBoards();
    }

    function showRoom(id, push) {
      var r = roomById(id);
      if (!r) return;
      boardsRoot.hidden = true;
      view.hidden = false;
      view.className = 'board-view room-tint--' + r.id;
      label.textContent = r.label;
      blurb.textContent = r.blurb;
      countLine.textContent = 'Reading the board\u2026';
      wall.innerHTML = '';
      if (push) history.pushState({ room: id }, '', 'commons.html?room=' + id + '#rooms');
      document.getElementById('rooms').scrollIntoView({ block: 'start', behavior: window.TRHMotion && window.TRHMotion.still ? 'auto' : 'smooth' });
      label.focus({ preventScroll: true });

      api('/threads?room=' + encodeURIComponent(id) + '&limit=100')
        .then(function (data) {
          var threads = data.threads || [];
          countLine.textContent = threads.length
            ? plural(threads.length, 'question', 'questions') + ' on this board. Pinned ones are from people new to this.'
            : 'Nothing on this board yet.';
          window.TRHDesk.stickyWall(wall, threads, {
            room: id,
            starter: threads.length < 3 ? STARTERS[id] : '',
            blankTitle: 'Stick a question on this board.',
            blankFoot: 'Tap to write one',
          });
        })
        .catch(function (err) {
          countLine.textContent = 'This board would not load. ' + err.message;
        });
    }

    function loadBoards() {
      api('/threads?room=all&limit=100')
        .then(function (data) { drawBoards(data.threads || []); })
        .catch(function () { drawBoards([]); });
    }

    back.addEventListener('click', function () { showBoards(true); });
    window.addEventListener('popstate', function () {
      var r = new URLSearchParams(window.location.search).get('room');
      if (roomById(r)) showRoom(r, false); else showBoards(false);
    });

    var first = new URLSearchParams(window.location.search).get('room');
    if (roomById(first)) { loadBoards(); showRoom(first, false); } else loadBoards();
  }

  /* ── the full form (files, and no JavaScript fallback) ─── */

  var fullForm = document.querySelector('[data-new-thread]');
  if (fullForm) {
    var form = fullForm;
    {
      var status = form.querySelector('[data-form-note]');
      var files = form.querySelector('[data-upload]');
      var picker = files ? window.TRHMedia.picker(files, {}) : null;

      // Arriving from a field note: the thread will sit under it.
      var underNote = new URLSearchParams(window.location.search).get('note') || '';
      if (underNote) {
        api('/notes/' + encodeURIComponent(underNote))
          .then(function (data) {
            var drop = el('button', { class: 'gerdie-back', type: 'button', text: 'Not this note' });
            var banner = el('p', { class: 'thread__from', role: 'status' }, [
              document.createTextNode('This thread will sit under the field note '),
              el('strong', { text: '\u201c' + data.note.title + '\u201d' }),
              document.createTextNode('. '),
              drop,
            ]);
            drop.addEventListener('click', function () {
              underNote = '';
              if (banner.parentNode) banner.parentNode.removeChild(banner);
            });
            form.insertBefore(banner, form.firstChild);
          })
          .catch(function () { underNote = ''; /* no such note: it is just a thread */ });
      }

      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        note(status, 'Posting…');

        var payload = {
          noteSlug: underNote,
          room: form.room.value,
          title: form.title.value,
          body: form.body.value,
          author: form.author.value,
          email: form.email.value,
          website: form.website.value,
        };
        if (picker) Object.assign(payload, picker.payload());

        api('/threads', { method: 'POST', body: JSON.stringify(payload) })
          .then(function (data) {
            if (data.id) window.location.href = 'thread.html?id=' + data.id;
            else {
              form.reset();
              if (picker) picker.reset();
              note(status, 'Thanks, posted.');
              button.disabled = false;
            }
          })
          .catch(function (err) { note(status, err.message, 'bad'); button.disabled = false; });
      });
    }
  }

  /* ── single thread ────────────────────────────────────── */

  var threadRoot = document.querySelector('[data-thread]');

  if (threadRoot) {
    var id = new URLSearchParams(window.location.search).get('id');
    var repliesRoot = document.querySelector('[data-replies]');
    var replyForm = document.querySelector('[data-reply-form]');

    var justPosted = false;

    function renderThread(data) {
      threadRoot.innerHTML = '';
      var t = data.thread;
      document.title = t.title + ' | The Commons';

      var meta = el('div', { class: 'thread__meta' });
      if (t.newHere) meta.appendChild(el('span', { class: 'badge badge--new', text: 'New here' }));
      if (t.status === 'answered') meta.appendChild(el('span', { class: 'badge', text: 'Answered' }));
      meta.appendChild(el('span', { text: t.author + ' · ' + when(t.createdAt) }));

      threadRoot.appendChild(meta);
      if (t.note) {
        threadRoot.appendChild(el('p', { class: 'thread__from' }, [
          document.createTextNode('From the field note '),
          el('a', { href: 'note.html?n=' + encodeURIComponent(t.note.slug), text: '\u201c' + t.note.title + '\u201d' }),
          document.createTextNode(' \u2192'),
        ]));
      }
      threadRoot.appendChild(el('h1', { class: 'h-sect', text: t.title }));
      threadRoot.appendChild(paragraphs(t.body));

      var threadMedia = window.TRHMedia.render(t.attachments);
      if (threadMedia) threadRoot.appendChild(threadMedia);

      repliesRoot.innerHTML = '';
      repliesRoot.appendChild(el('h2', {
        class: 'h-card',
        text: data.replies.length
          ? data.replies.length + (data.replies.length === 1 ? ' sticky note on this' : ' sticky notes on this')
          : 'No sticky notes yet. Yours can be the first.',
      }));

      // Each reply is a sticky note on the board. The tilt is dealt in order
      // so the same thread always looks the same; the paper is whatever the
      // writer picked, or dealt in order too for notes written before they could.
      var board = el('div', { class: 'board' });
      repliesRoot.appendChild(board);

      var replyNodes = data.replies.map(function (r, i) {
        var answer = el('button', { class: 'sticky__reply', type: 'button', text: 'Reply to ' + r.author });
        answer.addEventListener('click', function () {
          if (!replyForm) return;
          var at = '@' + r.author + ' ';
          if (replyForm.body.value.indexOf(at) !== 0) replyForm.body.value = at + replyForm.body.value;
          replyForm.scrollIntoView({ block: 'center', behavior: window.TRHMotion.still ? 'auto' : 'smooth' });
          replyForm.body.focus({ preventScroll: true });
        });

        var paper = r.color ? ' paper--' + r.color : '';
        var node = el('article', { class: 'reply sticky sticky--' + (i % 4 + 1) + paper }, [
          el('p', { class: 'reply__who', text: r.author + ' · ' + when(r.createdAt) }),
          paragraphs(r.body),
          window.TRHMedia.render(r.attachments),
          replyForm ? answer : null,
        ]);
        board.appendChild(node);
        return node;
      });
      window.TRHMotion.reveal(replyNodes);

      // The thread reloads after you post, so without this your reply just
      // appears somewhere in the list and you are left hunting for it.
      if (justPosted && replyNodes.length) {
        var mine = replyNodes[replyNodes.length - 1];
        window.TRHMotion.landed(mine);
        mine.scrollIntoView({
          block: 'center',
          behavior: window.TRHMotion.still ? 'auto' : 'smooth',
        });
      }
      justPosted = false;
    }

    function load() {
      api('/threads/' + encodeURIComponent(id))
        .then(renderThread)
        .catch(function (err) {
          threadRoot.innerHTML = '';
          threadRoot.appendChild(el('h1', { class: 'h-sect', text: 'That thread is not here.' }));
          threadRoot.appendChild(el('p', { class: 'muted', text: err.message }));
          if (replyForm) replyForm.hidden = true;
        });
    }

    if (!id) {
      threadRoot.innerHTML = '';
      threadRoot.appendChild(el('h1', { class: 'h-sect', text: 'No thread chosen.' }));
      if (replyForm) replyForm.hidden = true;
    } else {
      load();
    }

    if (replyForm) {
      var replyNote = replyForm.querySelector('[data-form-note]');
      var replyFiles = replyForm.querySelector('[data-upload]');
      var replyPicker = replyFiles ? window.TRHMedia.picker(replyFiles, {}) : null;

      // The pad turns the colour you pick, and remembers it for next time.
      var pad = document.getElementById('reply');
      var papers = replyForm.querySelectorAll('input[name="color"]');
      function chosenPaper() {
        var on = replyForm.querySelector('input[name="color"]:checked');
        return on ? on.value : '';
      }
      function showPaper() { if (pad) pad.setAttribute('data-paper', chosenPaper() || '1'); }
      try {
        var kept = localStorage.getItem('trh-paper');
        Array.prototype.forEach.call(papers, function (p) { if (p.value === kept) p.checked = true; });
      } catch (e) { /* no storage: the first colour stays picked */ }
      showPaper();
      Array.prototype.forEach.call(papers, function (p) {
        p.addEventListener('change', function () {
          showPaper();
          try { localStorage.setItem('trh-paper', chosenPaper()); } catch (e) { /* fine */ }
        });
      });
      replyForm.addEventListener('submit', function (event) {
        event.preventDefault();
        var button = replyForm.querySelector('button[type="submit"]');
        button.disabled = true;
        note(replyNote, 'Posting…');

        var reply = {
          body: replyForm.body.value,
          author: replyForm.author.value,
          email: replyForm.email.value,
          website: replyForm.website.value,
          color: chosenPaper(),
        };
        if (replyPicker) Object.assign(reply, replyPicker.payload());

        api('/threads/' + encodeURIComponent(id) + '/replies', {
          method: 'POST',
          body: JSON.stringify(reply),
        })
          .then(function () {
            replyForm.body.value = '';
            if (replyPicker) replyPicker.reset();
            note(replyNote, '');
            button.disabled = false;
            justPosted = true;
            document.dispatchEvent(new CustomEvent('trh:posted'));
            load();
          })
          .catch(function (err) { note(replyNote, err.message, 'bad'); button.disabled = false; });
      });
    }
  }
})();

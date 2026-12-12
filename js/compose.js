/**
 * The sticky composer: start a Commons thread from anywhere on the site.
 *
 * Opens from:
 *   any link to commons.html...#start  (it reads ?room=, ?note= and ?ask=)
 *   any element with data-compose       (data-compose-room, data-compose-note,
 *                                        data-compose-hint)
 *   window.TRHCompose.open({ room, note, ask, hint })
 *
 * Posts to the same POST /api/threads the Commons form uses, with the same
 * honeypot, then the note sticks itself on and you land on your thread.
 * Without JavaScript the links simply go to the full form on commons.html.
 */
(function () {
  'use strict';

  var ROOMS = [
    { id: 'ask', label: 'Ask anything' },
    { id: 'time', label: 'Time back' },
    { id: 'setup', label: 'Show your setup' },
    { id: 'comply', label: 'Compliance corner' },
    { id: 'wins', label: 'Wins and warnings' },
    { id: 'build', label: 'Build along' },
  ];
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

  function remember(key, value) {
    try {
      if (value === undefined) return localStorage.getItem(key) || '';
      localStorage.setItem(key, value);
    } catch (e) { return ''; }
    return value;
  }

  var root, form, pad, status, noteLine, opener, noteSlug = '', source = '', heading, kelvinLine, more;

  function build() {
    var chips = el('div', { class: 'compose__rooms', role: 'radiogroup', 'aria-label': 'Which board' },
      ROOMS.map(function (r, i) {
        return el('label', { class: 'compose__room room-tint--' + r.id }, [
          el('input', { type: 'radio', name: 'room', value: r.id, required: '' }),
          el('span', { text: r.label }),
        ]);
      }));

    status = el('p', { class: 'compose__status', role: 'status', hidden: '' });
    noteLine = el('p', { class: 'compose__note', hidden: '' });

    form = el('form', { class: 'compose__form', novalidate: '' }, [
      (heading = el('h2', { class: 'compose__title', id: 'compose-title', text: 'Stick a question on the wall' })),
      (kelvinLine = el('p', { class: 'compose__note', hidden: '', text: 'Kelvin gets an email with your question. Add your email under More options if you want him to reply to you directly.' })),
      noteLine,
      el('fieldset', { class: 'compose__set' }, [el('legend', { text: 'Which board' }), chips]),
      el('label', { class: 'compose__field' }, [
        el('span', { text: 'Your question' }),
        el('input', { name: 'title', type: 'text', required: '', minlength: '8', maxlength: '140', placeholder: 'Say it the way you’d say it out loud' }),
      ]),
      el('label', { class: 'compose__field' }, [
        el('span', { text: 'What’s going on' }),
        el('textarea', { name: 'body', rows: '4', required: '', minlength: '15', maxlength: '6000', placeholder: 'What did you try, and what happened?' }),
      ]),
      el('div', { class: 'compose__row' }, [
        el('label', { class: 'compose__field' }, [
          el('span', { text: 'What should people call you' }),
          el('input', { name: 'author', type: 'text', required: '', maxlength: '60', placeholder: 'First name is fine' }),
        ]),
        el('label', { class: 'compose__check' }, [
          el('input', { name: 'newHere', type: 'checkbox' }),
          el('span', { text: 'I’m new to this. Pin it to the top.' }),
        ]),
      ]),
      (more = el('details', { class: 'compose__more' }, [
        el('summary', { text: 'More options' }),
        el('label', { class: 'compose__field' }, [
          el('span', { text: 'Email, private, only if a reply needs to reach you' }),
          el('input', { name: 'email', type: 'email', maxlength: '200', placeholder: 'you@example.com' }),
        ]),
        el('p', { class: 'compose__small' }, [
          'Need to attach a photo or file? ',
          el('a', { href: 'commons.html#full', 'data-compose-skip': '', text: 'Use the full form' }),
          '.',
        ]),
      ])),
      el('div', { class: 'compose__hp', 'aria-hidden': 'true' }, [
        el('label', {}, ['Leave this empty', el('input', { name: 'website', type: 'text', tabindex: '-1', autocomplete: 'off' })]),
      ]),
      status,
      el('div', { class: 'compose__acts' }, [
        el('button', { class: 'btn btn--ghost', type: 'button', 'data-compose-close': '', text: 'Not now' }),
        el('button', { class: 'btn btn--primary', type: 'submit', text: 'Stick it on' }),
      ]),
    ]);

    pad = el('div', { class: 'compose__pad' }, [form]);
    root = el('div', { class: 'compose', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'compose-title', hidden: '' }, [
      el('div', { class: 'compose__shade', 'data-compose-close': '' }),
      pad,
    ]);
    document.body.appendChild(root);

    root.addEventListener('click', function (e) {
      if (e.target.closest('[data-compose-close]')) close();
    });
    root.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { close(); return; }
      if (e.key !== 'Tab') return;
      /* keep focus inside the note while it is open */
      var f = root.querySelectorAll('input:not([tabindex="-1"]),textarea,button,summary,a[href]');
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });
    form.addEventListener('submit', submit);
  }

  function say(text, bad) {
    status.textContent = text;
    status.hidden = !text;
    status.classList.toggle('is-bad', !!bad);
  }

  function open(opts) {
    opts = opts || {};
    if (!root) build();
    opener = document.activeElement;
    form.reset();
    say('');
    form.author.value = remember('trh-name');

    var room = ROOMS.some(function (r) { return r.id === opts.room; }) ? opts.room : '';
    Array.prototype.forEach.call(form.room, function (r) { r.checked = r.value === (room || 'ask'); });
    if (opts.ask) form.title.value = String(opts.ask).slice(0, 140);
    form.title.placeholder = opts.hint || 'Say it the way you’d say it out loud';

    source = opts.source === 'gerdie' ? 'gerdie' : '';
    heading.textContent = source ? 'Gerdie will pass this on' : 'Stick a question on the wall';
    kelvinLine.hidden = !source;
    more.open = !!source;

    noteSlug = opts.note || '';
    noteLine.hidden = true;
    noteLine.textContent = '';
    if (noteSlug) {
      fetch('/api/notes/' + encodeURIComponent(noteSlug))
        .then(function (r) { if (!r.ok) throw new Error(); return r.json(); })
        .then(function (d) {
          var drop = el('button', { type: 'button', class: 'compose__drop', text: 'Not this note' });
          drop.addEventListener('click', function () { noteSlug = ''; noteLine.hidden = true; });
          noteLine.textContent = '';
          noteLine.appendChild(document.createTextNode('This will sit under the note “' + d.note.title + '”. '));
          noteLine.appendChild(drop);
          noteLine.hidden = false;
        })
        .catch(function () { noteSlug = ''; });
    }

    root.hidden = false;
    document.documentElement.classList.add('is-composing');
    pad.classList.remove('is-stuck');
    if (!still) { pad.classList.remove('is-in'); void pad.offsetWidth; pad.classList.add('is-in'); }
    setTimeout(function () { (form.title.value ? form.body : form.title).focus(); }, still ? 0 : 260);
  }

  function close() {
    if (!root || root.hidden) return;
    root.hidden = true;
    document.documentElement.classList.remove('is-composing');
    if (opener && opener.focus) opener.focus();
  }

  function submit(e) {
    e.preventDefault();
    var room = form.querySelector('input[name="room"]:checked');
    var title = form.title.value.trim();
    var body = form.body.value.trim();
    var author = form.author.value.trim();
    if (!room) return say('Pick a board for it.', true);
    if (title.length < 8) { form.title.focus(); return say('Give the question at least 8 characters.', true); }
    if (body.length < 15) { form.body.focus(); return say('Say a little more about what’s going on.', true); }
    if (!author) { form.author.focus(); return say('What should people call you?', true); }

    var button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    say('Sticking it on…');
    remember('trh-name', author);

    fetch('/api/threads', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        noteSlug: noteSlug,
        room: room.value,
        title: title,
        body: body,
        author: author,
        email: form.email.value.trim(),
        newHere: form.newHere.checked,
        source: source,
        website: form.website.value,
      }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || 'That did not post. Try again in a minute.');
          return data;
        });
      })
      .then(function (data) {
        if (!data.id) { say('Thanks, it’s on the wall.'); button.disabled = false; return; }
        say('Stuck on. Taking you to it…');
        pad.classList.add('is-stuck');
        setTimeout(function () { window.location.href = 'thread.html?id=' + data.id; }, still ? 0 : 900);
      })
      .catch(function (err) { say(err.message, true); button.disabled = false; });
  }

  /* any "start a thread" link on the site opens the note instead */
  document.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    var t = e.target.closest('[data-compose], a[href*="#start"]');
    if (!t || t.hasAttribute('data-compose-skip')) return;
    var opts = {};
    if (t.hasAttribute('data-compose')) {
      opts.room = t.getAttribute('data-compose-room') || '';
      opts.note = t.getAttribute('data-compose-note') || '';
      opts.hint = t.getAttribute('data-compose-hint') || '';
    } else {
      var url;
      try { url = new URL(t.getAttribute('href'), window.location.href); } catch (err) { return; }
      if (!/commons\.html$/.test(url.pathname) && url.pathname !== window.location.pathname) return;
      opts.room = url.searchParams.get('room') || '';
      opts.note = url.searchParams.get('note') || '';
      opts.ask = url.searchParams.get('ask') || '';
    }
    e.preventDefault();
    open(opts);
  });

  /* arriving at commons.html?ask=...#start from an older link */
  if (/#start$/.test(window.location.href) || /[?&](ask|note)=/.test(window.location.search)) {
    var q = new URLSearchParams(window.location.search);
    if (document.querySelector('[data-commons-boards]') && window.location.hash === '#start') {
      setTimeout(function () { open({ room: q.get('room') || '', note: q.get('note') || '', ask: q.get('ask') || '' }); }, 300);
    }
  }

  window.TRHCompose = { open: open, close: close };
})();

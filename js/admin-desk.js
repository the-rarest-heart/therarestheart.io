/**
 * The writing desk, inside the back office.
 *
 *   Pick up what you're writing (paper, notepad, blueprint, letter) and type
 *   right on it. Flip it over to see it exactly as readers will (the same
 *   renderer the note page uses). Gerdie keeps notes in the margin: length,
 *   dashes, numbers that need a source, glossary words, words that aren't in
 *   the glossary yet. Drafts are kept on this device as you type.
 *
 *   Gerdie's Weekly is written as index cards (stories, Market Watch, the
 *   Word of the Week) and turned into the exact text format the site and the
 *   email already read. A Word of the Week that an earlier issue taught is
 *   flagged, and a new one joins the glossary when the issue is saved.
 *
 * Saving still goes through admin.js and the same server routes as before.
 */
(function () {
  'use strict';

  var A = window.TRHAdmin;
  var form = document.querySelector('[data-note-form]');
  if (!A || !form) return;

  var el = A.el;
  var surface = form.querySelector('[data-desk-surface]');
  var preview = form.querySelector('[data-desk-preview]');
  var checks = document.querySelector('[data-desk-checks]');
  var saved = form.querySelector('[data-desk-autosave]');
  var builderBox = form.querySelector('[data-weekly-builder]');
  var bodyWrap = form.querySelector('[data-body-wrap]');
  var hint = form.querySelector('[data-summary-hint]');
  var picks = Array.prototype.slice.call(document.querySelectorAll('[data-desk-pick] [data-kind]'));
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[data-desk-tab]'));
  var weeklyHelp = form.querySelector('[data-weekly-help]');
  if (weeklyHelp) weeklyHelp.remove();   /* the index cards replace the old template button */

  var HINTS = {
    write: 'The sentence that makes someone open it.',
    find: 'What you found, in one line. Make them curious.',
    build: 'What you built, and the part that broke or worked.',
    weekly: 'One thing to expect inside. This is the line that slides out of the envelope.',
  };
  var PLACEHOLDER = {
    write: 'Start writing.',
    find: 'What it is, why it matters, how to use it this week.',
    build: 'What you set out to build, what happened, what is next.',
    weekly: '',
  };

  function debounce(fn, ms) {
    var t = 0;
    return function () { clearTimeout(t); t = setTimeout(fn, ms); };
  }

  /* ── picking up the object ──────────────────────────────── */

  var currentKind = '';
  function setKind(kind, fromSelect) {
    currentKind = kind;
    if (!fromSelect) {
      form.kind.value = kind;
      form.kind.dispatchEvent(new Event('change'));
    }
    form.setAttribute('data-desk-kind', kind);
    picks.forEach(function (p) { p.setAttribute('aria-checked', p.getAttribute('data-kind') === kind ? 'true' : 'false'); });
    if (hint) hint.textContent = HINTS[kind] || '';
    form.body.placeholder = PLACEHOLDER[kind] || '';
    var weekly = kind === 'weekly';
    builderBox.hidden = !weekly;
    bodyWrap.classList.toggle('is-raw', weekly);
    if (weekly) {
      model = /^##\s/m.test(form.body.value) ? parse(form.body.value) : freshModel();
      if (!/^##\s/m.test(form.body.value)) form.body.value = build(model);
      drawBuilder();
    }
    runChecks();
  }

  picks.forEach(function (p) {
    p.addEventListener('click', function () {
      var kind = p.getAttribute('data-kind');
      setKind(kind);
      form.title.focus();
    });
  });
  form.kind.addEventListener('change', function () { if (form.kind.value !== currentKind) setKind(form.kind.value, true); });

  /* ── write / flip it over ───────────────────────────────── */

  function showTab(which) {
    tabs.forEach(function (t) { t.setAttribute('aria-selected', t.getAttribute('data-desk-tab') === which ? 'true' : 'false'); });
    var flip = which === 'preview';
    if (flip) drawPreview();
    surface.hidden = flip;
    preview.hidden = !flip;
    form.classList.toggle('is-flipped', flip);
  }
  tabs.forEach(function (t) { t.addEventListener('click', function () { showTab(t.getAttribute('data-desk-tab')); }); });

  function drawPreview() {
    preview.innerHTML = '';
    var kinds = { write: 'Writing', build: 'Build log', find: 'Research', weekly: 'Gerdie’s Weekly' };
    var words = (form.body.value.match(/\S+/g) || []).length;
    preview.appendChild(el('p', { class: 'preview__kind', text: (kinds[form.kind.value] || '') + ', ' + Math.max(1, Math.round(words / 220)) + ' min read' }));
    preview.appendChild(el('h1', { class: 'preview__title', text: form.title.value || 'Your title' }));
    if (form.summary.value) preview.appendChild(el('p', { class: 'preview__sum', text: form.summary.value }));
    var body = el('div', { class: 'journal__body preview__body' });
    if (window.TRHRender) body.appendChild(window.TRHRender.body(form.body.value, []));
    else body.appendChild(el('p', { text: form.body.value }));
    preview.appendChild(body);
  }

  /* ── Gerdie's margin notes ──────────────────────────────── */

  var COMMON = { I: 1, A: 1, OK: 1, US: 1, TV: 1, PC: 1, AM: 1, PM: 1, UK: 1, EU: 1, NFL: 1, NBA: 1, FAQ: 1 };

  function note(cls, text, extra) {
    return el('div', { class: 'mnote mnote--' + cls }, [el('p', { text: text })].concat(extra || []));
  }

  function textAll() { return [form.title.value, form.summary.value, form.body.value].join('\n'); }

  function runChecks() {
    if (!checks) return;
    checks.innerHTML = '';
    var kind = form.kind.value;
    var body = form.body.value;
    var words = (body.match(/\S+/g) || []).length;
    if (!words && !form.title.value) { checks.appendChild(el('p', { class: 'muted', text: 'Start typing and I’ll keep an eye on it.' })); return; }

    checks.appendChild(note('info', words + ' words, about ' + Math.max(1, Math.round(words / 220)) + ' min to read.'));

    /* dashes: the brand rule */
    var dashes = (textAll().match(/—|–| - /g) || []).length;
    if (dashes) {
      var fix = el('button', { type: 'button', class: 'mnote__btn', text: 'Swap them for commas' });
      fix.addEventListener('click', function () {
        ['title', 'summary', 'body'].forEach(function (f) {
          form[f].value = form[f].value.replace(/\s*[—–]\s*/g, ', ').replace(/ - /g, ', ');
        });
        if (form.kind.value === 'weekly') { model = parse(form.body.value); drawBuilder(); }
        changed();
      });
      checks.appendChild(note('warn', dashes === 1 ? 'There’s a dash in here. No dashes in public copy.' : 'There are ' + dashes + ' dashes in here. No dashes in public copy.', [fix]));
    }

    /* numbers that need a source */
    if (kind !== 'weekly') {
      var numbered = body.split('\n').filter(function (l) {
        return /\d/.test(l.replace(/\[media:\d+\]/g, '').replace(/^##\s*\d+\./, '')) && !/^Source:/i.test(l) && !/https?:\/\//.test(l);
      });
      if (numbered.length) {
        checks.appendChild(note('ask', numbered.length === 1
          ? 'One line has a number in it. Got a source for it?'
          : numbered.length + ' lines have numbers in them. Got a source for each?', [
          el('p', { class: 'mnote__quote', text: '“' + numbered[0].trim().slice(0, 90) + (numbered[0].trim().length > 90 ? '…' : '') + '”' }),
        ]));
      }
    }

    /* the glossary */
    var terms = A.cache.terms || [];
    var hay = textAll().toLowerCase();
    var hits = terms.filter(function (t) {
      return new RegExp('(^|[^a-z0-9])' + t.term.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])').test(hay);
    }).map(function (t) { return t.term; });
    if (hits.length) checks.appendChild(note('ok', 'Readers can tap these for a meaning: ' + hits.slice(0, 8).join(', ') + (hits.length > 8 ? ' and more.' : '.')));

    var known = {};
    terms.forEach(function (t) { known[t.term.toUpperCase()] = 1; });
    var acr = {};
    (textAll().match(/\b[A-Z][A-Z0-9+]{1,6}\b/g) || []).forEach(function (w) { if (!COMMON[w] && !known[w]) acr[w] = 1; });
    Object.keys(acr).slice(0, 4).forEach(function (w) { checks.appendChild(addWordNote(w)); });

    if (kind === 'weekly') weeklyChecks();
  }

  /* "FCC isn't in your glossary yet." with a tiny form right there */
  function addWordNote(word) {
    var box = note('ask', word + ' isn’t in your glossary yet.');
    var open = el('button', { type: 'button', class: 'mnote__btn', text: 'Add it' });
    open.addEventListener('click', function () {
      open.remove();
      var meaning = el('textarea', { class: 'mnote__input', rows: '2', placeholder: 'What it means, the way you’d say it to a friend' });
      var save = el('button', { type: 'button', class: 'mnote__btn', text: 'Save the word' });
      save.addEventListener('click', function () {
        if (meaning.value.trim().length < 10) { meaning.focus(); return; }
        A.api('/admin/glossary', { method: 'POST', body: JSON.stringify({ term: word, meaning: meaning.value.trim() }) })
          .then(function () { A.say(word + ' added to the glossary.'); A.loadTerms(); })
          .catch(function (err) { A.say(err.message, true); });
      });
      box.appendChild(meaning);
      box.appendChild(save);
      meaning.focus();
    });
    box.appendChild(open);
    return box;
  }

  function weeklyChecks() {
    var used = A.wordsOfWeek();
    var w = model.word.term.trim();
    var me = A.editingId();
    if (w) {
      var before = (used[A.norm(w)] || []).filter(function (u) { return u.id !== me; });
      if (before.length) checks.appendChild(note('warn', '“' + w + '” was the Word of the Week on ' + before.map(function (u) { return A.day(u.at); }).join(' and ') + '. Pick another.'));
      else {
        var inGloss = (A.cache.terms || []).some(function (t) { return A.norm(t.term) === A.norm(w); });
        checks.appendChild(note('ok', inGloss ? '“' + w + '” is new as a Word of the Week. It’s already in the glossary.' : '“' + w + '” is new. It joins the glossary when you save.'));
      }
    } else checks.appendChild(note('ask', 'No Word of the Week yet.'));
    var n = model.stories.length;
    if (n < 3) checks.appendChild(note('ask', n + (n === 1 ? ' story' : ' stories') + ' so far. Three is the floor.'));
    var noSource = model.stories.filter(function (s) { return s.h && !s.src.trim(); }).length;
    if (noSource) checks.appendChild(note('warn', noSource === 1 ? 'One story has no source yet.' : noSource + ' stories have no source yet.'));
  }

  /* ── the Weekly as index cards ──────────────────────────── */

  var model = freshModel();

  function freshModel() {
    return {
      intro: '',
      short: [],
      stories: [blankStory(), blankStory(), blankStory()],
      market: 'Weekly moves run from the close on [date] to the close on [date].\n\n**Company:** up or down about X% ([source](https://)). What happened.\nWhy it matters: ',
      word: { term: '', meaning: '' },
      extra: '',
    };
  }
  function blankStory() { return { h: '', what: '', why: '', tr: '', src: '' }; }

  var LABELS = [['what', /^What it is:\s*/i], ['why', /^Why it matters(?: to you)?:\s*/i], ['tr', /^Try this:\s*/i], ['src', /^Source:\s*/i]];

  function parse(text) {
    var m = { intro: '', short: [], stories: [], market: '', word: { term: '', meaning: '' }, extra: '' };
    var lines = String(text || '').replace(/\r/g, '').split('\n');
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length && /^Love\.?$/.test(lines[lines.length - 1].trim())) lines.pop();
    var sec = 'intro', story = null, field = null;
    lines.forEach(function (line) {
      var h = line.match(/^##\s+(.*)$/);
      if (h) {
        var t = h[1].trim(), s;
        field = null;
        if (/^The short version/i.test(t)) { sec = 'short'; return; }
        if (/^Market Watch/i.test(t)) { sec = 'market'; return; }
        if ((s = t.match(/^Word of the Week:\s*(.*)$/i))) { sec = 'word'; m.word.term = s[1]; return; }
        if ((s = t.match(/^\d+\.\s*(.*)$/))) { sec = 'story'; story = blankStory(); story.h = s[1]; m.stories.push(story); return; }
        sec = 'extra'; m.extra += (m.extra ? '\n' : '') + line; return;
      }
      if (sec === 'intro') m.intro += (m.intro ? '\n' : '') + line;
      else if (sec === 'short') { var b = line.match(/^\s*[-*]\s+(.*)$/); if (b) m.short.push(b[1]); }
      else if (sec === 'market') m.market += (m.market ? '\n' : '') + line;
      else if (sec === 'word') m.word.meaning += (m.word.meaning ? '\n' : '') + line;
      else if (sec === 'extra') m.extra += '\n' + line;
      else if (sec === 'story') {
        if (!line.trim()) return;
        var hit = null;
        LABELS.forEach(function (L) { if (!hit && L[1].test(line)) hit = L; });
        if (hit) { field = hit[0]; story[field] = line.replace(hit[1], ''); }
        else if (field) story[field] += '\n' + line;
        else story.what += (story.what ? '\n' : '') + line;
      }
    });
    m.intro = m.intro.trim(); m.market = m.market.trim(); m.word.meaning = m.word.meaning.trim(); m.extra = m.extra.trim();
    if (!m.stories.length) m.stories.push(blankStory());
    return m;
  }

  function build(m) {
    var out = [];
    if (m.intro) out.push(m.intro, '');
    var shorts = m.short.filter(function (x) { return x.trim(); });
    if (shorts.length) { out.push('## The short version'); shorts.forEach(function (x) { out.push('- ' + x.trim()); }); out.push(''); }
    m.stories.forEach(function (s, i) {
      if (!s.h.trim() && !s.what.trim() && !s.why.trim()) return;
      out.push('## ' + (i + 1) + '. ' + s.h.trim());
      out.push('What it is: ' + s.what.trim());
      out.push('Why it matters to you: ' + s.why.trim());
      out.push('Try this: ' + s.tr.trim());
      if (s.src.trim()) out.push('Source: ' + s.src.trim());
      out.push('');
    });
    var market = m.market.trim();
    if (market) {
      if (!/news, not investment advice/i.test(market)) market += '\n\nThis is news, not investment advice.';
      out.push('## Market Watch', market, '');
    }
    if (m.extra) out.push(m.extra, '');
    if (m.word.term.trim()) out.push('## Word of the Week: ' + m.word.term.trim(), m.word.meaning.trim(), '');
    out.push('Love.');
    return out.join('\n');
  }

  function syncBody() { form.body.value = build(model); changed(); }

  function field(label, value, onInput, opts) {
    opts = opts || {};
    var input = el(opts.area ? 'textarea' : 'input', { class: 'icard__in' + (opts.cls ? ' ' + opts.cls : ''), placeholder: opts.ph || '', rows: opts.rows || '2' });
    input.value = value;
    input.addEventListener('input', function () { onInput(input.value); syncBody(); });
    return el('label', { class: 'icard__field' }, [el('span', { class: 'icard__label', text: label }), input]);
  }

  var dragFrom = -1;
  function drawBuilder() {
    builderBox.innerHTML = '';
    builderBox.appendChild(el('p', { class: 'cards__lead', text: 'Each story is a card. Fill them in and the issue writes itself in the right format. Drag a card, or use the arrows, to reorder.' }));

    model.stories.forEach(function (s, i) {
      var up = el('button', { type: 'button', class: 'icard__mini', 'aria-label': 'Move story ' + (i + 1) + ' up', text: '↑' });
      var down = el('button', { type: 'button', class: 'icard__mini', 'aria-label': 'Move story ' + (i + 1) + ' down', text: '↓' });
      var drop = el('button', { type: 'button', class: 'icard__mini', 'aria-label': 'Remove story ' + (i + 1), text: '×' });
      up.disabled = i === 0; down.disabled = i === model.stories.length - 1;
      up.addEventListener('click', function () { move(i, i - 1); });
      down.addEventListener('click', function () { move(i, i + 1); });
      drop.addEventListener('click', function () {
        if ((s.h || s.what) && !window.confirm('Remove this story card?')) return;
        model.stories.splice(i, 1);
        if (!model.stories.length) model.stories.push(blankStory());
        drawBuilder(); syncBody();
      });
      var card = el('div', { class: 'icard', draggable: 'true', style: '--r:' + [-0.6, 0.5, -0.3, 0.7][i % 4] + 'deg' }, [
        el('div', { class: 'icard__top' }, [el('span', { class: 'icard__num', text: 'Story ' + (i + 1) }), el('span', { class: 'icard__tools' }, [up, down, drop])]),
        field('Headline', s.h, function (v) { s.h = v; }, { ph: 'The way you would say it out loud', cls: 'icard__in--head' }),
        field('What it is', s.what, function (v) { s.what = v; }, { area: true }),
        field('Why it matters to you', s.why, function (v) { s.why = v; }, { area: true }),
        field('Try this', s.tr, function (v) { s.tr = v; }, { area: true }),
        field('Source', s.src, function (v) { s.src = v; }, { ph: '[Name of the source](https://)' }),
      ]);
      card.addEventListener('dragstart', function (e) { dragFrom = i; card.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; });
      card.addEventListener('dragend', function () { card.classList.remove('is-drag'); });
      card.addEventListener('dragover', function (e) { e.preventDefault(); card.classList.add('is-over'); });
      card.addEventListener('dragleave', function () { card.classList.remove('is-over'); });
      card.addEventListener('drop', function (e) { e.preventDefault(); card.classList.remove('is-over'); if (dragFrom >= 0 && dragFrom !== i) move(dragFrom, i); dragFrom = -1; });
      builderBox.appendChild(card);
    });

    var add = el('button', { type: 'button', class: 'icard icard--add', text: '+ Add a story card' });
    add.addEventListener('click', function () { model.stories.push(blankStory()); drawBuilder(); syncBody(); builderBox.querySelectorAll('.icard')[model.stories.length - 1].querySelector('input').focus(); });
    builderBox.appendChild(add);

    builderBox.appendChild(el('div', { class: 'icard icard--market' }, [
      el('div', { class: 'icard__top' }, [el('span', { class: 'icard__num', text: 'Market Watch' })]),
      field('The moves, and why each matters', model.market, function (v) { model.market = v; }, { area: true, rows: '6' }),
      el('p', { class: 'icard__note', text: '“This is news, not investment advice.” is added for you if it’s missing.' }),
    ]));

    var wordCard = el('div', { class: 'icard icard--word' }, [
      el('div', { class: 'icard__top' }, [el('span', { class: 'icard__num', text: 'Word of the Week' })]),
      field('The word', model.word.term, function (v) { model.word.term = v; }, { ph: 'One word or phrase readers trip on' }),
      field('What it means, the way you would say it to a friend', model.word.meaning, function (v) { model.word.meaning = v; }, { area: true, rows: '3' }),
    ]);
    builderBox.appendChild(wordCard);
    builderBox.appendChild(el('p', { class: 'icard__note', text: 'It closes with “Love.” on its own line, automatically. The raw text is under the cards if you ever need it.' }));
  }

  function move(from, to) {
    if (to < 0 || to >= model.stories.length) return;
    var s = model.stories.splice(from, 1)[0];
    model.stories.splice(to, 0, s);
    drawBuilder(); syncBody();
  }

  /* the raw text box, under the cards, for edge cases */
  var rawToggle = el('button', { type: 'button', class: 'tool', text: 'Show the raw text' });
  rawToggle.addEventListener('click', function () {
    var open = bodyWrap.classList.toggle('is-open');
    rawToggle.textContent = open ? 'Hide the raw text' : 'Show the raw text';
  });
  bodyWrap.parentNode.insertBefore(rawToggle, bodyWrap);
  rawToggle.classList.add('raw-toggle');
  form.body.addEventListener('change', function () { if (form.kind.value === 'weekly') { model = parse(form.body.value); drawBuilder(); } });

  /* ── autosave, unsaved changes, and the publish moment ─── */

  var baseline = '';
  function snapshot() { return [form.kind.value, form.title.value, form.summary.value, form.body.value].join('\u0001'); }
  function key() { return 'trh-desk-' + (A.editingId() || 'new'); }
  function setBaseline() { baseline = snapshot(); }
  A.onLeave(function () { return snapshot() !== baseline; });
  window.addEventListener('beforeunload', function (e) { if (snapshot() !== baseline) { e.preventDefault(); e.returnValue = ''; } });

  var keep = debounce(function () {
    if (snapshot() === baseline) return;
    try {
      localStorage.setItem(key(), JSON.stringify({ kind: form.kind.value, title: form.title.value, summary: form.summary.value, body: form.body.value, at: new Date().toISOString() }));
      if (saved) saved.textContent = 'Kept on this device, ' + new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    } catch (e) { /* no storage */ }
  }, 700);
  var checkSoon = debounce(runChecks, 350);
  function changed() { keep(); checkSoon(); }
  ['title', 'summary', 'body'].forEach(function (f) { form[f].addEventListener('input', changed); });

  function offerRestore() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(key()) || 'null'); } catch (e) { raw = null; }
    if (!raw || (!raw.title && !raw.body)) return;
    if (form.title.value || form.body.value.trim() && form.kind.value !== 'weekly') return;
    var box = el('div', { class: 'mnote mnote--ask' }, [el('p', { text: 'You were writing “' + (raw.title || 'something untitled') + '”. Pick up where you left off?' })]);
    var yes = el('button', { type: 'button', class: 'mnote__btn', text: 'Pick it back up' });
    var no = el('button', { type: 'button', class: 'mnote__btn mnote__btn--quiet', text: 'Start fresh' });
    yes.addEventListener('click', function () {
      setKind(raw.kind || 'write');
      form.title.value = raw.title || ''; form.summary.value = raw.summary || ''; form.body.value = raw.body || '';
      if (form.kind.value === 'weekly') { model = parse(form.body.value); drawBuilder(); }
      box.remove(); runChecks();
    });
    no.addEventListener('click', function () { try { localStorage.removeItem(key()); } catch (e) { /* fine */ } box.remove(); });
    box.appendChild(yes); box.appendChild(no);
    checks.insertBefore(box, checks.firstChild);
  }

  document.addEventListener('trh:admin-saved', function (e) {
    var d = e.detail || {};
    try { localStorage.removeItem('trh-desk-' + (d.id || 'new')); localStorage.removeItem('trh-desk-new'); } catch (err) { /* fine */ }
    /* a new Word of the Week joins the glossary */
    if (d.note && d.note.kind === 'weekly') {
      var m = parse(d.note.body);
      var term = m.word.term.trim();
      var known = (A.cache.terms || []).some(function (t) { return A.norm(t.term) === A.norm(term); });
      var meaning = m.word.meaning.replace(/\s+/g, ' ').trim().slice(0, 400);
      if (term && !known && meaning.length >= 10) {
        A.api('/admin/glossary', { method: 'POST', body: JSON.stringify({ term: term, meaning: meaning }) })
          .then(function () { A.say('Saved, and “' + term + '” joined the glossary.'); A.loadTerms(); })
          .catch(function () { /* the issue is saved either way */ });
      }
    }
    /* the moment: it slides onto the pile, or folds into an envelope */
    form.classList.remove('is-filed');
    void form.offsetWidth;
    form.classList.add('is-filed');
    setTimeout(function () { form.classList.remove('is-filed'); }, 1100);
    setKind(form.kind.value);
    showTab('write');
    setBaseline();
    if (saved) saved.textContent = '';
  });

  document.addEventListener('trh:admin-editing', function () {
    setKind(form.kind.value, true);
    showTab('write');
    setBaseline();
    runChecks();
  });

  /* quick start buttons on Today and Notes */
  document.addEventListener('click', function (e) {
    var q = e.target.closest('[data-quick]');
    if (!q) return;
    e.preventDefault();
    A.go('write');
    if (A.editingId() || form.title.value || form.body.value.trim()) {
      if (snapshot() !== baseline && !window.confirm('Start a new note? What you have now is kept on this device.')) return;
      A.resetNoteForm();
    }
    var kind = q.getAttribute('data-quick') === 'weekly' ? 'weekly' : 'write';
    if (kind === 'weekly') form.body.value = '';
    setKind(kind);
    setBaseline();
    form.title.focus();
  });

  document.addEventListener('trh:admin-go', function (e) { if (e.detail === 'write') { runChecks(); offerRestore(); } });
  document.addEventListener('trh:admin-data', function (e) { if (e.detail === 'terms' || e.detail === 'notes') checkSoon(); });

  /* the title wraps and grows instead of running off the page */
  function growTitle() { form.title.style.height = 'auto'; form.title.style.height = form.title.scrollHeight + 'px'; }
  form.title.addEventListener('input', growTitle);
  form.title.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); form.summary.focus(); } });
  document.addEventListener('trh:admin-editing', function () { setTimeout(growTitle, 0); });
  document.addEventListener('trh:admin-go', function (e) { if (e.detail === 'write') setTimeout(growTitle, 0); });

  setKind(form.kind.value, true);
  setBaseline();
})();

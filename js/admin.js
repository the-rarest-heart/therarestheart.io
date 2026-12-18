/**
 * The Commons — moderation.
 * The token lives in sessionStorage, so it's gone when the tab closes.
 */
(function () {
  'use strict';

  var KEY = 'trh-admin-token';
  var gate = document.querySelector('[data-gate]');
  var panel = document.querySelector('[data-mod]');
  var rows = document.querySelector('[data-rows]');
  var status = document.querySelector('[data-status]');
  var roomSelect = document.querySelector('[data-room-filter]');

  function token() { try { return sessionStorage.getItem(KEY) || ''; } catch (e) { return ''; } }

  function api(path, options) {
    options = options || {};
    options.headers = Object.assign({ 'content-type': 'application/json', 'x-admin-token': token() }, options.headers || {});
    return fetch('/api' + path, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Request failed (' + res.status + ').');
        return data;
      });
    });
  }

  /* Every action answers with a small message in the corner. */
  var toastEl = document.querySelector('[data-toast]');
  var toastTimer = 0;
  function say(message, bad) {
    if (status) status.textContent = message || '';
    if (!toastEl || !message) return;
    toastEl.textContent = message;
    toastEl.classList.toggle('is-bad', !!bad);
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, bad ? 6000 : 3200);
  }

  /* ── the shell: one section on screen at a time ─────────── */

  var SECTIONS = ['today', 'write', 'notes', 'commons', 'glossary', 'subscribers'];
  var leaving = null;   /* set by the writing desk when a draft is unsaved */
  function go(name, quiet) {
    if (SECTIONS.indexOf(name) < 0) name = 'today';
    var current = location.hash.replace('#', '') || 'today';
    if (current === 'write' && name !== 'write' && leaving && leaving() &&
        !window.confirm('You have unsaved changes in Write. Leave them? Your draft is kept on this device.')) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-sec]'), function (sec) {
      sec.hidden = sec.getAttribute('data-sec') !== name;
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-office-nav] [data-go]'), function (b) {
      if (b.getAttribute('data-go') === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    if (!quiet) window.scrollTo(0, 0);
    document.dispatchEvent(new CustomEvent('trh:admin-go', { detail: name }));
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-go]');
    if (b) { e.preventDefault(); go(b.getAttribute('data-go')); }
  });
  window.addEventListener('hashchange', function () { go(location.hash.replace('#', ''), true); });

  var cache = { threads: null, notes: null, terms: null, subs: null };
  function share(kind, data) {
    cache[kind] = data;
    document.dispatchEvent(new CustomEvent('trh:admin-data', { detail: kind }));
  }

  var ROOM_NAMES = { ask: 'Ask anything', time: 'Time back', setup: 'Show your setup', comply: 'Compliance corner', wins: 'Wins and warnings', build: 'Build along' };
  function ago(iso) {
    if (!iso) return '';
    var mins = Math.round((Date.now() - new Date(iso)) / 60000);
    if (mins < 60) return mins <= 1 ? 'just now' : mins + ' min ago';
    var h = Math.round(mins / 60);
    if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    var d = Math.round(h / 24);
    if (d < 30) return d + (d === 1 ? ' day ago' : ' days ago');
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /* a small "More" menu so the dangerous buttons are one step away */
  function more(items) {
    var d = el('details', { class: 'more' }, [el('summary', { text: 'More', 'aria-label': 'More actions' })]);
    var box = el('div', { class: 'more__menu' });
    items.forEach(function (i) { if (i) box.appendChild(i); });
    d.appendChild(box);
    return d;
  }

  /* segmented filter buttons */
  function seg(root, onChange) {
    if (!root) return function () { return 'all'; };
    var value = 'all';
    root.addEventListener('click', function (e) {
      var b = e.target.closest('[data-v]');
      if (!b) return;
      value = b.getAttribute('data-v');
      Array.prototype.forEach.call(root.querySelectorAll('[data-v]'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      onChange();
    });
    return function () { return value; };
  }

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

  function button(label, kind, onClick) {
    var b = el('button', { class: 'btn btn--small ' + kind, type: 'button', text: label });
    b.addEventListener('click', onClick);
    return b;
  }

  function patch(id, body, after) {
    api('/admin/threads/' + id, { method: 'PATCH', body: JSON.stringify(body) })
      .then(function () { say(after); load(); })
      .catch(function (err) { say(err.message, true); });
  }

  var threadQ = document.querySelector('[data-threads-q]');
  var lastThreads = [];
  var threadStatus = seg(document.querySelector('[data-threads-status]'), function () { render(lastThreads); });
  if (threadQ) threadQ.addEventListener('input', function () { render(lastThreads); });

  function render(all) {
    rows.innerHTML = '';
    var want = threadStatus();
    var q = threadQ ? threadQ.value.trim().toLowerCase() : '';
    var threads = all.filter(function (t) {
      if (want === 'unanswered' && (t.replyCount || t.status === 'hidden')) return false;
      if (want === 'open' && t.status !== 'open') return false;
      if (want === 'answered' && t.status !== 'answered') return false;
      if (want === 'hidden' && t.status !== 'hidden') return false;
      if (q && (t.title + ' ' + t.body + ' ' + t.author).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });

    var sub = document.querySelector('[data-commons-sub]');
    if (sub) {
      var waiting = all.filter(function (t) { return !t.replyCount && t.status !== 'hidden'; }).length;
      sub.textContent = all.length + (all.length === 1 ? ' thread' : ' threads') + ', ' + waiting + ' with no replies yet.';
    }

    if (!threads.length) {
      rows.appendChild(el('p', { class: 'empty', text: all.length ? 'Nothing matches that filter.' : 'No threads on this board yet.' }));
      return;
    }

    threads.forEach(function (t) {
      var hidden = t.status === 'hidden';

      var repliesBox = el('div', { class: 'inbox__replies' });
      repliesBox.hidden = true;

      function loadReplies() {
        repliesBox.innerHTML = '';
        fetch('/api/threads/' + t.id)
          .then(function (res) { return res.json(); })
          .then(function (data) {
            if (!data.replies || !data.replies.length) {
              repliesBox.appendChild(el('p', { class: 'muted', text: 'No replies on this one yet.' }));
              return;
            }
            data.replies.forEach(function (r) {
              var hide = button('Hide', 'btn--ghost', function () {
                api('/admin/replies/' + r.id, { method: 'PATCH', body: JSON.stringify({ status: 'hidden' }) })
                  .then(function () { say('Reply hidden.'); loadReplies(); })
                  .catch(function (err) { say(err.message, true); });
              });
              var del = button('Delete reply', 'btn--danger', function () {
                if (!window.confirm('Delete the reply from ' + r.author + '? This cannot be undone.')) return;
                api('/admin/replies/' + r.id, { method: 'DELETE' })
                  .then(function () { say('Reply deleted.'); loadReplies(); load(); })
                  .catch(function (err) { say(err.message, true); });
              });
              var replyFiles = filesPanel('reply', r.id);

              repliesBox.appendChild(el('div', { class: 'reply-row' }, [
                el('div', { class: 'reply-row__main' }, [
                  el('p', { class: 'reply-row__who', text: r.author + ', ' + ago(r.createdAt) }),
                  el('p', { class: 'reply-row__text', text: r.body.slice(0, 280) + (r.body.length > 280 ? '\u2026' : '') }),
                  replyFiles.box,
                ]),
                el('div', { class: 'reply-row__acts' }, [hide, more([button('Files', 'btn--ghost', replyFiles.toggle), del])]),
              ]));
            });
          })
          .catch(function () {
            repliesBox.appendChild(el('p', { class: 'muted form-error', text: 'Could not load the replies.' }));
          });
      }

      var threadFiles = filesPanel('thread', t.id);

      // Edit opens a proper form here: title, words, and files to add. Files
      // already on the thread are listed underneath, where they can be
      // captioned, hidden or deleted.
      var editor = el('div', { class: 'inbox__editor stack stack--sm' });
      editor.hidden = true;
      var titleIn = el('input', { type: 'text', class: 'input', maxlength: '120', value: t.title });
      var bodyIn = el('textarea', { class: 'input', rows: '8' });
      bodyIn.value = t.body;
      var uploadRoot = el('div');
      var currentFiles = filesPanel('thread', t.id);
      var editNote = el('p', { class: 'muted', hidden: 'hidden' });
      var picker = null;

      function openEditor() {
        if (!picker) picker = window.TRHMedia.picker(uploadRoot, { admin: true, token: token() });
        currentFiles.box.hidden = true;
        currentFiles.toggle();
      }

      var saveEdit = button('Save changes', 'btn--primary', function () {
        var payload = { title: titleIn.value, body: bodyIn.value };
        if (picker) Object.assign(payload, picker.payload());
        editNote.hidden = false; editNote.className = 'muted'; editNote.textContent = 'Saving\u2026';
        api('/admin/threads/' + t.id, { method: 'PATCH', body: JSON.stringify(payload) })
          .then(function () { say('Thread saved.'); load(); })
          .catch(function (err) {
            editNote.className = 'muted form-error';
            editNote.textContent = err.message;
          });
      });
      var cancelEdit = button('Cancel', 'btn--ghost', function () { editor.hidden = true; if (picker) picker.reset(); });

      [
        el('label', { text: 'Title' }), titleIn,
        el('label', { text: 'The post' }), bodyIn,
        el('p', { class: 'muted', text: 'Already on this thread (caption, hide or delete them here):' }),
        currentFiles.box,
        el('label', { text: 'Add photos or videos' }), uploadRoot,
        editNote,
        el('div', { class: 'pills' }, [saveEdit, cancelEdit]),
      ].forEach(function (n) { editor.appendChild(n); });

      var toggleReplies = function () {
        var opening = repliesBox.hidden;
        repliesBox.hidden = !opening;
        row.classList.toggle('is-open', opening);
        if (opening) loadReplies();
      };

      var acts = el('div', { class: 'inbox__acts' }, [
        el('a', { class: 'btn btn--small btn--ghost', href: 'thread.html?id=' + t.id + '#reply', target: '_blank', rel: 'noopener', text: t.replyCount ? 'Open' : 'Answer it' }),
        button(t.status === 'answered' ? 'Mark open' : 'Mark answered', 'btn--ghost', function () {
          patch(t.id, { status: t.status === 'answered' ? 'open' : 'answered' }, t.status === 'answered' ? 'Marked open.' : 'Marked answered.');
        }),
        button(t.newHere ? 'Unpin' : 'Pin', 'btn--ghost', function () {
          patch(t.id, { newHere: !t.newHere }, t.newHere ? 'Unpinned.' : 'Pinned to the top of its board.');
        }),
        button(hidden ? 'Unhide' : 'Hide', 'btn--ghost', function () {
          patch(t.id, { status: hidden ? 'open' : 'hidden' }, hidden ? 'Thread is visible again.' : 'Thread hidden.');
        }),
        more([
          button('Edit', 'btn--ghost', function () {
            editor.hidden = !editor.hidden;
            if (!editor.hidden) openEditor();
          }),
          button('Files', 'btn--ghost', threadFiles.toggle),
          button('Delete thread', 'btn--danger', function () {
            if (!window.confirm('Delete "' + t.title + '" and all its replies? This cannot be undone.')) return;
            api('/admin/threads/' + t.id, { method: 'DELETE' })
              .then(function () { say('Thread deleted.'); load(); })
              .catch(function (err) { say(err.message, true); });
          }),
        ]),
      ]);

      var chips = el('div', { class: 'chips' }, [
        el('span', { class: 'chip chip--room room-tint--' + t.room, text: ROOM_NAMES[t.room] || t.room }),
        !t.replyCount && !hidden ? el('span', { class: 'chip chip--warn', text: 'No replies' }) : null,
        t.status === 'answered' ? el('span', { class: 'chip chip--ok', text: 'Answered' }) : null,
        hidden ? el('span', { class: 'chip chip--muted', text: 'Hidden' }) : null,
        t.newHere ? el('span', { class: 'chip chip--pin', text: 'Pinned' }) : null,
      ]);

      var head = el('button', { class: 'inbox__head', type: 'button', 'aria-expanded': 'false' }, [
        el('span', { class: 'inbox__title', text: t.title }),
        el('span', { class: 'inbox__meta', text: t.author + (t.email ? ' (' + t.email + ')' : '') + ', ' + ago(t.createdAt) + ', ' + t.replyCount + (t.replyCount === 1 ? ' reply' : ' replies') }),
        el('span', { class: 'inbox__body', text: t.body.slice(0, 200) + (t.body.length > 200 ? '\u2026' : '') }),
      ]);
      head.addEventListener('click', function () {
        head.setAttribute('aria-expanded', repliesBox.hidden ? 'true' : 'false');
        toggleReplies();
      });

      var row = el('article', { class: 'inbox__row', 'data-hidden': hidden ? 'true' : 'false' }, [
        el('div', { class: 'inbox__top' }, [chips, acts]),
        head,
        editor,
        threadFiles.box,
        repliesBox,
      ]);
      rows.appendChild(row);
    });
  }

  function load() {
    var room = roomSelect ? roomSelect.value : 'all';
    api('/admin/threads?room=' + encodeURIComponent(room))
      .then(function (data) {
        lastThreads = data.threads;
        render(data.threads);
        if (room === 'all') share('threads', data.threads);
      })
      .catch(function (err) {
        say(err.message, true);
        if (/not authorised/i.test(err.message)) {
          lock('That token was not accepted. The live site and the preview on localhost each have their own token, so use the one for the address you are on.');
        }
      });
  }

  /* ── the files on a post ──────────────────────────────── */

  /**
   * One collapsible panel listing the media on a post, with a caption field,
   * Hide and Delete on each. Threads, replies and notes all use it, so a photo
   * is moderated the same way wherever it was posted.
   */
  function filesPanel(kind, id, onChange, numbered) {
    var box = el('div', { class: 'stack stack--sm' });
    box.hidden = true;

    function load() {
      box.innerHTML = '';
      api('/admin/attachments?kind=' + kind + '&id=' + id)
        .then(function (data) {
          if (!data.attachments.length) {
            box.appendChild(el('p', { class: 'muted', text: 'No files on this one.' }));
            return;
          }

          var placed = 0;
          data.attachments.forEach(function (a) {
            var spot = numbered && a.status !== 'hidden' ? ++placed : 0;
            var caption = el('input', {
              type: 'text',
              class: 'input input--small',
              placeholder: 'Caption (optional)',
              value: a.caption || '',
              maxlength: '300',
            });

            var save = button('Save caption', 'btn--ghost', function () {
              api('/admin/attachments/' + a.id, {
                method: 'PATCH',
                body: JSON.stringify({ caption: caption.value }),
              })
                .then(function () { say('Caption saved.'); })
                .catch(function (err) { say(err.message, true); });
            });

            var hide = button(a.status === 'hidden' ? 'Unhide' : 'Hide', 'btn--ghost', function () {
              api('/admin/attachments/' + a.id, {
                method: 'PATCH',
                body: JSON.stringify({ status: a.status === 'hidden' ? 'visible' : 'hidden' }),
              })
                .then(function () { say(a.status === 'hidden' ? 'File is visible again.' : 'File hidden.'); load(); })
                .catch(function (err) { say(err.message, true); });
            });

            var del = button('Delete', 'btn--danger', function () {
              if (!window.confirm('Delete ' + a.filename + '? The file itself goes too, and that cannot be undone.')) return;
              api('/admin/attachments/' + a.id, { method: 'DELETE' })
                .then(function () { say('File deleted.'); load(); if (onChange) onChange(); })
                .catch(function (err) { say(err.message, true); });
            });

            box.appendChild(el('div', { class: 'mod-row', 'data-hidden': a.status === 'hidden' ? 'true' : 'false' }, [
              el('div', { class: 'mod-row__main' }, [
                el('strong', { text: a.filename }),
                el('p', { class: 'muted', text: a.media + ' · ' + window.TRHMedia.size(a.bytes) + ' · ' + a.status + (spot ? ' · put [media:' + spot + '] on a line of its own to place it' : '') }),
                caption,
              ]),
              el('div', { class: 'mod-row__acts' }, [
                el('a', { class: 'btn btn--small btn--ghost', href: a.previewUrl || a.url, target: '_blank', rel: 'noopener', text: 'View' }),
                save, hide, del,
              ]),
            ]));
          });
        })
        .catch(function (err) {
          box.appendChild(el('p', { class: 'muted form-error', text: err.message }));
        });
    }

    return {
      box: box,
      toggle: function () {
        var opening = box.hidden;
        box.hidden = !opening;
        if (opening) load();
      },
    };
  }

  /* ── field notes ──────────────────────────────────────── */

  var noteForm = document.querySelector('[data-note-form]');
  var noteRows = document.querySelector('[data-note-rows]');
  var noteNote = noteForm && noteForm.querySelector('[data-note-note]');
  var noteMode = document.querySelector('[data-note-mode]');
  var buildField = document.querySelector('[data-build-state]');
  var cancelBtn = document.querySelector('[data-note-cancel]');
  var noteUpload = document.querySelector('[data-note-upload]');
  var noteExisting = document.querySelector('[data-note-existing]');
  var notePicker = null;
  var editingId = null;

  function tellNote(message, bad) {
    if (!noteNote) return;
    noteNote.textContent = message || '';
    noteNote.className = 'muted' + (bad ? ' form-error' : '');
    noteNote.hidden = !message;
  }

  var weeklyHelp = document.querySelector('[data-weekly-help]');
  var weeklyTemplate = document.querySelector('[data-weekly-template]');

  // Three stories is the floor; copy a story block for a fourth or fifth.
  var WEEKLY_TEMPLATE = [
    '## The short version',
    '- First thing, in one line',
    '- Second thing, in one line',
    '- Third thing, in one line',
    '',
    '## 1. Headline, the way you would say it out loud',
    'What it is: ',
    'Why it matters to you: ',
    'Try this: ',
    'Source: [Name of the source](https://)',
    '',
    '## 2. Headline',
    'What it is: ',
    'Why it matters to you: ',
    'Try this: ',
    'Source: [Name of the source](https://)',
    '',
    '## 3. Headline',
    'What it is: ',
    'Why it matters to you: ',
    'Try this: ',
    'Source: [Name of the source](https://)',
    '',
    '## Market Watch',
    'Weekly moves run from the close on [date] to the close on [date].',
    '',
    '**Company:** up or down about X% ([source](https://)). What happened.',
    'Why it matters: ',
    '',
    'This is news, not investment advice.',
    '',
    '## Word of the Week: the word',
    'What it means, the way you would say it to a friend. Then add it to Gerdie\u2019s glossary.',
  ].join('\n');

  function toggleBuildField() {
    if (buildField) buildField.hidden = noteForm.kind.value !== 'build';
    if (weeklyHelp) weeklyHelp.hidden = noteForm.kind.value !== 'weekly';
  }

  var dateWas = '';

  function resetNoteForm() {
    editingId = null;
    dateWas = '';
    noteForm.reset();
    if (notePicker) notePicker.reset();
    if (noteExisting) noteExisting.innerHTML = '';
    toggleBuildField();
    if (noteMode) noteMode.textContent = 'Write a note';
    if (cancelBtn) cancelBtn.hidden = true;
    tellNote('');
  }

  function noteBody(status) {
    var payload = {
      kind: noteForm.kind.value,
      title: noteForm.title.value,
      summary: noteForm.summary.value,
      body: noteForm.body.value,
      buildState: noteForm.kind.value === 'build' ? noteForm.buildState.value : '',
      status: status,
    };
    // Only sent when it was changed, so an ordinary edit keeps the exact time it went up.
    if (noteForm.publishedDate.value && noteForm.publishedDate.value !== dateWas) {
      payload.publishedDate = noteForm.publishedDate.value;
    }
    // Files uploaded in this editing session; the ones already on the note are
    // managed from its row below, where they can be captioned or taken off.
    if (notePicker) Object.assign(payload, notePicker.payload());
    return payload;
  }

  function saveNote(status) {
    tellNote(status === 'published' ? 'Publishing\u2026' : 'Saving\u2026');

    var path = editingId ? '/admin/notes/' + editingId : '/admin/notes';
    var method = editingId ? 'PATCH' : 'POST';

    api(path, { method: method, body: JSON.stringify(noteBody(status)) })
      .then(function (res) {
        var sent = noteBody(status);
        var wasId = editingId;
        resetNoteForm();
        say(status === 'published' ? (sent.kind === 'weekly' ? 'Saved. Email it from Notes when it is ready.' : 'Published. It is on the site now.') : 'Saved as a draft.');
        document.dispatchEvent(new CustomEvent('trh:admin-saved', { detail: { note: sent, id: wasId || (res && res.id), status: status } }));
        loadNotes();
      })
      .catch(function (err) { tellNote(err.message, true); });
  }

  function editNote(n) {
    editingId = n.id;
    noteForm.kind.value = n.kind;
    noteForm.title.value = n.title;
    noteForm.summary.value = n.summary || '';
    noteForm.body.value = n.body;
    if (n.buildState) noteForm.buildState.value = n.buildState;
    // The date as it is shown on the site (the reader's own calendar day).
    var shown = n.publishedAt ? new Date(n.publishedAt) : null;
    dateWas = shown
      ? shown.getFullYear() + '-' + String(shown.getMonth() + 1).padStart(2, '0') + '-' + String(shown.getDate()).padStart(2, '0')
      : '';
    noteForm.publishedDate.value = dateWas;
    toggleBuildField();
    if (noteMode) noteMode.textContent = 'Editing';
    if (cancelBtn) cancelBtn.hidden = false;
    tellNote('');
    // The files already on this note, right here, so nothing has to be hunted
    // for in the list below. Each visible one says which [media:N] places it.
    if (noteExisting) {
      noteExisting.innerHTML = '';
      var existing = filesPanel('note', n.id, null, true);
      noteExisting.appendChild(el('p', { class: 'muted', text: 'Already on this note (hide, delete or caption them here):' }));
      noteExisting.appendChild(existing.box);
      existing.toggle();
    }
    go('write');
    document.dispatchEvent(new CustomEvent('trh:admin-editing', { detail: n }));
  }

  var notesQ = document.querySelector('[data-notes-q]');
  var notesKind = seg(document.querySelector('[data-notes-kind]'), function () { drawNotes(); });
  var notesStatus = seg(document.querySelector('[data-notes-status]'), function () { drawNotes(); });
  if (notesQ) notesQ.addEventListener('input', function () { drawNotes(); });

  var KIND = { write: 'Writing', build: 'Build log', find: 'Research', weekly: 'Gerdie\u2019s Weekly' };
  function day(iso) {
    return iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  }

  function noteActions(n) {
    var live = n.status === 'published';
    var weekly = n.kind === 'weekly';
    var waiting = live && n.publishedAt && n.publishedAt > new Date().toISOString();
    var noteFiles = filesPanel('note', n.id);
    var mail = !weekly ? [] : [
      button('Preview the email', 'btn--ghost', function () {
        api('/admin/notes/' + n.id + '/preview')
          .then(function (m) {
            var tab = window.open('', '_blank');
            if (!tab) { say('Your browser blocked the preview tab. Allow pop-ups for this page.', true); return; }
            tab.document.open(); tab.document.write(m.html); tab.document.close();
          })
          .catch(function (err) { say(err.message, true); });
      }),
      button('Send me a test', 'btn--ghost', function () {
        var remembered = '';
        try { remembered = sessionStorage.getItem('trh-test-to') || ''; } catch (e) { /* ask each time */ }
        var to = window.prompt('Send the test to which address?', remembered || 'info@therarestheart.io');
        if (!to) return;
        try { sessionStorage.setItem('trh-test-to', to); } catch (e) { /* fine */ }
        say('Sending a test\u2026');
        api('/admin/notes/' + n.id + '/test', { method: 'POST', body: JSON.stringify({ to: to }) })
          .then(function () { say('Test sent to ' + to + '. Check the inbox, and the spam folder.'); })
          .catch(function (err) { say(err.message, true); });
      }),
      n.emailedAt ? null : button('Email it to subscribers', 'btn--primary', function () {
        api('/admin/subscribers')
          .then(function (subs) {
            var who = subs.count === 1 ? '1 person' : subs.count + ' people';
            if (!window.confirm('Email "' + n.title + '" to ' + who + ' now?\n\nThis cannot be taken back. It reaches the site 6 days from now.')) return null;
            say('Sending\u2026');
            return api('/admin/notes/' + n.id + '/send', { method: 'POST', body: '{}' })
              .then(function (r) {
                say('Sent to ' + (r.sent === 1 ? '1 person' : r.sent + ' people') + '. It reaches the site on ' + day(r.siteAt) + '.');
                loadNotes();
              });
          })
          .catch(function (err) { say(err.message, true); });
      }),
    ];
    return {
      files: noteFiles,
      el: el('div', { class: 'trow__acts' }, [
        button('Edit', 'btn--ghost', function () { editNote(n); }),
        live && !waiting ? el('a', { class: 'btn btn--small btn--ghost', href: 'note.html?n=' + n.slug, target: '_blank', rel: 'noopener', text: 'View' }) : null,
        more(mail.concat([
          button(live ? 'Unpublish' : (weekly ? 'Put on the site now' : 'Publish'), 'btn--ghost', function () {
            api('/admin/notes/' + n.id, { method: 'PATCH', body: JSON.stringify({ status: live ? 'draft' : 'published' }) })
              .then(function () { say(live ? 'Back to draft.' : 'Published.'); loadNotes(); })
              .catch(function (err) { say(err.message, true); });
          }),
          button('Files', 'btn--ghost', function () { noteFiles.toggle(); }),
          button('Delete note', 'btn--danger', function () {
            if (!window.confirm('Delete "' + n.title + '"? This cannot be undone.')) return;
            api('/admin/notes/' + n.id, { method: 'DELETE' })
              .then(function () { say('Deleted.'); loadNotes(); })
              .catch(function (err) { say(err.message, true); });
          }),
        ])),
      ]),
    };
  }

  function drawNotes() {
    var all = cache.notes || [];
    noteRows.innerHTML = '';
    var sub = document.querySelector('[data-notes-sub]');
    if (sub) {
      var live = all.filter(function (n) { return n.status === 'published'; }).length;
      sub.textContent = live + ' live, ' + (all.length - live) + (all.length - live === 1 ? ' draft.' : ' drafts.');
    }
    var k = notesKind(), st = notesStatus(), q = notesQ ? notesQ.value.trim().toLowerCase() : '';
    var list = all.filter(function (n) {
      if (k !== 'all' && n.kind !== k) return false;
      if (st === 'live' && n.status !== 'published') return false;
      if (st === 'draft' && n.status === 'published') return false;
      if (q && n.title.toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    if (!list.length) {
      noteRows.appendChild(el('p', { class: 'empty', text: all.length ? 'Nothing matches that filter.' : 'Nothing written yet. Pick something up in Write.' }));
      return;
    }
    list.forEach(function (n) {
      var live = n.status === 'published';
      var waiting = live && n.publishedAt && n.publishedAt > new Date().toISOString();
      var state = waiting ? ['On the site ' + day(n.publishedAt), 'chip--pin'] : live ? ['Live', 'chip--ok'] : ['Draft', 'chip--muted'];
      var acts = noteActions(n);
      noteRows.appendChild(el('div', { class: 'trow' }, [
        el('div', { class: 'trow__main' }, [
          el('button', { class: 'trow__title', type: 'button', text: n.title }),
          el('div', { class: 'chips' }, [
            el('span', { class: 'chip chip--kind kind--' + n.kind, text: KIND[n.kind] || n.kind }),
            el('span', { class: 'chip ' + state[1], text: state[0] }),
            n.buildState ? el('span', { class: 'chip', text: n.buildState }) : null,
            n.emailedAt ? el('span', { class: 'chip chip--ok', text: 'Emailed ' + day(n.emailedAt) }) : null,
            el('span', { class: 'trow__when', text: (n.publishedAt ? day(n.publishedAt) : 'Not published') + ', ' + n.readMinutes + ' min read' }),
          ]),
          n.summary ? el('p', { class: 'trow__sum', text: n.summary }) : null,
        ]),
        acts.el,
        acts.files.box,
      ]));
      noteRows.lastChild.querySelector('.trow__title').addEventListener('click', function () { editNote(n); });
    });
  }

  function loadNotes() {
    api('/admin/notes')
      .then(function (data) { share('notes', data.notes); drawNotes(); })
      .catch(function (err) { say(err.message, true); });
  }

  if (noteForm) {
    noteForm.kind.addEventListener('change', toggleBuildField);
    noteForm.addEventListener('submit', function (event) { event.preventDefault(); saveNote('published'); });
    document.querySelector('[data-note-draft]').addEventListener('click', function () { saveNote('draft'); });
    if (cancelBtn) cancelBtn.addEventListener('click', resetNoteForm);
    if (weeklyTemplate) {
      weeklyTemplate.addEventListener('click', function () {
        if (noteForm.body.value.trim() && !window.confirm('Replace what is in the note box with the blank template?')) return;
        noteForm.body.value = WEEKLY_TEMPLATE;
        noteForm.body.focus();
      });
    }
    var chartButton = noteForm.querySelector('[data-chart-template]');
    if (chartButton) {
      chartButton.addEventListener('click', function () {
        var box = noteForm.body;
        var block = '[chart: What this compares]\nunit: Mbps\nFirst thing | 1000\nSecond thing | 150 | 100 to 150\ncaption: One line under the chart.';
        var at = box.selectionStart == null ? box.value.length : box.selectionStart;
        var before = box.value.slice(0, at).replace(/\n*$/, '');
        var after = box.value.slice(at).replace(/^\n*/, '');
        box.value = (before ? before + '\n\n' : '') + block + (after ? '\n\n' + after : '\n');
        box.focus();
      });
    }
    toggleBuildField();
  }

  /* ── gerdie's glossary ────────────────────────────────── */

  var termForm = document.querySelector('[data-term-form]');
  var termRows = document.querySelector('[data-term-rows]');
  var termNote = termForm && termForm.querySelector('[data-term-note]');

  function tellTerm(message, bad) {
    if (!termNote) return;
    termNote.hidden = !message;
    termNote.textContent = message || '';
    termNote.className = 'muted' + (bad ? ' form-error' : '');
  }

  /* Words are compared loosely, so "Router", "routers" and "router " are one word. */
  function norm(w) {
    return String(w || '').trim().toLowerCase().replace(/[-_\s]+/g, ' ').replace(/(ies)$/, 'y').replace(/(es|s)$/, '');
  }
  /* Which issue taught each word, read from the Weekly bodies themselves. */
  function wordsOfWeek() {
    var out = {};
    (cache.notes || []).filter(function (n) { return n.kind === 'weekly'; }).forEach(function (n) {
      var m = String(n.body || '').match(/^##\s*Word of the Week:\s*(.+)$/mi);
      if (!m) return;
      var key = norm(m[1]);
      (out[key] = out[key] || []).push({ id: n.id, title: n.title, at: n.publishedAt || n.updatedAt || '' });
    });
    return out;
  }

  var termsQ = document.querySelector('[data-terms-q]');
  var termDup = document.querySelector('[data-term-dup]');
  var editingTerm = '';
  if (termsQ) termsQ.addEventListener('input', drawTerms);

  function drawTerms() {
    if (!termRows) return;
    var all = cache.terms || [];
    var wotw = wordsOfWeek();
    termRows.innerHTML = '';
    var sub = document.querySelector('[data-terms-sub]');
    if (sub) {
      var taught = all.filter(function (t) { return wotw[norm(t.term)]; }).length;
      sub.textContent = all.length + (all.length === 1 ? ' word' : ' words') + ', ' + taught + ' taught as a Word of the Week. A word gets a dotted underline the first time it shows up in a note.';
    }
    var q = termsQ ? termsQ.value.trim().toLowerCase() : '';
    var list = all.filter(function (t) { return !q || (t.term + ' ' + t.meaning).toLowerCase().indexOf(q) >= 0; })
      .sort(function (x, y) { return (y.addedAt || '').localeCompare(x.addedAt || '') || y.id - x.id; });
    if (!list.length) {
      termRows.appendChild(el('p', { class: 'empty', text: all.length ? 'No word matches that.' : 'No words yet. Add the first one a beginner would trip on.' }));
      return;
    }
    list.forEach(function (t) {
      var taught = wotw[norm(t.term)];
      termRows.appendChild(el('div', { class: 'trow trow--term' }, [
        el('div', { class: 'trow__main' }, [
          el('p', { class: 'trow__term', text: t.term }),
          el('p', { class: 'trow__sum', text: t.meaning }),
          el('div', { class: 'chips' }, [
            t.addedAt ? el('span', { class: 'trow__when', text: 'Added ' + day(t.addedAt) }) : null,
            taught ? el('span', { class: 'chip chip--pin', text: 'Word of the Week, ' + taught.map(function (w) { return day(w.at); }).join(' and ') }) : null,
            taught && taught.length > 1 ? el('span', { class: 'chip chip--warn', text: 'Taught twice' }) : null,
          ]),
        ]),
        el('div', { class: 'trow__acts' }, [
          button('Edit', 'btn--ghost', function () { editTerm(t); }),
          more([button('Delete word', 'btn--danger', function () {
            if (!window.confirm('Delete "' + t.term + '" from the glossary?')) return;
            api('/admin/glossary/' + t.id, { method: 'DELETE' })
              .then(function () { say('Deleted.'); loadTerms(); })
              .catch(function (err) { say(err.message, true); });
          })]),
        ]),
      ]));
    });
  }

  function editTerm(t) {
    editingTerm = norm(t.term);
    termForm.term.value = t.term;
    termForm.meaning.value = t.meaning;
    if (termDup) termDup.hidden = true;
    go('glossary');
    termForm.meaning.focus();
  }

  /* stop a repeat before it is saved */
  function checkDup() {
    if (!termDup) return null;
    var key = norm(termForm.term.value);
    var hit = key && (cache.terms || []).filter(function (t) { return norm(t.term) === key; })[0];
    if (!hit || key === editingTerm) { termDup.hidden = true; return null; }
    termDup.innerHTML = '';
    var b = el('button', { type: 'button', class: 'btn btn--small btn--ghost', text: 'Edit it instead' });
    b.addEventListener('click', function () { editTerm(hit); });
    termDup.appendChild(document.createTextNode('\u201c' + hit.term + '\u201d is already in the glossary' + (hit.addedAt ? ', added ' + day(hit.addedAt) : '') + '. '));
    termDup.appendChild(b);
    termDup.hidden = false;
    return hit;
  }

  function loadTerms() {
    if (!termRows) return;
    api('/glossary')
      .then(function (data) { share('terms', data.terms || []); drawTerms(); })
      .catch(function (err) { say(err.message, true); });
  }

  if (termForm) {
    termForm.term.addEventListener('input', checkDup);
    termForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (checkDup()) { say('That word is already there. Edit it instead.', true); return; }
      api('/admin/glossary', {
        method: 'POST',
        body: JSON.stringify({ term: termForm.term.value.trim(), meaning: termForm.meaning.value.trim() }),
      })
        .then(function () { termForm.reset(); editingTerm = ''; say('Word saved.'); loadTerms(); })
        .catch(function (err) { say(err.message, true); });
    });
  }

  document.addEventListener('trh:admin-data', function (e) { if (e.detail === 'notes' && cache.terms) drawTerms(); });

  /* ── subscribers ──────────────────────────────────────── */

  var subsCount = document.querySelector('[data-subs-count]');
  var subsList = document.querySelector('[data-subs-list]');
  var subsToggle = document.querySelector('[data-subs-toggle]');
  var subsCsv = document.querySelector('[data-subs-csv]');

  function loadSubscribers() {
    api('/admin/subscribers')
      .then(function (data) {
        subsCount.textContent = data.count === 0
          ? 'Nobody has signed up yet.'
          : data.count + (data.count === 1 ? ' person has' : ' people have') + ' asked for the Monday email.';

        share('subs', data);
        subsList.innerHTML = '';
        data.subscribers.forEach(function (s) {
          subsList.appendChild(el('div', { class: 'trow trow--sub' }, [
            el('div', { class: 'trow__main' }, [
              el('p', { class: 'trow__term', text: s.name || s.email }),
              el('div', { class: 'chips' }, [
                s.name ? el('span', { class: 'trow__when', text: s.email }) : null,
                el('span', { class: 'chip', text: 'via ' + s.source }),
                el('span', { class: 'trow__when', text: 'Joined ' + day(s.created_at) }),
              ]),
            ]),
          ]));
        });
      })
      .catch(function (err) { subsCount.textContent = err.message; });
  }

  if (subsToggle) {
    subsToggle.addEventListener('click', function () {
      subsList.hidden = !subsList.hidden;
      subsToggle.textContent = subsList.hidden ? 'Show them' : 'Hide them';
    });
  }

  if (subsCsv) {
    subsCsv.addEventListener('click', function () {
      fetch('/api/admin/subscribers?format=csv', { headers: { 'x-admin-token': token() } })
        .then(function (res) { return res.ok ? res.blob() : Promise.reject(new Error('Could not fetch the list.')); })
        .then(function (blob) {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = 'commons-subscribers.csv';
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        })
        .catch(function (err) { say(err.message, true); });
    });
  }

  /* ── today ────────────────────────────────────────────── */

  var SEEN = 'trh-admin-seen';
  var lastSeen = '';
  try { lastSeen = localStorage.getItem(SEEN) || ''; localStorage.setItem(SEEN, new Date().toISOString()); } catch (e) { /* first visit every time */ }

  function stat(n, label, go2, warn) {
    var b = el('button', { class: 'stat' + (warn ? ' stat--warn' : ''), type: 'button', 'data-go': go2 }, [
      el('span', { class: 'stat__n', text: String(n) }),
      el('span', { class: 'stat__l', text: label }),
    ]);
    return b;
  }

  function drawToday() {
    var box = document.querySelector('[data-today-stats]');
    if (!box) return;
    var notes = cache.notes || [], threads = cache.threads || [], subs = cache.subs;
    var live = notes.filter(function (n) { return n.status === 'published'; }).length;
    var drafts = notes.length - live;
    var waiting = threads.filter(function (t) { return !t.replyCount && t.status !== 'hidden'; });
    box.innerHTML = '';
    box.appendChild(stat(live, live === 1 ? 'note live' : 'notes live', 'notes'));
    box.appendChild(stat(drafts, drafts === 1 ? 'draft' : 'drafts', 'notes'));
    box.appendChild(stat(waiting.length, waiting.length === 1 ? 'question with no reply' : 'questions with no reply', 'commons', waiting.length > 0));
    box.appendChild(stat(subs ? subs.count : '\u2026', 'subscribers', 'subscribers'));

    var badge = document.querySelector('[data-badge-commons]');
    if (badge) { badge.textContent = waiting.length; badge.hidden = !waiting.length; }

    var hour = new Date().getHours();
    var hello = document.querySelector('[data-today-hello]');
    if (hello) hello.textContent = hour < 12 ? 'Good morning, Kelvin' : hour < 18 ? 'Good afternoon, Kelvin' : 'Good evening, Kelvin';
    var subLine = document.querySelector('[data-today-sub]');
    if (subLine) subLine.textContent = waiting.length
      ? (waiting.length === 1 ? 'One person is waiting on an answer.' : waiting.length + ' people are waiting on an answer.')
      : 'Nobody is waiting on you. Good time to write.';

    var needs = document.querySelector('[data-today-needs]');
    needs.innerHTML = '';
    var drafted = notes.filter(function (n) { return n.status !== 'published'; });
    if (!waiting.length && !drafted.length) needs.appendChild(el('p', { class: 'empty', text: 'All clear.' }));
    waiting.slice().sort(function (x, y) { return (x.createdAt || '').localeCompare(y.createdAt || ''); }).slice(0, 6).forEach(function (t) {
      needs.appendChild(el('div', { class: 'need' }, [
        el('div', { class: 'need__main' }, [
          el('p', { class: 'need__title', text: t.title }),
          el('p', { class: 'need__meta', text: (ROOM_NAMES[t.room] || t.room) + ', ' + t.author + ', ' + ago(t.createdAt) }),
        ]),
        el('a', { class: 'btn btn--small btn--primary', href: 'thread.html?id=' + t.id + '#reply', target: '_blank', rel: 'noopener', text: 'Answer' }),
      ]));
    });
    drafted.slice(0, 3).forEach(function (n) {
      var b = button('Finish it', 'btn--ghost', function () { editNote(n); });
      needs.appendChild(el('div', { class: 'need' }, [
        el('div', { class: 'need__main' }, [
          el('p', { class: 'need__title', text: n.title }),
          el('p', { class: 'need__meta', text: 'Draft, ' + (KIND[n.kind] || n.kind) + ', last touched ' + ago(n.updatedAt) }),
        ]),
        b,
      ]));
    });

    var recent = document.querySelector('[data-today-recent]');
    recent.innerHTML = '';
    var fresh = threads.filter(function (t) { return !lastSeen || (t.updatedAt || '') > lastSeen; }).slice(0, 6);
    if (!fresh.length) recent.appendChild(el('p', { class: 'empty', text: lastSeen ? 'Nothing new since ' + ago(lastSeen) + '.' : 'Nothing new.' }));
    fresh.forEach(function (t) {
      recent.appendChild(el('a', { class: 'need need--link', href: 'thread.html?id=' + t.id, target: '_blank', rel: 'noopener' }, [
        el('div', { class: 'need__main' }, [
          el('p', { class: 'need__title', text: t.title }),
          el('p', { class: 'need__meta', text: (t.createdAt > lastSeen ? 'New thread' : 'New reply') + ' on ' + (ROOM_NAMES[t.room] || t.room) + ', ' + ago(t.updatedAt) }),
        ]),
      ]));
    });
  }
  document.addEventListener('trh:admin-data', drawToday);

  /* the writing desk (admin-desk.js) works through this */
  window.TRHAdmin = {
    api: api, say: say, go: go, el: el, cache: cache, norm: norm, day: day,
    wordsOfWeek: wordsOfWeek, loadTerms: loadTerms, resetNoteForm: function () { resetNoteForm(); },
    editingId: function () { return editingId; },
    onLeave: function (fn) { leaving = fn; },
  };

  function unlock() {
    gate.hidden = true;
    panel.hidden = false;
    // Built here, not at page load: the box asks the server what it may send,
    // and before you unlock there is no token to ask with.
    if (noteUpload && !notePicker) {
      notePicker = window.TRHMedia.picker(noteUpload, { admin: true, token: token });
    }
    load();
    loadNotes();
    loadTerms();
    loadSubscribers();
    go(location.hash.replace('#', '') || 'today', true);
  }

  var gateNote = document.querySelector('[data-gate-note]');

  /** Back to the token box. A reason says why, so you are never just thrown out. */
  function lock(reason) {
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    gate.hidden = false;
    panel.hidden = true;
    if (gateNote) {
      gateNote.hidden = !reason;
      gateNote.textContent = reason || '';
    }
    var box = gate.querySelector('input');
    if (box) { box.value = ''; if (reason) box.focus(); }
  }

  document.querySelector('[data-gate-form]').addEventListener('submit', function (event) {
    event.preventDefault();
    var value = event.target.querySelector('input').value.trim();
    if (!value) return;
    if (gateNote) { gateNote.hidden = true; gateNote.textContent = ''; }
    try { sessionStorage.setItem(KEY, value); } catch (e) { /* ignore */ }
    unlock();
  });

  var signOut = document.querySelector('[data-sign-out]');
  if (signOut) signOut.addEventListener('click', function () { lock(); });

  if (roomSelect) roomSelect.addEventListener('change', load);

  if (token()) unlock();
})();

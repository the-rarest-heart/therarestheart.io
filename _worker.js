/**
 * The Rarest Heart — Worker
 *
 * Serves the static site and the Commons API. No framework, no build step,
 * matching the rest of the project.
 *
 *   GET    /api/rooms
 *   GET    /api/threads?room=ask
 *   POST   /api/threads
 *   GET    /api/threads/:id
 *   POST   /api/threads/:id/replies
 *   POST   /api/subscribe
 *   GET    /api/notes?kind=write
 *   GET    /api/notes/:slug
 *
 *   Media — the bytes live in R2, the index lives in D1:
 *   GET    /api/uploads                        what may be sent, and whether
 *   POST   /api/uploads?name=photo.jpg          one file, one request
 *   POST   /api/uploads/multipart?name=clip.mp4 big files, in parts (yours only)
 *   PUT    /api/uploads/multipart?key=&uploadId=&part=
 *   POST   /api/uploads/multipart/complete
 *   DELETE /api/uploads/multipart?key=&uploadId=
 *   GET    /api/files/:id/:filename             serves it, Range and all
 *
 *   Moderation — all require the X-Admin-Token header:
 *   GET    /api/admin/threads?room=&status=      includes hidden rows
 *   GET    /api/admin/subscribers?format=csv
 *   GET    /api/unsubscribe?s=&k=               the link in every issue (POST for one-click)
 *   GET    /api/admin/notes/:id/preview         the email a weekly issue would send
 *   POST   /api/admin/notes/:id/test            { to }  one copy, to you
 *   POST   /api/admin/notes/:id/send            every active subscriber, once
 *   GET    /api/glossary                        the words Gerdie can translate
 *   GET    /api/search?q=                       notes and threads matching a question
 *   POST   /api/admin/glossary                  { term, meaning }  (same term again replaces it)
 *   DELETE /api/admin/glossary/:id
 *   GET    /api/admin/notes            POST   /api/admin/notes
 *   PATCH  /api/admin/notes/:id         DELETE /api/admin/notes/:id
 *   PATCH  /api/admin/threads/:id                { status, new_here, title, body }
 *   DELETE /api/admin/threads/:id
 *   PATCH  /api/admin/replies/:id                { status, body }
 *   DELETE /api/admin/replies/:id
 *   GET    /api/admin/attachments?kind=thread&id=7
 *   PATCH  /api/admin/attachments/:id            { status, caption, sort }
 *   DELETE /api/admin/attachments/:id
 */

const ROOMS = [
  { id: 'ask',    label: 'Ask anything',      blurb: 'Questions you think are too basic. They are not.' },
  { id: 'time',   label: 'Time back',         blurb: 'Tools and habits that free up hours for learning, family, and side projects.' },
  { id: 'setup',  label: 'Show your setup',   blurb: 'What you actually run, however unglamorous.' },
  { id: 'comply', label: 'Compliance corner', blurb: 'Audits, policies, and the paperwork nobody enjoys.' },
  { id: 'wins',   label: 'Wins & warnings',   blurb: 'What worked, and what went wrong so it does not go wrong twice.' },
  { id: 'build',  label: 'Build along',       blurb: 'Following the build logs, breaking the same things.' },
];

const ROOM_IDS = ROOMS.map((r) => r.id);

const NOTE_KINDS = ['write', 'build', 'find', 'weekly'];

// Gerdie's Weekly goes to email first and reaches the site this many days
// later: the day before the next issue is sent.
const WEEKLY_SITE_DELAY_DAYS = 6;

const LIMITS = {
  noteTitle: 160,
  noteSummary: 400,
  noteBody: 60000,
  title: 140,
  body: 6000,
  author: 60,
  email: 140,
  postsPerHour: 6,
};

/* ── helpers ─────────────────────────────────────────────── */

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });

const fail = (status, message) => json({ error: message }, status);

const now = () => new Date().toISOString();

/** Trim, collapse newlines, and cap. Returns '' for anything unusable. */
function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

function isEmail(value) {
  return value === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

/** Salted hash of the client IP. Used only for rate limiting; never stored raw. */
async function hashIp(request, salt) {
  const ip = request.headers.get('cf-connecting-ip') || '0.0.0.0';
  const bytes = new TextEncoder().encode(ip + '|' + (salt || 'trh'));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * True when this poster is over the hourly cap.
 *
 * Uploads are counted separately from posts: attaching four photos must not
 * use up the allowance for the thread they are going on.
 */
async function overLimit(db, ipHash, cap) {
  const ceiling = cap || LIMITS.postsPerHour;
  const windowStart = now().slice(0, 13); // YYYY-MM-DDTHH
  const row = await db
    .prepare('SELECT count FROM rate_limit WHERE ip_hash = ? AND window_start = ?')
    .bind(ipHash, windowStart)
    .first();

  if (row && row.count >= ceiling) return true;

  await db
    .prepare(
      `INSERT INTO rate_limit (ip_hash, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (ip_hash, window_start) DO UPDATE SET count = count + 1`
    )
    .bind(ipHash, windowStart)
    .run();

  return false;
}

/**
 * A thread can sit under a field note (threads.note_id). The column is added
 * the first time a thread is linked, so there is no database step to
 * remember; every read works without it and just shows no link.
 */
let noteLinkReady = false;
async function ensureNoteLink(db) {
  if (noteLinkReady) return;
  try {
    await db.prepare('ALTER TABLE threads ADD COLUMN note_id INTEGER').run();
  } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  noteLinkReady = true;
}

/** Strip the columns the public should never see. */
const publicThread = (t) => ({
  id: t.id,
  room: t.room,
  title: t.title,
  body: t.body,
  author: t.author,
  newHere: !!t.new_here,
  status: t.status,
  replyCount: t.reply_count,
  createdAt: t.created_at,
  updatedAt: t.updated_at,
});

const publicReply = (r) => ({
  id: r.id,
  body: r.body,
  author: r.author,
  color: r.color || null,
  createdAt: r.created_at,
});

/* ── public handlers ─────────────────────────────────────── */

async function listThreads(db, url) {
  const room = url.searchParams.get('room') || 'all';
  const limit = Math.min(parseInt(url.searchParams.get('limit') || '50', 10) || 50, 100);

  if (room !== 'all' && !ROOM_IDS.includes(room)) return fail(400, 'Unknown room.');

  const where = room === 'all' ? "status != 'hidden'" : "room = ? AND status != 'hidden'";
  const stmt = db.prepare(
    `SELECT * FROM threads WHERE ${where}
     ORDER BY new_here DESC, updated_at DESC LIMIT ?`
  );

  const { results } = await (room === 'all' ? stmt.bind(limit) : stmt.bind(room, limit)).all();
  return json({ room, threads: results.map(publicThread) });
}

async function getThread(db, id) {
  const thread = await db.prepare('SELECT * FROM threads WHERE id = ?').bind(id).first();
  if (!thread || thread.status === 'hidden') return fail(404, 'No such thread.');

  const { results } = await db
    .prepare("SELECT * FROM replies WHERE thread_id = ? AND status = 'visible' ORDER BY created_at ASC")
    .bind(id)
    .all();

  const [own, byReply] = await Promise.all([
    attachmentsFor(db, 'thread', id),
    attachmentsForReplies(db, id),
  ]);

  let note = null;
  if (thread.note_id) {
    const n = await db
      .prepare("SELECT slug, title FROM notes WHERE id = ? AND status = 'published' AND published_at <= ?")
      .bind(thread.note_id, now())
      .first();
    if (n) note = { slug: n.slug, title: n.title };
  }

  return json({
    thread: Object.assign(publicThread(thread), { note, attachments: own.map(publicAttachment) }),
    replies: results.map((r) => Object.assign(publicReply(r), { attachments: byReply[r.id] || [] })),
  });
}

async function createThread(db, request, env) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  // Honeypot: a real person never fills this in.
  if (clean(payload.website, 100)) return json({ ok: true, id: null });

  const room = String(payload.room || '');
  const title = clean(payload.title, LIMITS.title);
  const body = clean(payload.body, LIMITS.body);
  const author = clean(payload.author, LIMITS.author);
  const email = clean(payload.email, LIMITS.email);

  if (!ROOM_IDS.includes(room)) return fail(400, 'Pick a room.');
  if (title.length < 8) return fail(400, 'Give it a title of at least 8 characters.');
  if (body.length < 15) return fail(400, 'Say a little more than that.');
  if (!author) return fail(400, 'What should people call you?');
  if (!isEmail(email)) return fail(400, 'That email address does not look right.');

  // Optionally under a published field note. Only a published note counts,
  // so a thread can never be hung on a draft.
  const noteSlug = clean(payload.noteSlug, 100);
  let noteId = null;
  if (noteSlug) {
    const n = await db
      .prepare("SELECT id FROM notes WHERE slug = ? AND status = 'published' AND published_at <= ?")
      .bind(noteSlug, now())
      .first();
    if (!n) return fail(400, 'That field note is not here.');
    noteId = n.id;
  }

  const ipHash = await hashIp(request, env.IP_SALT);
  if (await overLimit(db, ipHash)) return fail(429, 'That is a lot of posting in one hour. Try again later.');

  const stamp = now();
  let res;
  if (noteId) {
    await ensureNoteLink(db);
    res = await db
      .prepare(
        `INSERT INTO threads (room, title, body, author, email, new_here, status, reply_count, created_at, updated_at, ip_hash, note_id)
         VALUES (?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?, ?)`
      )
      .bind(room, title, body, author, email || null, payload.newHere ? 1 : 0, stamp, stamp, ipHash, noteId)
      .run();
  } else {
    res = await db
      .prepare(
        `INSERT INTO threads (room, title, body, author, email, new_here, status, reply_count, created_at, updated_at, ip_hash)
         VALUES (?, ?, ?, ?, ?, ?, 'open', 0, ?, ?, ?)`
      )
      .bind(room, title, body, author, email || null, payload.newHere ? 1 : 0, stamp, stamp, ipHash)
      .run();
  }

  const id = res.meta.last_row_id;
  await claimAttachments(db, payload, 'thread', id, authorised(request, env));

  // A question Gerdie could not answer: tell Kelvin. A failed email never
  // fails the post; the thread is already on the wall.
  if (payload.source === 'gerdie') {
    try {
      await tellKelvin(env, new URL(request.url).origin, { id, room, title, body, author, email });
    } catch (e) {
      console.error('gerdie alert failed', e && e.message);
    }
  }

  return json({ ok: true, id }, 201);
}

/** One plain email to the site inbox when Gerdie hands a question on. */
async function tellKelvin(env, origin, t) {
  if (!env.RESEND_API_KEY) return;
  const to = env.ALERT_TO || mailReplyTo(env);
  const link = `${origin}/thread.html?id=${t.id}`;
  const lines = [
    'Gerdie could not answer this one, so it went on the wall.',
    '',
    'Question: ' + t.title,
    '',
    t.body,
    '',
    'From: ' + t.author + (t.email ? ' (' + t.email + ')' : ', no email given'),
    'Board: ' + t.room,
    'Answer it here: ' + link,
  ];
  const problem = await mailPost(env, '/emails', {
    from: mailFrom(env),
    reply_to: t.email || mailReplyTo(env),
    to: [to],
    subject: 'Gerdie needs you: ' + t.title.slice(0, 90),
    text: lines.join('\n'),
    html: '<p>' + lines.map(esc).join('<br>').replace(esc(link), `<a href="${esc(link)}">${esc(link)}</a>`) + '</p>',
  });
  if (problem) console.error('gerdie alert', problem);
}

async function createReply(db, request, env, threadId) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  if (clean(payload.website, 100)) return json({ ok: true, id: null });

  const body = clean(payload.body, LIMITS.body);
  const author = clean(payload.author, LIMITS.author);
  const email = clean(payload.email, LIMITS.email);

  if (body.length < 2) return fail(400, 'Write something first.');
  if (!author) return fail(400, 'What should people call you?');
  if (!isEmail(email)) return fail(400, 'That email address does not look right.');

  const thread = await db.prepare('SELECT id, status FROM threads WHERE id = ?').bind(threadId).first();
  if (!thread || thread.status === 'hidden') return fail(404, 'No such thread.');

  const ipHash = await hashIp(request, env.IP_SALT);
  if (await overLimit(db, ipHash)) return fail(429, 'That is a lot of posting in one hour. Try again later.');

  // The paper colour the writer picked, 1 to 6. Anything else means none.
  const picked = parseInt(payload.color, 10);
  const color = picked >= 1 && picked <= 6 ? picked : null;

  const stamp = now();
  let res;
  try {
    res = await db
      .prepare(
        `INSERT INTO replies (thread_id, body, author, email, status, created_at, ip_hash, color)
         VALUES (?, ?, ?, ?, 'visible', ?, ?, ?)`
      )
      .bind(threadId, body, author, email || null, stamp, ipHash, color)
      .run();
  } catch (e) {
    // A database that has not had the color column added yet (see schema.sql)
    // must still take the reply. It just lands on a dealt colour.
    res = await db
      .prepare(
        `INSERT INTO replies (thread_id, body, author, email, status, created_at, ip_hash)
         VALUES (?, ?, ?, ?, 'visible', ?, ?)`
      )
      .bind(threadId, body, author, email || null, stamp, ipHash)
      .run();
  }

  await claimAttachments(db, payload, 'reply', res.meta.last_row_id, authorised(request, env));

  await db
    .prepare('UPDATE threads SET reply_count = reply_count + 1, updated_at = ? WHERE id = ?')
    .bind(stamp, threadId)
    .run();

  return json({ ok: true, id: res.meta.last_row_id }, 201);
}

async function subscribe(db, request, env) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  if (clean(payload.website, 100)) return json({ ok: true });

  const email = clean(payload.email, LIMITS.email).toLowerCase();
  const name = clean(payload.name, LIMITS.author);
  const source = clean(payload.source, 40) || 'footer';

  if (!email) return fail(400, 'An email address, and that is all.');
  if (!isEmail(email)) return fail(400, 'That email address does not look right.');

  const ipHash = await hashIp(request, env.IP_SALT);
  if (await overLimit(db, ipHash)) return fail(429, 'Try again in a little while.');

  // Signing up twice is not an error worth showing anyone.
  await db
    .prepare(
      `INSERT INTO subscribers (email, name, source, status, created_at, ip_hash)
       VALUES (?, ?, ?, 'active', ?, ?)
       ON CONFLICT (email) DO UPDATE SET
         name = COALESCE(NULLIF(excluded.name, ''), subscribers.name),
         status = 'active'`
    )
    .bind(email, name || null, source, now(), ipHash)
    .run();

  return json({ ok: true }, 201);
}

/* ── gerdie: the glossary and the search behind his ask box ── */

/**
 * The words Gerdie can translate. A database that has not had the glossary
 * table created yet answers with an empty list, so the notes still load.
 */
async function listGlossary(db) {
  try {
    const { results } = await db
      .prepare('SELECT id, term, meaning, created_at FROM glossary ORDER BY term COLLATE NOCASE')
      .all();
    // addedAt lets the Weekly page put this week's new words first.
    return json({ terms: results.map((t) => ({ id: t.id, term: t.term, meaning: t.meaning, addedAt: t.created_at || '' })) });
  } catch (e) {
    return json({ terms: [] });
  }
}

/** Saving a term that already exists replaces its meaning. */
async function adminSaveTerm(db, request) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const term = clean(payload.term, 60);
  const meaning = clean(payload.meaning, 400);
  if (term.length < 2) return fail(400, 'Give the word or phrase.');
  if (meaning.length < 10) return fail(400, 'Write the meaning in a sentence.');

  // The table is made the first time a word is saved, so there is no database
  // step to remember. The same statement lives in schema.sql.
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS glossary (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         term TEXT NOT NULL UNIQUE COLLATE NOCASE,
         meaning TEXT NOT NULL,
         created_at TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`
    )
    .run();

  const stamp = now();
  await db
    .prepare(
      `INSERT INTO glossary (term, meaning, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (term) DO UPDATE SET meaning = excluded.meaning, updated_at = excluded.updated_at`
    )
    .bind(term, meaning, stamp, stamp)
    .run();

  return json({ ok: true }, 201);
}

async function adminDeleteTerm(db, id) {
  await db.prepare('DELETE FROM glossary WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

const SEARCH_SKIP = new Set([
  'the', 'and', 'for', 'how', 'what', 'why', 'does', 'with', 'this', 'that', 'can', 'you',
  'are', 'was', 'not', 'but', 'from', 'have', 'has', 'need', 'want', 'about', 'into', 'our',
  'your', 'who', 'when', 'where', 'which', 'did', 'get', 'got', 'should', 'would', 'could',
]);

/**
 * Plain word matching, no AI: every word of the question is looked for in
 * the published notes and the visible threads. A hit in a title counts for
 * more than one in the body. Returns at most three of each, best first.
 */
async function search(db, url) {
  const q = clean(url.searchParams.get('q') || '', 120).toLowerCase();
  const words = Array.from(new Set(q.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !SEARCH_SKIP.has(w)))).slice(0, 6);
  if (!words.length) return json({ notes: [], threads: [] });

  const like = words.map((w) => '%' + w + '%');
  const count = (text, w) => (String(text || '').toLowerCase().includes(w) ? 1 : 0);

  const noteWhere = words.map(() => '(title LIKE ? OR summary LIKE ? OR body LIKE ?)').join(' OR ');
  const noteRows = await db
    .prepare(`SELECT * FROM notes WHERE status = 'published' AND published_at <= ? AND (${noteWhere}) ORDER BY published_at DESC LIMIT 60`)
    .bind(now(), ...like.flatMap((l) => [l, l, l]))
    .all();

  const threadWhere = words.map(() => '(title LIKE ? OR body LIKE ?)').join(' OR ');
  const threadRows = await db
    .prepare(`SELECT * FROM threads WHERE status != 'hidden' AND (${threadWhere}) ORDER BY updated_at DESC LIMIT 60`)
    .bind(...like.flatMap((l) => [l, l]))
    .all();

  const rank = (rows, score) =>
    rows
      .map((row) => ({ row, score: words.reduce((sum, w) => sum + score(row, w), 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.row);

  const notes = rank(noteRows.results, (n, w) => 3 * count(n.title, w) + 2 * count(n.summary, w) + count(n.body, w));
  const threads = rank(threadRows.results, (t, w) => 3 * count(t.title, w) + count(t.body, w));

  return json({
    notes: notes.map(noteCard),
    threads: threads.map((t) => ({ id: t.id, title: t.title, room: t.room, replyCount: t.reply_count })),
  });
}

/* ── field notes ─────────────────────────────────────────── */

function slugify(title) {
  return title
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70) || 'note';
}

/** Rough but honest: average reading runs about 220 words a minute. */
function readMinutes(body) {
  const words = body.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

async function uniqueSlug(db, base, ignoreId) {
  let slug = base;
  for (let n = 2; n < 60; n += 1) {
    const row = await db.prepare('SELECT id FROM notes WHERE slug = ?').bind(slug).first();
    if (!row || (ignoreId && row.id === ignoreId)) return slug;
    slug = base + '-' + n;
  }
  return base + '-' + Date.now();
}

const publicNote = (n) => ({
  id: n.id,
  slug: n.slug,
  kind: n.kind,
  title: n.title,
  summary: n.summary,
  body: n.body,
  buildState: n.build_state || '',
  readMinutes: n.read_minutes,
  publishedAt: n.published_at,
  updatedAt: n.updated_at,
});

const noteCard = (n) => {
  const card = publicNote(n);
  delete card.body;
  return card;
};

async function listNotes(db, url) {
  const kind = url.searchParams.get('kind') || 'all';
  if (kind !== 'all' && !NOTE_KINDS.includes(kind)) return fail(400, 'Unknown kind.');

  // "Everything" means your own writing. Gerdie's Weekly has its own page,
  // so it is only listed when asked for by name. A note dated in the future
  // (a weekly that has been emailed but not yet released) is not public.
  const where = kind === 'all'
    ? "status = 'published' AND published_at <= ? AND kind != 'weekly'"
    : "status = 'published' AND published_at <= ? AND kind = ?";
  const stmt = db.prepare(`SELECT * FROM notes WHERE ${where} ORDER BY published_at DESC LIMIT 100`);

  const { results } = await (kind === 'all' ? stmt.bind(now()) : stmt.bind(now(), kind)).all();
  return json({ kind, notes: results.map(noteCard) });
}

async function getNote(db, slug) {
  const note = await db.prepare('SELECT * FROM notes WHERE slug = ?').bind(slug).first();
  if (!note || note.status !== 'published' || !(note.published_at <= now())) return fail(404, 'No such note.');

  const files = await attachmentsFor(db, 'note', note.id);

  // The conversations under this note. A database that has no note links yet
  // has no column to ask, which just means there are none.
  let threads = [];
  try {
    const { results } = await db
      .prepare("SELECT id, title, author, reply_count FROM threads WHERE note_id = ? AND status != 'hidden' ORDER BY created_at ASC LIMIT 10")
      .bind(note.id)
      .all();
    threads = results.map((t) => ({ id: t.id, title: t.title, author: t.author, replyCount: t.reply_count }));
  } catch (e) { /* none yet */ }

  return json({ note: Object.assign(publicNote(note), { attachments: files.map(publicAttachment), threads }) });
}

/**
 * A draft is unfinished by definition — that is what the button is for. Only
 * the rules a draft genuinely needs apply to one: a kind, and a title, since
 * the web address is built from it. The body minimum is a publishing rule and
 * is checked only when something is actually going public.
 */
function readNoteFields(payload, status) {
  const kind = String(payload.kind || '');
  const title = clean(payload.title, LIMITS.noteTitle);
  const summary = clean(payload.summary, LIMITS.noteSummary);
  const body = clean(payload.body, LIMITS.noteBody);
  const buildState = clean(payload.buildState, 40);

  if (!NOTE_KINDS.includes(kind)) return { error: 'Pick writing, build log or research.' };
  if (title.length < 6) return { error: 'Give it a title of at least 6 characters.' };
  if (status === 'published' && body.length < 40) {
    return { error: 'The body is too short to publish. Save it as a draft instead.' };
  }

  return { kind, title, summary, body, buildState };
}

/** 'published' only when asked for explicitly; everything else is a draft. */
function intendedStatus(payload) {
  return payload.status === 'published' ? 'published' : 'draft';
}

/** A day picked in admin (YYYY-MM-DD) becomes midday Eastern-ish UTC, so it shows as that day everywhere in the U.S. */
function pickedDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + 'T14:00:00.000Z');
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

async function adminListNotes(db) {
  const { results } = await db.prepare('SELECT * FROM notes ORDER BY updated_at DESC LIMIT 200').all();
  return json({ notes: results.map((n) => Object.assign(publicNote(n), { status: n.status, emailedAt: n.emailed_at || null })) });
}

async function adminCreateNote(db, request) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const status = intendedStatus(payload);
  const f = readNoteFields(payload, status);
  if (f.error) return fail(400, f.error);

  const stamp = now();
  const slug = await uniqueSlug(db, slugify(f.title));

  const res = await db
    .prepare(
      `INSERT INTO notes (slug, kind, title, summary, body, status, build_state, read_minutes, created_at, updated_at, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(slug, f.kind, f.title, f.summary, f.body, status, f.buildState || null,
          readMinutes(f.body), stamp, stamp, pickedDate(payload.publishedDate) || (status === 'published' ? stamp : null))
    .run();

  const id = res.meta.last_row_id;
  await claimAttachments(db, payload, 'note', id, true);

  return json({ ok: true, id, slug }, 201);
}

async function adminPatchNote(db, request, id) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const existing = await db.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first();
  if (!existing) return fail(404, 'No such note.');

  // A status-only toggle should not have to resend the whole note.
  if (Object.keys(payload).length === 1 && typeof payload.status === 'string') {
    const status = payload.status === 'published' ? 'published' : 'draft';
    const stamp = now();
    await db
      .prepare('UPDATE notes SET status = ?, updated_at = ?, published_at = COALESCE(published_at, ?) WHERE id = ?')
      .bind(status, stamp, status === 'published' ? stamp : null, id)
      .run();
    return json({ ok: true, slug: existing.slug });
  }

  const status = intendedStatus(payload);
  const f = readNoteFields(payload, status);
  if (f.error) return fail(400, f.error);

  const stamp = now();
  const slug = f.title === existing.title ? existing.slug : await uniqueSlug(db, slugify(f.title), id);

  await db
    .prepare(
      `UPDATE notes SET slug = ?, kind = ?, title = ?, summary = ?, body = ?, status = ?,
              build_state = ?, read_minutes = ?, updated_at = ?, published_at = COALESCE(?, published_at, ?)
       WHERE id = ?`
    )
    .bind(slug, f.kind, f.title, f.summary, f.body, status, f.buildState || null,
          readMinutes(f.body), stamp, pickedDate(payload.publishedDate), status === 'published' ? stamp : null, id)
    .run();

  await claimAttachments(db, payload, 'note', id, true);

  return json({ ok: true, slug });
}

async function adminDeleteNote(db, env, id) {
  const res = await db.prepare('DELETE FROM notes WHERE id = ?').bind(id).run();
  if (!res.meta.changes) return fail(404, 'No such note.');

  await purgeAttachments(db, env.MEDIA, 'note', id);
  return json({ ok: true });
}

/* ── gerdie's weekly: turning a note into an email ───────── */

/**
 * The little formatting a note understands, shared by the email here and
 * the page in js/notes.js (keep the two in step):
 *   ## Heading            a line starting with ## or ###
 *   **bold**
 *   [words](https://…)    a link; a bare https://… address becomes one too
 *   What it is: / Why it matters to you: / Try this: / Source:
 *                         these labels at the start of a line are made bold
 * A blank line starts a new paragraph; a single line break is kept.
 */
const LINE_LABEL = /^(What it is|Why it matters to you|Why it matters|Try this|Source):/;
const INLINE_MARK = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/g;

function inlineTokens(line) {
  const out = [];
  let rest = line;
  const label = LINE_LABEL.exec(line);
  if (label) { out.push({ bold: label[0] }); rest = line.slice(label[0].length); }

  let last = 0;
  let hit;
  INLINE_MARK.lastIndex = 0;
  while ((hit = INLINE_MARK.exec(rest))) {
    if (hit.index > last) out.push({ text: rest.slice(last, hit.index) });
    if (hit[1]) out.push({ bold: hit[1] });
    else if (hit[2]) out.push({ link: hit[3], text: hit[2] });
    else out.push({ link: hit[4], text: hit[4].replace(/^https?:\/\/(www\.)?/, '').split('/')[0] });
    last = hit.index + hit[0].length;
  }
  if (last < rest.length) out.push({ text: rest.slice(last) });
  return out;
}

/** The same chart block the page draws; see parseChart in js/notes.js. */
function parseChart(lines) {
  const head = /^\[chart(?::\s*(.*?))?\]$/i.exec(lines[0]);
  if (!head) return null;
  const chart = { title: (head[1] || '').slice(0, 120), unit: '', caption: '', rows: [] };
  for (let i = 1; i < lines.length; i++) {
    const meta = /^(unit|caption):\s*(.*)$/i.exec(lines[i]);
    if (meta) { chart[meta[1].toLowerCase()] = meta[2].slice(0, 300); continue; }
    const parts = lines[i].split('|').map((s) => s.trim());
    const value = parseFloat((parts[1] || '').replace(/[$,~+\s]/g, ''));
    if (parts.length < 2 || !parts[0] || !Number.isFinite(value) || value < 0) return null;
    chart.rows.push({
      label: parts[0].slice(0, 80),
      value,
      shown: (parts[2] || (value.toLocaleString('en-US') + (chart.unit ? ' ' + chart.unit : ''))).slice(0, 40),
    });
  }
  return chart.rows.length && chart.rows.length <= 12 ? chart : null;
}

function bodyBlocks(text) {
  const blocks = [];
  String(text || '').split(/\n{2,}/).forEach((raw) => {
    const chunk = raw.trim();
    if (!chunk || /^\[media:\d{1,2}\]$/.test(chunk)) return;   // photos stay on the site
    const lines = chunk.split('\n').map((l) => l.trim()).filter(Boolean);
    const chart = parseChart(lines);
    if (chart) { blocks.push({ chart }); return; }
    const h = /^(#{2,3})\s+(.+)$/.exec(lines[0]);
    if (h) { blocks.push({ heading: h[1].length, text: h[2] }); lines.shift(); }
    if (lines.length) blocks.push({ lines });
  });
  return blocks;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function tokensHtml(tokens) {
  return tokens.map((t) => {
    if (t.link) return `<a href="${esc(t.link)}" style="color:#C8102E">${esc(t.text)}</a>`;
    if (t.bold) return `<strong>${esc(t.bold)}</strong>`;
    return esc(t.text);
  }).join('');
}

function tokensText(tokens) {
  return tokens.map((t) => (t.link ? (t.text === t.link ? t.link : `${t.text} (${t.link})`) : (t.bold || t.text))).join('');
}

/** What else went up this week: the block the signup forms promised. */
async function weekExtras(db, origin) {
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const notes = await db
    .prepare("SELECT slug, title FROM notes WHERE status = 'published' AND kind != 'weekly' AND published_at <= ? AND published_at >= ? ORDER BY published_at DESC LIMIT 3")
    .bind(now(), weekAgo)
    .all();
  const thread = await db
    .prepare("SELECT id, title, reply_count FROM threads WHERE status != 'hidden' AND updated_at >= ? ORDER BY reply_count DESC, updated_at DESC LIMIT 1")
    .bind(weekAgo)
    .first();
  return {
    notes: notes.results.map((n) => ({ title: n.title, url: `${origin}/note.html?n=${encodeURIComponent(n.slug)}` })),
    thread: thread ? { title: thread.title, url: `${origin}/thread.html?id=${thread.id}` } : null,
  };
}

function weeklyEmail({ note, extras, unsubscribe, address, origin }) {
  const blocks = bodyBlocks(note.body);
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

  const chartHtml = (c) => {
    const top = Math.max(...c.rows.map((r) => r.value)) || 1;
    const rows = c.rows.map((r) => {
      const pct = Math.max(2, Math.round((r.value / top) * 100));
      return `<tr><td style="${font};font-size:15px;font-weight:600;color:#111114;padding:10px 0 4px">${esc(r.label)}</td><td align="right" style="${font};font-size:15px;color:#2A2A30;padding:10px 0 4px">${esc(r.shown)}</td></tr>
<tr><td colspan="2" style="padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F8F7F5"><tr><td width="${pct}%" height="14" style="background:#C8102E;font-size:0;line-height:0">&nbsp;</td><td style="font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr>`;
    }).join('\n');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;border:1px solid #E4E2DE;padding:6px 16px 14px">
${c.title ? `<tr><td colspan="2" style="${font};font-size:16px;font-weight:800;color:#111114;padding:12px 0 2px">${esc(c.title)}</td></tr>` : ''}
${rows}
${c.caption ? `<tr><td colspan="2" style="${font};font-size:13px;color:#5C5C66;padding:10px 0 0">${esc(c.caption)}</td></tr>` : ''}
</table>`;
  };
  const chartText = (c) => [c.title ? c.title.toUpperCase() : '', ...c.rows.map((r) => `- ${r.label}: ${r.shown}`), c.caption].filter(Boolean).join('\n');

  const bodyHtml = blocks.map((b) => {
    if (b.chart) return chartHtml(b.chart);
    if (b.heading) {
      const size = b.heading === 2 ? 21 : 17;
      return `<h2 style="${font};font-size:${size}px;line-height:1.25;color:#111114;margin:30px 0 10px">${tokensHtml(inlineTokens(b.text))}</h2>`;
    }
    return `<p style="${font};font-size:16px;line-height:1.6;color:#2A2A30;margin:0 0 14px">${b.lines.map((l) => tokensHtml(inlineTokens(l))).join('<br>')}</p>`;
  }).join('\n');

  const also = [];
  const alsoText = [];
  extras.notes.forEach((n) => {
    also.push(`<li style="margin:0 0 6px"><a href="${esc(n.url)}" style="color:#C8102E">${esc(n.title)}</a></li>`);
    alsoText.push(`- ${n.title}: ${n.url}`);
  });
  if (extras.thread) {
    also.push(`<li style="margin:0 0 6px">The thread worth reading: <a href="${esc(extras.thread.url)}" style="color:#C8102E">${esc(extras.thread.title)}</a></li>`);
    alsoText.push(`- The thread worth reading: ${extras.thread.title}: ${extras.thread.url}`);
  }
  const alsoHtml = also.length
    ? `<h2 style="${font};font-size:17px;color:#111114;margin:30px 0 10px">Also on The Rarest Heart this week</h2>
<ul style="${font};font-size:16px;line-height:1.5;color:#2A2A30;margin:0 0 14px;padding-left:20px">${also.join('')}</ul>`
    : '';

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(note.title)}</title></head>
<body style="margin:0;padding:0;background:#F8F7F5">
<div style="max-width:600px;margin:0 auto;padding:28px 22px;background:#FFFFFF">
<p style="${font};font-size:13px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#C8102E;margin:0 0 8px">Gerdie's Weekly</p>
<h1 style="${font};font-size:28px;line-height:1.15;color:#111114;margin:0 0 10px">${esc(note.title)}</h1>
${note.summary ? `<p style="${font};font-size:17px;line-height:1.5;color:#5C5C66;margin:0 0 6px">${esc(note.summary)}</p>` : ''}
<hr style="border:0;border-top:3px solid #111114;margin:20px 0 4px">
${bodyHtml}
${alsoHtml}
<hr style="border:0;border-top:1px solid #E4E2DE;margin:30px 0 16px">
<p style="${font};font-size:13px;line-height:1.55;color:#5C5C66;margin:0 0 8px">You're getting this because you asked for the Monday email at <a href="${esc(origin)}" style="color:#5C5C66">therarestheart.io</a>. This issue reaches the site a week after it reaches you.</p>
<p style="${font};font-size:13px;line-height:1.55;color:#5C5C66;margin:0 0 8px"><a href="${esc(unsubscribe)}" style="color:#5C5C66">Unsubscribe</a> any time. One click, no questions.</p>
<p style="${font};font-size:13px;line-height:1.55;color:#5C5C66;margin:0">The Rarest Heart LLC, ${esc(address)}</p>
</div>
</body></html>`;

  const text = [
    "GERDIE'S WEEKLY",
    note.title,
    note.summary || '',
    '',
    blocks.map((b) => (b.chart ? chartText(b.chart) : b.heading
      ? `\n${tokensText(inlineTokens(b.text)).toUpperCase()}`
      : b.lines.map((l) => tokensText(inlineTokens(l))).join('\n'))).join('\n\n'),
    alsoText.length ? `\n\nALSO ON THE RAREST HEART THIS WEEK\n${alsoText.join('\n')}` : '',
    '',
    '--',
    "You're getting this because you asked for the Monday email at therarestheart.io.",
    `Unsubscribe: ${unsubscribe}`,
    `The Rarest Heart LLC, ${address}`,
  ].join('\n');

  return { subject: note.title, html, text };
}

/** The secret unsubscribe links are signed with. Not the admin token: that one changes. */
const unsubSecret = (env) => env.IP_SALT || '';

async function unsubscribeUrl(env, origin, subscriberId) {
  const sig = await previewSignature(unsubSecret(env), 'unsub', String(subscriberId));
  return `${origin}/api/unsubscribe?s=${subscriberId}&k=${sig}`;
}

/** What has to be set before a real send. Names only; never the values. */
function mailProblems(env, toSubscribers) {
  const missing = [];
  if (!env.RESEND_API_KEY) missing.push('RESEND_API_KEY (the sending service key)');
  // A test goes only to you, so it can go without these. An issue going to
  // subscribers cannot: the law wants a postal address in it, and every
  // copy needs a working unsubscribe link.
  if (toSubscribers) {
    if (!env.MAIL_ADDRESS) missing.push('MAIL_ADDRESS (your postal mailing address, which the law requires in every issue sent to subscribers)');
    if (!unsubSecret(env)) missing.push('IP_SALT (signs the unsubscribe links)');
  }
  return missing;
}

const mailFrom = (env) => env.MAIL_FROM || "Gerdie's Weekly <gerdie@news.therarestheart.io>";

// Nobody reads the sending address, so a reply goes to a real inbox.
const mailReplyTo = (env) => env.MAIL_REPLY_TO || 'info@therarestheart.io';

async function mailPost(env, path, payload) {
  const res = await fetch((env.MAIL_API_URL || 'https://api.resend.com') + path, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + env.RESEND_API_KEY,
      'content-type': 'application/json',
      'user-agent': 'therarestheart-io/1.0',
    },
    body: JSON.stringify(payload),
  });
  if (res.ok) return null;
  let detail = '';
  try { const data = await res.json(); detail = data.message || data.error || data.name || ''; } catch (e) { /* no body */ }
  return `The sending service said no (${res.status})${detail ? ': ' + String(detail).slice(0, 200) : ''}.`;
}

/** emailed_at is added the first time an issue is sent; reads work without it. */
let emailedColumnReady = false;
async function ensureEmailedColumn(db) {
  if (emailedColumnReady) return;
  try {
    await db.prepare('ALTER TABLE notes ADD COLUMN emailed_at TEXT').run();
  } catch (e) {
    if (!/duplicate column/i.test(String(e && e.message))) throw e;
  }
  emailedColumnReady = true;
}

/**
 * mode 'preview'  → the email as it would be sent, nothing leaves
 * mode 'test'     → one copy to the address given
 * mode 'send'     → every active subscriber, once; the note then reaches the
 *                   site WEEKLY_SITE_DELAY_DAYS later unless it is already public
 */
async function adminMailNote(db, env, request, url, id, mode) {
  const note = await db.prepare('SELECT * FROM notes WHERE id = ?').bind(id).first();
  if (!note) return fail(404, 'No such note.');
  if (note.kind !== 'weekly') return fail(400, "Only Gerdie's Weekly goes out by email.");
  if (note.body.trim().length < 40) return fail(400, 'There is not enough in this issue to send yet.');

  const origin = url.origin;
  const address = env.MAIL_ADDRESS || '[your mailing address will go here before the first issue is sent to subscribers]';
  const extras = await weekExtras(db, origin);

  if (mode === 'preview') {
    return json(weeklyEmail({ note, extras, unsubscribe: origin + '/api/unsubscribe', address, origin }));
  }

  const missing = mailProblems(env, mode === 'send');
  if (missing.length) {
    return fail(400, (mode === 'send' ? 'This cannot go to subscribers yet. Still needed: ' : 'Email is not set up yet. Still needed: ') + missing.join('; ') + '.');
  }

  if (mode === 'test') {
    let payload;
    try { payload = await request.json(); } catch (e) { payload = {}; }
    const to = clean(payload.to, LIMITS.email).toLowerCase();
    if (!to || !isEmail(to)) return fail(400, 'Give the address to send the test to.');
    const mail = weeklyEmail({ note, extras, unsubscribe: origin + '/api/unsubscribe', address, origin });
    const problem = await mailPost(env, '/emails', {
      from: mailFrom(env), reply_to: mailReplyTo(env), to: [to],
      subject: '[Test] ' + mail.subject, html: mail.html, text: mail.text,
    });
    if (problem) return fail(502, problem);
    return json({ ok: true, sent: 1 });
  }

  await ensureEmailedColumn(db);
  const fresh = await db.prepare('SELECT emailed_at FROM notes WHERE id = ?').bind(id).first();
  if (fresh && fresh.emailed_at) return fail(409, 'This issue was already emailed on ' + fresh.emailed_at.slice(0, 10) + '.');

  const { results: people } = await db
    .prepare("SELECT id, email FROM subscribers WHERE status = 'active' ORDER BY id")
    .all();
  if (!people.length) return fail(400, 'Nobody is subscribed yet, so there is no one to send it to.');

  let sent = 0;
  for (let i = 0; i < people.length; i += 100) {
    const batch = [];
    for (const p of people.slice(i, i + 100)) {
      const unsubscribe = await unsubscribeUrl(env, origin, p.id);
      const mail = weeklyEmail({ note, extras, unsubscribe, address, origin });
      batch.push({
        from: mailFrom(env), reply_to: mailReplyTo(env), to: [p.email],
        subject: mail.subject, html: mail.html, text: mail.text,
        headers: { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
    }
    const problem = await mailPost(env, '/emails/batch', batch);
    if (problem) {
      // Nothing is marked as sent, so the issue can be sent again once the
      // problem is fixed. Anyone in an earlier batch would then get it twice;
      // that only arises past 100 subscribers, and the message says so.
      return fail(502, problem + (sent ? ` ${sent} people had already been sent it.` : ' Nobody was sent anything.'));
    }
    sent += batch.length;
  }

  const stamp = now();
  const alreadyPublic = note.status === 'published' && note.published_at && note.published_at <= stamp;
  const siteAt = alreadyPublic ? note.published_at : new Date(Date.now() + WEEKLY_SITE_DELAY_DAYS * 86400000).toISOString();
  await db
    .prepare("UPDATE notes SET status = 'published', emailed_at = ?, published_at = ?, updated_at = ? WHERE id = ?")
    .bind(stamp, siteAt, stamp, id)
    .run();

  return json({ ok: true, sent, siteAt });
}

/**
 * Leaving the list. GET is the link in the email and answers with a page;
 * POST is the one-click button mail apps show, and answers with nothing.
 */
async function unsubscribe(db, env, request, url) {
  const id = Number(url.searchParams.get('s') || 0);
  const given = String(url.searchParams.get('k') || '');
  const expected = id && unsubSecret(env) ? await previewSignature(unsubSecret(env), 'unsub', String(id)) : '';
  const valid = Boolean(expected) && sameString(given, expected);

  if (valid) {
    await db.prepare("UPDATE subscribers SET status = 'removed' WHERE id = ?").bind(id).run();
  }
  if (request.method === 'POST') return new Response('', { status: valid ? 200 : 400 });

  const page = (title, line) => new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} | The Rarest Heart</title><link rel="stylesheet" href="/css/trh.css"></head>
<body><main class="section"><div class="wrap stack" style="max-width:36em"><h1 class="h-sect">${title}</h1><p class="lede">${line}</p><p><a href="/">Back to The Rarest Heart</a></p></div></main></body></html>`,
    { status: valid ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }
  );

  return valid
    ? page("You're off the list.", "No more emails from Gerdie's Weekly. If you change your mind, the signup box is at the bottom of every page.")
    : page('That link did not work.', 'It may have been cut short by your mail app. Write to info@therarestheart.io and you will be taken off by hand.');
}

/* ── moderation ──────────────────────────────────────────── */

function authorised(request, env) {
  const token = request.headers.get('x-admin-token') || '';
  return Boolean(env.ADMIN_TOKEN) && token === env.ADMIN_TOKEN;
}

async function adminListThreads(db, url) {
  const room = url.searchParams.get('room') || 'all';
  const stmt = room === 'all'
    ? db.prepare('SELECT * FROM threads ORDER BY updated_at DESC LIMIT 200')
    : db.prepare('SELECT * FROM threads WHERE room = ? ORDER BY updated_at DESC LIMIT 200').bind(room);

  const { results } = await stmt.all();
  return json({
    threads: results.map((t) => Object.assign(publicThread(t), { email: t.email, hidden: t.status === 'hidden' })),
  });
}

async function adminPatchThread(db, request, id) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const sets = [];
  const binds = [];

  if (typeof payload.status === 'string' && ['open', 'answered', 'hidden'].includes(payload.status)) {
    sets.push('status = ?'); binds.push(payload.status);
  }
  if (typeof payload.newHere === 'boolean') { sets.push('new_here = ?'); binds.push(payload.newHere ? 1 : 0); }
  if (typeof payload.title === 'string') {
    const t = clean(payload.title, LIMITS.title);
    if (t.length < 8) return fail(400, 'Title is too short.');
    sets.push('title = ?'); binds.push(t);
  }
  if (typeof payload.body === 'string') {
    const b = clean(payload.body, LIMITS.body);
    if (b.length < 15) return fail(400, 'Body is too short.');
    sets.push('body = ?'); binds.push(b);
  }

  const adding = Array.isArray(payload.attachments) && payload.attachments.length > 0;
  if (!sets.length && !adding) return fail(400, 'Nothing to change.');

  if (!sets.length) {
    // Files only: make sure the thread is there before hanging anything on it.
    const there = await db.prepare('SELECT id FROM threads WHERE id = ?').bind(id).first();
    if (!there) return fail(404, 'No such thread.');
  } else {
    sets.push('updated_at = ?'); binds.push(now());
    binds.push(id);

    const res = await db.prepare(`UPDATE threads SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
    if (!res.meta.changes) return fail(404, 'No such thread.');
  }

  // Files added while editing, same as a note: uploaded first, then claimed.
  if (adding) await claimAttachments(db, payload, 'thread', id, true);
  return json({ ok: true });
}

async function adminDeleteThread(db, env, id) {
  // Collect the media before the rows it hangs off are gone.
  await purgeThreadAttachments(db, env.MEDIA, id);

  await db.prepare('DELETE FROM replies WHERE thread_id = ?').bind(id).run();
  const res = await db.prepare('DELETE FROM threads WHERE id = ?').bind(id).run();
  if (!res.meta.changes) return fail(404, 'No such thread.');
  return json({ ok: true });
}

async function adminPatchReply(db, request, id) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const existing = await db.prepare('SELECT thread_id, status FROM replies WHERE id = ?').bind(id).first();
  if (!existing) return fail(404, 'No such reply.');

  const sets = [];
  const binds = [];
  let countDelta = 0;

  if (typeof payload.status === 'string' && ['visible', 'hidden'].includes(payload.status)) {
    sets.push('status = ?'); binds.push(payload.status);
    // The count on the card should match what a reader can actually see.
    if (payload.status !== existing.status) {
      countDelta = payload.status === 'hidden' ? -1 : 1;
    }
  }
  if (typeof payload.body === 'string') {
    const b = clean(payload.body, LIMITS.body);
    if (b.length < 2) return fail(400, 'Body is empty.');
    sets.push('body = ?'); binds.push(b);
  }

  if (!sets.length) return fail(400, 'Nothing to change.');
  binds.push(id);

  const res = await db.prepare(`UPDATE replies SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run();
  if (!res.meta.changes) return fail(404, 'No such reply.');

  if (countDelta !== 0) {
    await db
      .prepare('UPDATE threads SET reply_count = MAX(reply_count + ?, 0) WHERE id = ?')
      .bind(countDelta, existing.thread_id)
      .run();
  }

  return json({ ok: true });
}

async function adminDeleteReply(db, env, id) {
  const reply = await db.prepare('SELECT thread_id, status FROM replies WHERE id = ?').bind(id).first();
  if (!reply) return fail(404, 'No such reply.');

  await purgeAttachments(db, env.MEDIA, 'reply', id);
  await db.prepare('DELETE FROM replies WHERE id = ?').bind(id).run();

  // A hidden reply was already taken off the count when it was hidden.
  if (reply.status !== 'hidden') {
    await db
      .prepare('UPDATE threads SET reply_count = MAX(reply_count - 1, 0) WHERE id = ?')
      .bind(reply.thread_id)
      .run();
  }

  return json({ ok: true });
}

async function adminListSubscribers(db, url) {
  if (url.searchParams.get('format') === 'csv') {
    const { results } = await db
      .prepare("SELECT name, email, source, created_at FROM subscribers WHERE status = 'active' ORDER BY created_at")
      .all();

    const esc = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['name', 'email', 'source', 'joined'].join(',')]
      .concat(results.map((r) => [r.name, r.email, r.source, r.created_at].map(esc).join(',')));

    return new Response(rows.join('\n'), {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="commons-subscribers.csv"',
        'cache-control': 'no-store',
      },
    });
  }

  const { results } = await db
    .prepare("SELECT id, name, email, source, created_at FROM subscribers WHERE status = 'active' ORDER BY created_at DESC LIMIT 500")
    .all();

  return json({ subscribers: results, count: results.length });
}

/* ── attachments ─────────────────────────────────────────── */

/**
 * The only file types this site will store or serve. The browser's own
 * content-type is never trusted; the extension decides, and these values are
 * what we send back. SVG and anything executable are deliberately absent —
 * they would run as code on our own origin.
 */
const MEDIA_TYPES = {
  jpg:  ['image/jpeg', 'image'],
  jpeg: ['image/jpeg', 'image'],
  png:  ['image/png', 'image'],
  gif:  ['image/gif', 'image'],
  webp: ['image/webp', 'image'],
  avif: ['image/avif', 'image'],
  heic: ['image/heic', 'image'],
  mp4:  ['video/mp4', 'video'],
  m4v:  ['video/mp4', 'video'],
  webm: ['video/webm', 'video'],
  mov:  ['video/quicktime', 'video'],
  mp3:  ['audio/mpeg', 'audio'],
  m4a:  ['audio/mp4', 'audio'],
  wav:  ['audio/wav', 'audio'],
  pdf:  ['application/pdf', 'doc'],
  doc:  ['application/msword', 'doc'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'doc'],
  xls:  ['application/vnd.ms-excel', 'doc'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'doc'],
  ppt:  ['application/vnd.ms-powerpoint', 'doc'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'doc'],
  csv:  ['text/csv', 'doc'],
  txt:  ['text/plain', 'doc'],
  md:   ['text/markdown', 'doc'],
};

const UPLOADS = {
  // What a visitor to the Commons may attach. Video is left off on purpose:
  // anonymous video costs storage and invites what nobody wants to moderate.
  // Widen this list when the room is worth the risk.
  publicMedia: ['image', 'doc'],
  publicMaxBytes: 15 * 1024 * 1024,
  publicPerPost: 4,
  // Counted apart from posts, and set high enough that four photos on each of
  // six posts never trips it.
  publicPerHour: 30,
  // Yours. 95 MB is the ceiling Cloudflare puts on a single request body;
  // bigger files go up in parts instead, which has no practical ceiling.
  adminMaxBytes: 95 * 1024 * 1024,
  adminPerPost: 16,
  partBytes: 32 * 1024 * 1024,
  caption: 300,
  // Unclaimed uploads are swept after this long. Someone who starts a post,
  // attaches a photo and wanders off should not leave bytes behind forever.
  orphanHours: 24,
};

const OWNER_KINDS = ['note', 'thread', 'reply'];

function extensionOf(filename) {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(filename || '');
  return m ? m[1].toLowerCase() : '';
}

/** Keep the name readable, keep it safe to put in a URL or a download header. */
function safeFilename(filename) {
  const name = String(filename || '')
    .replace(/[\\/]/g, '-')
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim()
    .slice(0, 120);
  return name || 'file';
}

function publicAttachment(a) {
  return {
    id: a.id,
    media: a.media,
    filename: a.filename,
    contentType: a.content_type,
    bytes: a.bytes,
    caption: a.caption || '',
    url: '/api/files/' + a.id + '/' + encodeURIComponent(a.filename),
  };
}

/**
 * The attachments table is created by schema.sql, which is applied by hand and
 * so can lag a deploy. Every read of it goes through here: a note or a thread
 * has to keep rendering whether or not the table has landed yet, because the
 * alternative is a 500 on writing that has nothing to do with attachments.
 * Anything other than a missing table is a real fault and is rethrown.
 */
async function readAttachments(db, sql, binds) {
  try {
    const { results } = await db.prepare(sql).bind(...binds).all();
    return results;
  } catch (err) {
    const message = (err && err.message) || '';
    if (/no such table/i.test(message)) {
      console.error('attachments table is not there yet; run schema.sql');
      return [];
    }
    throw err;
  }
}

/** Attachments for one post, in the order they were arranged. */
async function attachmentsFor(db, kind, id, includeHidden) {
  const where = includeHidden ? '' : " AND status = 'visible'";
  return readAttachments(
    db,
    `SELECT * FROM attachments WHERE owner_kind = ? AND owner_id = ?${where}
     ORDER BY sort ASC, id ASC`,
    [kind, id]
  );
}

/** The same, for every reply in a thread, as a map of reply id to list. */
async function attachmentsForReplies(db, threadId) {
  const results = await readAttachments(
    db,
    `SELECT a.* FROM attachments a
     JOIN replies r ON r.id = a.owner_id
     WHERE a.owner_kind = 'reply' AND a.status = 'visible' AND r.thread_id = ?
     ORDER BY a.sort ASC, a.id ASC`,
    [threadId]
  );

  const byReply = {};
  results.forEach((a) => {
    (byReply[a.owner_id] = byReply[a.owner_id] || []).push(publicAttachment(a));
  });
  return byReply;
}

/**
 * Hand the uploads this poster just made to the post they belong to. Only
 * rows still unclaimed and carrying the same session id can be taken, so one
 * person's upload can never be hung off another person's post.
 */
async function claimAttachments(db, payload, kind, ownerId, isAdmin) {
  const ids = Array.isArray(payload.attachments) ? payload.attachments : [];
  const session = clean(payload.uploadSession, 80);
  if (!ids.length || !session) return 0;

  const max = isAdmin ? UPLOADS.adminPerPost : UPLOADS.publicPerPost;
  const wanted = ids.map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, max);
  if (!wanted.length) return 0;

  const holes = wanted.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT id, media FROM attachments
       WHERE id IN (${holes}) AND session_id = ? AND owner_kind = 'orphan'`
    )
    .bind(...wanted, session)
    .all();

  const allowed = new Set(
    results
      .filter((a) => isAdmin || UPLOADS.publicMedia.includes(a.media))
      .map((a) => a.id)
  );

  // Keep the order the poster arranged them in, not the order they uploaded.
  const ordered = wanted.filter((id) => allowed.has(id));
  if (!ordered.length) return 0;

  // Carry on from the files already on this post rather than starting at zero
  // again. Editing a note to add a second batch used to number them 0,1,2…
  // on top of the first batch's 0,1,2…, and two files sharing a sort are put
  // in whatever order their ids happen to fall in.
  const last = await db
    .prepare('SELECT MAX(sort) AS top FROM attachments WHERE owner_kind = ? AND owner_id = ?')
    .bind(kind, ownerId)
    .first();
  const base = last && Number.isInteger(last.top) ? last.top + 1 : 0;

  // Captions ride along with the post, so they are saved in the same breath
  // and a visitor with no admin token can still caption a photo.
  const captions = {};
  (Array.isArray(payload.captions) ? payload.captions : []).forEach((c) => {
    if (c && Number.isInteger(Number(c.id))) {
      captions[Number(c.id)] = clean(c.caption, UPLOADS.caption);
    }
  });

  await db.batch(
    ordered.map((id, i) =>
      db
        .prepare(
          `UPDATE attachments SET owner_kind = ?, owner_id = ?, sort = ?, caption = ?
           WHERE id = ? AND session_id = ? AND owner_kind = 'orphan'`
        )
        .bind(kind, ownerId, base + i, captions[id] || '', id, session)
    )
  );

  return ordered.length;
}

/** Drop the rows and the bytes together. Used when a post is deleted. */
async function purgeAttachments(db, bucket, kind, ownerId) {
  const rows = await attachmentsFor(db, kind, ownerId, true);
  if (!rows.length) return;

  if (bucket) {
    try {
      await bucket.delete(rows.map((r) => r.r2_key));
    } catch (err) {
      // A missing object must not block the delete the moderator asked for.
      console.error('r2 delete failed', err && err.message);
    }
  }

  await db
    .prepare('DELETE FROM attachments WHERE owner_kind = ? AND owner_id = ?')
    .bind(kind, ownerId)
    .run();
}

/** Every reply's attachments in one go, before the replies themselves go. */
async function purgeThreadAttachments(db, bucket, threadId) {
  const results = await readAttachments(
    db,
    `SELECT a.id, a.r2_key FROM attachments a
     JOIN replies r ON r.id = a.owner_id
     WHERE a.owner_kind = 'reply' AND r.thread_id = ?`,
    [threadId]
  );

  if (results.length) {
    if (bucket) {
      try { await bucket.delete(results.map((r) => r.r2_key)); }
      catch (err) { console.error('r2 delete failed', err && err.message); }
    }
    await db
      .prepare(`DELETE FROM attachments WHERE id IN (${results.map(() => '?').join(',')})`)
      .bind(...results.map((r) => r.id))
      .run();
  }

  await purgeAttachments(db, bucket, 'thread', threadId);
}

/**
 * Sweep uploads nobody ever attached to anything. Cheap enough to run on every
 * upload, and it has to be awaited: a promise left dangling after the response
 * is returned gets cancelled, so a fire-and-forget sweep never ran at all.
 */
async function sweepOrphans(db, bucket) {
  const cutoff = new Date(Date.now() - UPLOADS.orphanHours * 3600 * 1000).toISOString();
  const { results } = await db
    .prepare("SELECT id, r2_key FROM attachments WHERE owner_kind = 'orphan' AND created_at < ? LIMIT 100")
    .bind(cutoff)
    .all();

  if (!results.length) return;

  if (bucket) {
    try { await bucket.delete(results.map((r) => r.r2_key)); }
    catch (err) { console.error('r2 sweep failed', err && err.message); }
  }

  await db
    .prepare(`DELETE FROM attachments WHERE id IN (${results.map(() => '?').join(',')})`)
    .bind(...results.map((r) => r.id))
    .run();
}

/** What an upload request is asking for, or why we are turning it down. */
function readUploadIntent(url, request, isAdmin) {
  const bucketMissing = 'File storage is not connected yet.';
  const filename = safeFilename(url.searchParams.get('name'));
  const ext = extensionOf(filename);
  const type = MEDIA_TYPES[ext];

  if (!type) {
    return { error: ext
      ? '.' + ext + ' files are not accepted. Images, video, audio, PDFs and Office documents are.'
      : 'That file has no extension, so there is no telling what it is.' };
  }

  const [contentType, media] = type;
  if (!isAdmin && !UPLOADS.publicMedia.includes(media)) {
    return { error: media === 'video'
      ? 'Video cannot be posted to the Commons. An image or a document can.'
      : 'That kind of file cannot be posted here.' };
  }

  const session = clean(request.headers.get('x-upload-session'), 80);
  if (session.length < 8) return { error: 'This upload is missing its session. Reload the page and try again.' };

  return { filename, ext, contentType, media, session, bucketMissing };
}

function uploadKey(session, ext) {
  return 'up/' + session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) + '/' +
    crypto.randomUUID() + '.' + ext;
}

/**
 * What the upload box needs to know before it draws itself: whether there is
 * anywhere to put a file at all, and what this visitor is allowed to send.
 * Without this the button would sit there live but dead until R2 is switched
 * on in the dashboard.
 */
function uploadLimits(env, request) {
  const isAdmin = authorised(request, env);
  return json({
    enabled: Boolean(env.MEDIA),
    admin: isAdmin,
    media: isAdmin ? ['image', 'video', 'audio', 'doc'] : UPLOADS.publicMedia,
    maxBytes: isAdmin ? UPLOADS.adminMaxBytes : UPLOADS.publicMaxBytes,
    perPost: isAdmin ? UPLOADS.adminPerPost : UPLOADS.publicPerPost,
    parts: isAdmin,
  });
}

/** One request, one file. Everything a phone camera photo needs. */
async function putUpload(db, env, request, url) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  const isAdmin = authorised(request, env);
  const intent = readUploadIntent(url, request, isAdmin);
  if (intent.error) return fail(400, intent.error);

  const declared = Number(request.headers.get('content-length') || 0);
  const cap = isAdmin ? UPLOADS.adminMaxBytes : UPLOADS.publicMaxBytes;

  if (!declared) return fail(411, 'That upload did not say how big it is.');
  if (declared > cap) {
    return fail(413, isAdmin
      ? 'Over ' + mb(cap) + ' has to go up in parts. The upload box does that for you.'
      : 'That file is ' + mb(declared) + '. The limit here is ' + mb(cap) + '.');
  }

  const ipHash = await hashIp(request, env.IP_SALT);
  if (!isAdmin && (await overLimit(db, 'up:' + ipHash, UPLOADS.publicPerHour))) {
    return fail(429, 'That is a lot of uploading in one hour. Try again later.');
  }

  const key = uploadKey(intent.session, intent.ext);
  await bucket.put(key, request.body, {
    httpMetadata: { contentType: intent.contentType },
  });

  const row = await insertAttachment(db, {
    key,
    session: intent.session,
    filename: intent.filename,
    contentType: intent.contentType,
    media: intent.media,
    bytes: declared,
    ipHash,
  });

  try { await sweepOrphans(db, bucket); }
  catch (err) { console.error('sweep failed', err && err.message); }

  return json({ ok: true, attachment: publicAttachment(row) }, 201);
}

async function insertAttachment(db, f) {
  const res = await db
    .prepare(
      `INSERT INTO attachments
         (r2_key, owner_kind, session_id, filename, content_type, media, bytes, created_at, ip_hash)
       VALUES (?, 'orphan', ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(f.key, f.session, f.filename, f.contentType, f.media, f.bytes, now(), f.ipHash)
    .run();

  return {
    id: res.meta.last_row_id,
    media: f.media,
    filename: f.filename,
    content_type: f.contentType,
    bytes: f.bytes,
    caption: '',
  };
}

const mb = (bytes) => Math.round(bytes / (1024 * 1024)) + ' MB';

/* Big files, in parts. Yours only — a visitor has no need of it. */

async function startMultipart(db, env, request, url) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  const intent = readUploadIntent(url, request, true);
  if (intent.error) return fail(400, intent.error);

  const key = uploadKey(intent.session, intent.ext);
  const upload = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType: intent.contentType },
  });

  return json({ ok: true, key, uploadId: upload.uploadId, partBytes: UPLOADS.partBytes });
}

async function putPart(env, request, url) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  const key = url.searchParams.get('key') || '';
  const uploadId = url.searchParams.get('uploadId') || '';
  const part = Number(url.searchParams.get('part') || 0);
  const session = clean(request.headers.get('x-upload-session'), 80);

  if (!key.startsWith('up/' + session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) + '/')) {
    return fail(403, 'That upload belongs to another session.');
  }
  if (!uploadId || !Number.isInteger(part) || part < 1 || part > 10000) {
    return fail(400, 'That part number makes no sense.');
  }

  const upload = bucket.resumeMultipartUpload(key, uploadId);
  const uploaded = await upload.uploadPart(part, request.body);
  return json({ ok: true, partNumber: uploaded.partNumber, etag: uploaded.etag });
}

async function finishMultipart(db, env, request) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const key = String(payload.key || '');
  const uploadId = String(payload.uploadId || '');
  const session = clean(request.headers.get('x-upload-session'), 80);
  const filename = safeFilename(payload.name);
  const ext = extensionOf(filename);
  const type = MEDIA_TYPES[ext];
  const parts = Array.isArray(payload.parts) ? payload.parts : [];

  if (!type) return fail(400, 'That file type is not accepted.');
  if (!key.startsWith('up/' + session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) + '/')) {
    return fail(403, 'That upload belongs to another session.');
  }
  if (!uploadId || !parts.length) return fail(400, 'There is nothing to finish.');

  const upload = bucket.resumeMultipartUpload(key, uploadId);
  const object = await upload.complete(
    parts.map((p) => ({ partNumber: Number(p.partNumber), etag: String(p.etag) }))
  );

  const row = await insertAttachment(db, {
    key,
    session,
    filename,
    contentType: type[0],
    media: type[1],
    bytes: object.size,
    ipHash: await hashIp(request, env.IP_SALT),
  });

  try { await sweepOrphans(db, bucket); }
  catch (err) { console.error('sweep failed', err && err.message); }

  return json({ ok: true, attachment: publicAttachment(row) }, 201);
}

async function abortMultipart(env, request, url) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  const key = url.searchParams.get('key') || '';
  const uploadId = url.searchParams.get('uploadId') || '';
  const session = clean(request.headers.get('x-upload-session'), 80);

  if (!key.startsWith('up/' + session.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) + '/')) {
    return fail(403, 'That upload belongs to another session.');
  }

  try { await bucket.resumeMultipartUpload(key, uploadId).abort(); }
  catch (err) { /* already gone is the outcome we wanted */ }

  return json({ ok: true });
}

/* Serving the bytes back out. */

/** A hidden post must take its media with it, or the URLs stay live. */
async function attachmentIsPublic(db, row) {
  if (row.status !== 'visible') return false;

  if (row.owner_kind === 'note') {
    const n = await db.prepare('SELECT status FROM notes WHERE id = ?').bind(row.owner_id).first();
    return !!n && n.status === 'published';
  }
  if (row.owner_kind === 'thread') {
    const t = await db.prepare('SELECT status FROM threads WHERE id = ?').bind(row.owner_id).first();
    return !!t && t.status !== 'hidden';
  }
  if (row.owner_kind === 'reply') {
    const r = await db
      .prepare(
        `SELECT r.status AS rs, t.status AS ts FROM replies r
         JOIN threads t ON t.id = r.thread_id WHERE r.id = ?`
      )
      .bind(row.owner_id)
      .first();
    return !!r && r.rs === 'visible' && r.ts !== 'hidden';
  }

  // An orphan is a draft. Only you can see it, and only until the sweep.
  return false;
}

/**
 * A draft's files are not public, and serveFile lets you past that on the
 * X-Admin-Token header — but a "View" link is a plain navigation and cannot
 * send a header, so clicking it on your own unpublished note returned 404.
 *
 * The admin file list therefore hands out a short-lived signed link instead.
 * The signature is an HMAC over the attachment id and the expiry, keyed on
 * the admin token, so it cannot be forged, cannot be moved to another file,
 * stops working after two hours, and never puts the token itself in a URL.
 * It stays an ordinary URL, which matters for video: the browser can still
 * make Range requests against it, so seeking works.
 */
const PREVIEW_TTL_MS = 2 * 60 * 60 * 1000;

async function previewSignature(secret, id, exp) {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(id + '.' + exp));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

async function previewKey(env, id) {
  if (!env.ADMIN_TOKEN) return '';
  const exp = Date.now() + PREVIEW_TTL_MS;
  return exp + '.' + (await previewSignature(env.ADMIN_TOKEN, id, exp));
}

/** Same length every time, so comparing them leaks nothing about the secret. */
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function validPreviewKey(env, request, id) {
  if (!env.ADMIN_TOKEN) return false;
  const given = new URL(request.url).searchParams.get('k') || '';
  const cut = given.indexOf('.');
  if (cut < 1) return false;

  const exp = Number(given.slice(0, cut));
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  return sameString(given.slice(cut + 1), await previewSignature(env.ADMIN_TOKEN, id, exp));
}

async function serveFile(db, env, request, id) {
  const bucket = env.MEDIA;
  if (!bucket) return fail(503, 'File storage is not connected yet.');

  const row = await db.prepare('SELECT * FROM attachments WHERE id = ?').bind(id).first();
  if (!row) return fail(404, 'No such file.');

  const maySee = (await attachmentIsPublic(db, row))
    || authorised(request, env)
    || (await validPreviewKey(env, request, id));
  if (!maySee) return fail(404, 'No such file.');

  const headers = new Headers({
    'content-type': row.content_type,
    'cache-control': 'public, max-age=31536000, immutable',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    // Images, video and audio play in the page. Everything else downloads,
    // which is also what keeps a document from rendering on our own origin.
    'content-disposition':
      (row.media === 'doc' ? 'attachment' : 'inline') +
      "; filename*=UTF-8''" + encodeURIComponent(row.filename),
  });

  if (request.method === 'HEAD') {
    const head = await bucket.head(row.r2_key);
    if (!head) return fail(404, 'No such file.');
    headers.set('content-length', String(head.size));
    headers.set('etag', head.httpEtag);
    return new Response(null, { headers });
  }

  // R2 reads the Range header itself, which is what lets a video seek.
  const object = await bucket.get(row.r2_key, {
    range: request.headers,
    onlyIf: request.headers,
  });

  if (!object) return fail(404, 'No such file.');
  headers.set('etag', object.httpEtag);

  if (!('body' in object)) return new Response(null, { status: 304, headers });

  if (object.range && (object.range.offset || object.range.length !== object.size)) {
    const start = object.range.offset || 0;
    const length = object.range.length === undefined ? object.size - start : object.range.length;
    headers.set('content-range', 'bytes ' + start + '-' + (start + length - 1) + '/' + object.size);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }

  headers.set('content-length', String(object.size));
  return new Response(object.body, { headers });
}

/* Moderating one file at a time, same as a reply. */

async function adminListAttachments(db, env, url) {
  const kind = url.searchParams.get('kind') || '';
  const ownerId = Number(url.searchParams.get('id') || 0);
  if (!OWNER_KINDS.includes(kind) || !ownerId) return fail(400, 'Which post?');

  const rows = await attachmentsFor(db, kind, ownerId, true);
  const attachments = await Promise.all(rows.map(async (a) => {
    const key = await previewKey(env, a.id);
    return Object.assign(publicAttachment(a), {
      status: a.status,
      // Opens a draft's or a hidden file in the browser, where the header
      // a fetch would send cannot follow.
      previewUrl: key ? '/api/files/' + a.id + '/' + encodeURIComponent(a.filename) + '?k=' + key : null,
    });
  }));
  return json({ attachments });
}

async function adminPatchAttachment(db, request, id) {
  let payload;
  try { payload = await request.json(); } catch (e) { return fail(400, 'Expected JSON.'); }

  const sets = [];
  const binds = [];

  if (typeof payload.status === 'string' && ['visible', 'hidden'].includes(payload.status)) {
    sets.push('status = ?');
    binds.push(payload.status);
  }
  if (typeof payload.caption === 'string') {
    sets.push('caption = ?');
    binds.push(clean(payload.caption, UPLOADS.caption));
  }
  if (Number.isInteger(payload.sort)) {
    sets.push('sort = ?');
    binds.push(payload.sort);
  }

  if (!sets.length) return fail(400, 'Nothing to change.');

  const res = await db
    .prepare(`UPDATE attachments SET ${sets.join(', ')} WHERE id = ?`)
    .bind(...binds, id)
    .run();

  if (!res.meta.changes) return fail(404, 'No such file.');
  return json({ ok: true });
}

async function adminDeleteAttachment(db, env, id) {
  const row = await db.prepare('SELECT r2_key FROM attachments WHERE id = ?').bind(id).first();
  if (!row) return fail(404, 'No such file.');

  if (env.MEDIA) {
    try { await env.MEDIA.delete(row.r2_key); }
    catch (err) { console.error('r2 delete failed', err && err.message); }
  }

  await db.prepare('DELETE FROM attachments WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

/* ── router ──────────────────────────────────────────────── */

async function api(request, env, url) {
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;
  const db = env.DB;

  if (!db) return fail(503, 'The Commons database is not connected yet.');

  if (path === '/api/rooms' && method === 'GET') return json({ rooms: ROOMS });

  if (path === '/api/subscribe' && method === 'POST') return subscribe(db, request, env);

  if (path === '/api/notes' && method === 'GET') return listNotes(db, url);

  if (path === '/api/uploads') {
    if (method === 'GET') return uploadLimits(env, request);
    if (method === 'POST') return putUpload(db, env, request, url);
    return fail(405, 'Method not allowed.');
  }

  if (path === '/api/uploads/multipart') {
    if (!authorised(request, env)) return fail(401, 'Not authorised.');
    if (method === 'POST') return startMultipart(db, env, request, url);
    if (method === 'PUT') return putPart(env, request, url);
    if (method === 'DELETE') return abortMultipart(env, request, url);
    return fail(405, 'Method not allowed.');
  }

  if (path === '/api/uploads/multipart/complete' && method === 'POST') {
    if (!authorised(request, env)) return fail(401, 'Not authorised.');
    return finishMultipart(db, env, request);
  }

  const fm = path.match(/^\/api\/files\/(\d+)(?:\/[^/]*)?$/);
  if (fm && (method === 'GET' || method === 'HEAD')) return serveFile(db, env, request, Number(fm[1]));

  if (path === '/api/unsubscribe' && (method === 'GET' || method === 'POST')) return unsubscribe(db, env, request, url);
  if (path === '/api/glossary' && method === 'GET') return listGlossary(db);
  if (path === '/api/search' && method === 'GET') return search(db, url);

  const nm = path.match(/^\/api\/notes\/([a-z0-9-]+)$/);
  if (nm && method === 'GET') return getNote(db, nm[1]);

  if (path === '/api/threads') {
    if (method === 'GET') return listThreads(db, url);
    if (method === 'POST') return createThread(db, request, env);
    return fail(405, 'Method not allowed.');
  }

  let m = path.match(/^\/api\/threads\/(\d+)$/);
  if (m && method === 'GET') return getThread(db, Number(m[1]));

  m = path.match(/^\/api\/threads\/(\d+)\/replies$/);
  if (m && method === 'POST') return createReply(db, request, env, Number(m[1]));

  if (path.startsWith('/api/admin/')) {
    if (!authorised(request, env)) return fail(401, 'Not authorised.');

    if (path === '/api/admin/threads' && method === 'GET') return adminListThreads(db, url);
    if (path === '/api/admin/subscribers' && method === 'GET') return adminListSubscribers(db, url);

    if (path === '/api/admin/notes') {
      if (method === 'GET') return adminListNotes(db);
      if (method === 'POST') return adminCreateNote(db, request);
    }

    m = path.match(/^\/api\/admin\/notes\/(\d+)\/(preview|test|send)$/);
    if (m && (m[2] === 'preview' ? method === 'GET' : method === 'POST')) {
      return adminMailNote(db, env, request, url, Number(m[1]), m[2]);
    }

    m = path.match(/^\/api\/admin\/notes\/(\d+)$/);
    if (m && method === 'PATCH') return adminPatchNote(db, request, Number(m[1]));
    if (m && method === 'DELETE') return adminDeleteNote(db, env, Number(m[1]));

    if (path === '/api/admin/glossary' && method === 'POST') return adminSaveTerm(db, request);
    m = path.match(/^\/api\/admin\/glossary\/(\d+)$/);
    if (m && method === 'DELETE') return adminDeleteTerm(db, Number(m[1]));

    m = path.match(/^\/api\/admin\/threads\/(\d+)$/);
    if (m && method === 'PATCH') return adminPatchThread(db, request, Number(m[1]));
    if (m && method === 'DELETE') return adminDeleteThread(db, env, Number(m[1]));

    m = path.match(/^\/api\/admin\/replies\/(\d+)$/);
    if (m && method === 'PATCH') return adminPatchReply(db, request, Number(m[1]));
    if (m && method === 'DELETE') return adminDeleteReply(db, env, Number(m[1]));

    if (path === '/api/admin/attachments' && method === 'GET') return adminListAttachments(db, env, url);

    m = path.match(/^\/api\/admin\/attachments\/(\d+)$/);
    if (m && method === 'PATCH') return adminPatchAttachment(db, request, Number(m[1]));
    if (m && method === 'DELETE') return adminDeleteAttachment(db, env, Number(m[1]));

    return fail(404, 'No such endpoint.');
  }

  return fail(404, 'No such endpoint.');
}

/* ── what search engines and link previews read ──────────────
   The lists and notes are drawn in the browser, so a crawler that runs no
   script saw only "Loading". These pages get the same titles and links
   written into the HTML here; the page script then redraws them as before. */

const SITE = 'https://therarestheart.io';
const SITE_PAGES = ['/', '/commons', '/notes', '/weekly', '/contact'];
const KIND_LABELS = { write: 'Writing', build: 'Build log', find: 'Research', weekly: 'Gerdie’s Weekly' };

const noteUrl = (slug) => `/note?n=${encodeURIComponent(slug)}`;

const longDate = (iso) => new Date(iso).toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York',
});

/** Same rule as listNotes: published, not dated ahead, weekly only by name. */
async function liveNotes(db, kind, limit) {
  const where = kind === 'all'
    ? "status = 'published' AND published_at <= ? AND kind != 'weekly'"
    : kind === 'any'
      ? "status = 'published' AND published_at <= ?"
      : "status = 'published' AND published_at <= ? AND kind = ?";
  const binds = kind === 'all' || kind === 'any' ? [now()] : [now(), kind];
  const { results } = await db
    .prepare(`SELECT slug, kind, title, summary, published_at, updated_at FROM notes WHERE ${where} ORDER BY published_at DESC LIMIT ?`)
    .bind(...binds, limit)
    .all();
  return results;
}

function cardsHtml(notes) {
  return notes.map((n) => `<a class="card" href="${noteUrl(n.slug)}">`
    + `<div class="card__cap${n.kind === 'write' ? '' : ' card__cap--' + esc(n.kind)}"><span>${esc(KIND_LABELS[n.kind] || 'Note')}</span></div>`
    + `<div class="card__body"><h3 class="h-card">${esc(n.title)}</h3>`
    + (n.summary ? `<p class="muted">${esc(n.summary)}</p>` : '')
    + `<div class="card__foot"><span class="hand">${esc(longDate(n.published_at))}</span></div></div></a>`).join('');
}

function noteHtml(n) {
  const body = bodyBlocks(n.body).map((b) => {
    if (b.chart) {
      const rows = b.chart.rows.map((r) => `${esc(r.label)}: ${esc(r.shown)}`).join('<br>');
      return `<p><strong>${esc(b.chart.title)}</strong><br>${rows}</p>`;
    }
    if (b.heading) return `<h${b.heading}>${tokensHtml(inlineTokens(b.text))}</h${b.heading}>`;
    return `<p>${b.lines.map((l) => tokensHtml(inlineTokens(l))).join('<br>')}</p>`;
  }).join('');

  return `<p class="eyebrow">${esc(KIND_LABELS[n.kind] || 'Note')} &middot; ${esc(longDate(n.published_at))}</p>`
    + `<h1 class="h-hero">${esc(n.title)}</h1>`
    + (n.summary ? `<p class="lede">${esc(n.summary)}</p>` : '')
    + `<div class="stack">${body}</div>`;
}

/** The preview tags for one note. The other pages carry theirs in the file. */
function noteHead(n) {
  const url = SITE + noteUrl(n.slug);
  const title = `${n.title} | The Rarest Heart`;
  const text = n.summary || tokensText(inlineTokens(String(n.body || '').replace(/\s+/g, ' ').slice(0, 160)));
  const meta = (attr, key, value) => `<meta ${attr}="${key}" content="${esc(value)}">`;
  return [
    meta('name', 'description', text),
    `<link rel="canonical" href="${esc(url)}">`,
    meta('property', 'og:type', 'article'),
    meta('property', 'og:site_name', 'The Rarest Heart'),
    meta('property', 'og:url', url),
    meta('property', 'og:title', title),
    meta('property', 'og:description', text),
    meta('property', 'og:image', `${SITE}/og-image.png`),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('property', 'og:image:alt', 'The Rarest Heart. Late is a feeling, not a fact.'),
    meta('name', 'twitter:card', 'summary_large_image'),
    meta('name', 'twitter:title', title),
    meta('name', 'twitter:description', text),
    meta('name', 'twitter:image', `${SITE}/og-image.png`),
  ].join('\n') + '\n';
}

const fill = (html) => ({
  element(e) {
    e.setInnerContent(html, { html: true });
    e.removeAttribute('aria-busy');
  },
});

async function rewriteFor(db, url, path) {
  const rewriter = new HTMLRewriter();

  if (path === '/') {
    const [notes, weekly] = await Promise.all([liveNotes(db, 'all', 3), liveNotes(db, 'weekly', 1)]);
    if (notes.length) rewriter.on('[data-home-notes]', fill(cardsHtml(notes)));
    if (weekly.length) rewriter.on('[data-home-weekly]', fill(cardsHtml(weekly)));
    return notes.length || weekly.length ? rewriter : null;
  }

  if (path === '/notes' || path === '/weekly') {
    const asked = url.searchParams.get('kind');
    const kind = path === '/weekly' ? 'weekly' : NOTE_KINDS.includes(asked) ? asked : 'all';
    const notes = await liveNotes(db, kind, 100);
    if (!notes.length) return null;
    return rewriter
      .on('[data-notes-list]', fill(cardsHtml(notes)))
      .on('[data-notes-count]', fill(`Showing ${notes.length}.`));
  }

  const slug = url.searchParams.get('n') || '';
  const note = await db
    .prepare("SELECT * FROM notes WHERE slug = ? AND status = 'published' AND published_at <= ?")
    .bind(slug, now())
    .first();
  if (!note) return null;   // the file's own noindex stands

  return rewriter
    .on('title', { element(e) { e.setInnerContent(`${note.title} | The Rarest Heart`); } })
    .on('meta[name="robots"]', { element(e) { e.remove(); } })
    .on('head', { element(e) { e.append(noteHead(note), { html: true }); } })
    .on('[data-note]', fill(noteHtml(note)));
}

const RENDERED = ['/', '/notes', '/weekly', '/note'];

async function renderedPage(request, env, url) {
  // Ask for the whole file: a "not modified" answer would leave an old list.
  const headers = new Headers(request.headers);
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  const page = await env.ASSETS.fetch(new Request(request, { headers }));
  if (page.status !== 200 || !env.DB) return page;

  try {
    const rewriter = await rewriteFor(env.DB, url, url.pathname);
    if (!rewriter) return page;
    const out = rewriter.transform(page);
    const fresh = new Headers(out.headers);
    fresh.delete('etag');
    fresh.delete('content-length');
    fresh.set('cache-control', 'no-cache');
    return new Response(out.body, { status: 200, headers: fresh });
  } catch (err) {
    // The page still works without this; the browser draws it.
    console.error('render error', err && err.stack ? err.stack : err);
    return env.ASSETS.fetch(new Request(request, { headers }));
  }
}

async function sitemap(env) {
  let notes = [];
  try {
    if (env.DB) notes = await liveNotes(env.DB, 'any', 5000);
  } catch (err) {
    console.error('sitemap error', err && err.stack ? err.stack : err);
  }
  const entries = SITE_PAGES.map((p) => `  <url><loc>${SITE}${p}</loc></url>`).concat(notes.map((n) =>
    `  <url><loc>${esc(SITE + noteUrl(n.slug))}</loc><lastmod>${esc(String(n.updated_at || n.published_at).slice(0, 10))}</lastmod></url>`));
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`,
    { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(request, env, url);
      } catch (err) {
        console.error('api error', err && err.stack ? err.stack : err);
        return fail(500, 'Something broke at our end.');
      }
    }

    // Removed pages. An old saved copy of /safe outlived the file, so answer
    // for it here, ahead of anything cached.
    if (/^\/safe(\.html)?\/?$/i.test(url.pathname)) {
      const missing = await env.ASSETS.fetch(new URL('/removed-page', url));
      return new Response(missing.body, {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.pathname === '/sitemap.xml') return sitemap(env);
      if (RENDERED.includes(url.pathname)) return renderedPage(request, env, url);
    }

    return env.ASSETS.fetch(request);
  },
};

'use strict';
// Action Item Tracker API (Express). In production it runs on Render; GitHub Pages serves the page.
// What is here, top to bottom:
//   security headers (helmet, CSP), CORS for FRONTEND_ORIGIN, JSON size limits
//   /api/cron/*   the hourly and daily email jobs, called by GitHub Actions (OIDC token or CRON_SECRET)
//   /api/relay/*  the Apps Script mail relay collects queued emails here (MAIL_RELAY_SECRET)
//   CSRF check (X-Requested-With), then login with bearer tokens (only their SHA-256 is stored)
//   /api/data, /items, /config, /people, /users, /reminders: the app itself, every route checking
//   the caller's role and departments with shared/core.js
//   locally it also serves public/ so one process runs the whole app
require('dotenv').config();

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');

const Core = require('../shared/core');
const db = require('./db');
const mailer = require('./mailer');
const V = require('./validate');
const { HttpError } = V;

const PROD = process.env.NODE_ENV === 'production';
const PORT = parseInt(process.env.PORT || '3000', 10);
const TZ = mailer.TZ;

// Sites allowed to call the API from a browser, e.g. the GitHub Pages frontend
// "https://rajaschaudhari-ig.github.io". Comma-separated. The API's own origin always works.
const FRONTEND_ORIGINS = new Set(String(process.env.FRONTEND_ORIGIN || '')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean));

// Login sessions are random bearer tokens, not cookies, because a frontend on github.io calling an
// API on onrender.com would need third-party cookies, which Safari and iOS block. The token
// lives in the browser's localStorage; only its SHA-256 is stored, in the `session` table.
const SESSION_DAYS = 30;
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdnjs.cloudflare.com'],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      upgradeInsecureRequests: PROD ? [] : null
    }
  },
  crossOriginEmbedderPolicy: false
}));

/* ---------- helpers ---------- */
const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const deny = (msg = 'You are not allowed to do that') => new HttpError(403, msg);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function publicUser(u) {
  return {
    id: u.id, email: u.email, name: u.name, role: u.role,
    departments: u.departments || [], active: u.active,
    mustChangePassword: u.must_change_password,
    createdAt: u.created_at, lastLoginAt: u.last_login_at
  };
}
function rowToItem(r) {
  return {
    id: r.id, dept: r.dept, v: r.v || {}, notes: r.notes || [],
    doneAt: r.done_at, createdAt: r.created_at, updatedAt: r.updated_at
  };
}
function noteEntry(user, status, text) {
  return { at: new Date().toISOString(), by: user.id, byName: user.name, status: status || null, text: text || '' };
}
// New tasks: "Assigned by" is whoever adds it, and an empty ETA becomes today + the default days.
function autoFill(v, cfg, user) {
  if (cfg.fields.some((f) => f.key === 'f_assigned')) v.f_assigned = user.name;
  else delete v.f_assigned;
  if (!v.due && cfg.defaultEtaDays > 0 && cfg.fields.some((f) => f.key === 'due')) {
    v.due = Core.addDays(Core.todayISO(TZ), cfg.defaultEtaDays);
  }
}
// Central team DRI tags: [{name, central}], one per person, kept in settings and set in Users & roles.
async function centralTags(client = db.pool) {
  const r = await client.query(`SELECT value FROM settings WHERE key = 'central_tags'`);
  return Array.isArray(r.rows[0] && r.rows[0].value) ? r.rows[0].value : [];
}
// An item without a Central team DRI takes the one tagged for its DRI.
function fillCentral(v, tags) {
  if (String(v.central || '').trim() || !v.dri) return false;
  const c = Core.centralFor(v.dri, tags);
  if (!c) return false;
  v.central = c;
  return true;
}
function addNote(notes, entry) {
  return [entry].concat(Array.isArray(notes) ? notes : []).slice(0, 50);
}
function cleanIds(ids) {
  if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'Select at least one item');
  if (ids.length > 5000) throw new HttpError(400, 'Too many items at once');
  const out = ids.map(String).filter((id) => UUID_RE.test(id));
  if (!out.length) throw new HttpError(400, 'No valid item ids');
  return out;
}
function tempPassword() {
  return crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 10) + '7a';
}
async function killSessions(userId, exceptSid) {
  await db.pool.query(
    `DELETE FROM session WHERE (sess->>'uid') = $1 AND ($2::text IS NULL OR sid <> $2)`,
    [String(userId), exceptSid || null]
  );
}
function dupKey(dept, v) {
  return `${dept}|${String(v.topic || '').trim().toLowerCase()}|${Core.personKey(v.dri || '')}`;
}

/* ---------- static frontend ---------- */
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.use('/shared', express.static(path.join(__dirname, '..', 'shared'), { maxAge: PROD ? '1h' : 0 }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: PROD ? '1h' : 0, index: 'index.html' }));

/* ---------- API ---------- */
const api = express.Router();
// Bulk uploads and setup can be large; every other request is small.
const BIG_BODY = new Set(['/items/bulk', '/people/bulk', '/config']);
const jsonBig = express.json({ limit: '5mb' });
const jsonSmall = express.json({ limit: '100kb' });
app.use('/api', (req, res, next) => (BIG_BODY.has(req.path) ? jsonBig : jsonSmall)(req, res, next), api);

// CORS for the GitHub Pages frontend. No cookies are involved, so credentials stay off.
api.use((req, res, next) => {
  const origin = (req.get('origin') || '').replace(/\/+$/, '');
  if (origin && FRONTEND_ORIGINS.has(origin)) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
    res.set('Access-Control-Max-Age', '86400');
  }
  res.vary('Origin');
  if (req.method === 'OPTIONS') return res.sendStatus(origin && FRONTEND_ORIGINS.has(origin) ? 204 : 403);
  next();
});

api.get('/healthz', (req, res) => res.json({ ok: true }));

// Cron endpoints, no session. Two ways in:
// 1. CRON_SECRET as a bearer token, or
// 2. a GitHub Actions OIDC token signed by GitHub for the repo in CRON_GITHUB_REPO
//    (so the scheduled workflows need no shared secret).
const GH_ISS = 'https://token.actions.githubusercontent.com';
const CRON_AUD = 'action-tracker-cron';
const CRON_REPO = (process.env.CRON_GITHUB_REPO || '').trim().toLowerCase();
let ghKeys = { at: 0, keys: new Map() };
async function ghKey(kid) {
  if (!ghKeys.keys.has(kid) && Date.now() - ghKeys.at > 60 * 1000) {
    const r = await fetch(GH_ISS + '/.well-known/jwks', { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new HttpError(503, 'Could not load GitHub signing keys');
    const { keys } = await r.json();
    ghKeys = { at: Date.now(), keys: new Map(keys.filter((k) => k.kty === 'RSA' && k.kid)
      .map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })])) };
  }
  return ghKeys.keys.get(kid);
}
async function isGithubCron(tok) {
  const parts = tok.split('.');
  if (!CRON_REPO || parts.length !== 3) return false;
  let head, claims;
  try {
    head = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch (e) { return false; }
  if (head.alg !== 'RS256' || typeof head.kid !== 'string') return false;
  const key = await ghKey(head.kid);
  if (!key || !crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'))) return false;
  const now = Date.now() / 1000;
  return claims.iss === GH_ISS && claims.aud === CRON_AUD
    && String(claims.repository || '').toLowerCase() === CRON_REPO
    && (!CRON_REPO_ID || String(claims.repository_id) === CRON_REPO_ID)
    && CRON_WORKFLOW_RE.test(String(claims.workflow_ref || ''))
    && CRON_EVENTS.has(claims.event_name)
    && typeof claims.exp === 'number' && claims.exp > now && (claims.nbf || 0) <= now + 60;
}
// Only the two email workflows, run on a schedule or by hand from a main branch, may call the cron
// endpoints. A pull request or a workflow added on another branch gets a token too, but not access.
const CRON_REPO_ID = (process.env.CRON_GITHUB_REPO_ID || '').trim();
const CRON_EVENTS = new Set(['schedule', 'workflow_dispatch']);
const CRON_WORKFLOW_RE = /^[^@]+\/\.github\/workflows\/(task-emails|daily-reminders)\.yml@refs\/heads\/(development|production)$/;
// The scheduled jobs only print counts, and GitHub Actions logs are public, so no names or emails.
function cronSummary(x) {
  if (!x || typeof x !== 'object') return x;
  const out = {};
  for (const [k, v] of Object.entries(x)) {
    if (k === 'detail' || k === 'email' || k === 'emails') continue;
    if (k === 'error') { out.error = true; continue; }
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? cronSummary(v) : (Array.isArray(v) ? v.length : v);
  }
  return out;
}
async function checkCron(req) {
  const secret = process.env.CRON_SECRET || '';
  const got = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  if (secret && crypto.timingSafeEqual(h(secret), h(got))) return;
  if (await isGithubCron(got)) return;
  throw new HttpError(401, 'Bad cron credentials');
}
api.post('/cron/daily', a(async (req, res) => {
  await checkCron(req);
  // Never forced from here: a resend of today's digest needs an Admin in the app.
  res.json(cronSummary(await mailer.runDaily()));
}));
// Hourly: per-task emails (the schedule in Setup), replies to them, and the daily digest at its hour.
api.post('/cron/hourly', a(async (req, res) => {
  await checkCron(req);
  res.json(cronSummary(await mailer.runHourly()));
}));

// The Apps Script mail relay (docs/mail-relay.gs) collects queued emails here and reports back.
// It proves itself with MAIL_RELAY_SECRET.
const relayLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Too many requests' })
});
function checkRelay(req) {
  const secret = process.env.MAIL_RELAY_SECRET || '';
  const got = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  if (secret.length < 24 || !crypto.timingSafeEqual(h(secret), h(got))) throw new HttpError(401, 'Bad relay credentials');
}
api.post('/relay/claim', relayLimiter, a(async (req, res) => {
  checkRelay(req);
  res.json({ mails: await mailer.claimOutbox(40) });
}));
api.post('/relay/done', relayLimiter, a(async (req, res) => {
  checkRelay(req);
  const sent = Array.isArray(req.body.sent) ? req.body.sent : [];
  const failed = Array.isArray(req.body.failed) ? req.body.failed : [];
  res.json(await mailer.finishOutbox(sent, failed));
}));

// CSRF: every non-GET request must carry X-Requested-With: fetch.
api.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.get('x-requested-with') !== 'fetch') {
    return next(deny('Missing request header'));
  }
  next();
});

// Read the bearer token and reload the user on every request so role changes apply immediately.
// Sessions slide: a token used within 30 days stays valid (the expiry moves at most once a day).
api.use(a(async (req, res, next) => {
  req.user = null;
  req.sessionID = null;
  const m = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(req.get('authorization') || '');
  if (!m) return next();
  const sid = hashToken(m[1]);
  const r = await db.pool.query(
    `SELECT u.*, s.expire < now() + interval '${SESSION_DAYS - 1} days' AS stale
     FROM session s JOIN users u ON u.id = (s.sess->>'uid')::int
     WHERE s.sid = $1 AND s.expire > now()`, [sid]);
  const u = r.rows[0];
  if (!u || !u.active) {
    if (r.rows.length) await db.pool.query('DELETE FROM session WHERE sid = $1', [sid]);
    return next();
  }
  if (u.stale) {
    await db.pool.query(`UPDATE session SET expire = now() + interval '${SESSION_DAYS} days' WHERE sid = $1`, [sid]);
  }
  req.user = u;
  req.sessionID = sid;
  next();
}));

const PASSWORD_FREE = new Set(['/auth/me', '/auth/password', '/auth/logout']);
function auth(req, res, next) {
  if (!req.user) return next(new HttpError(401, 'Please log in'));
  if (req.user.must_change_password && !PASSWORD_FREE.has(req.path)) {
    return next(deny('Change your password first'));
  }
  next();
}
const need = (check, msg) => (req, res, next) => (check(req.user) ? next() : next(deny(msg)));

/* ---------- auth ---------- */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' })
});
// A second limit per account, so many addresses can't take turns guessing one password.
const accountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: false,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => 'acct:' + String((req.body && req.body.email) || '').trim().toLowerCase().slice(0, 200),
  handler: (req, res) => res.status(429).json({ error: 'Too many login attempts for this account. Try again in an hour.' })
});
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

api.post('/auth/login', loginLimiter, accountLimiter, a(async (req, res) => {
  const email = V.str(req.body.email, 200).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  // bcrypt only reads 72 bytes; refusing long input early keeps hashing cheap.
  if (password.length > 200) throw new HttpError(401, 'Wrong email or password');
  const r = await db.pool.query('SELECT * FROM users WHERE email = $1', [email]);
  const u = r.rows[0];
  const ok = await bcrypt.compare(password, u ? u.password_hash : DUMMY_HASH);
  if (!u || !ok || !u.active) throw new HttpError(401, 'Wrong email or password');
  const token = crypto.randomBytes(32).toString('base64url');
  await db.pool.query(
    `INSERT INTO session (sid, sess, expire) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [hashToken(token), JSON.stringify({ uid: String(u.id) })]
  );
  await db.pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  res.json({ user: publicUser(u), token });
}));

api.post('/auth/logout', a(async (req, res) => {
  if (req.sessionID) await db.pool.query('DELETE FROM session WHERE sid = $1', [req.sessionID]);
  res.json({ ok: true });
}));

api.get('/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

api.post('/auth/password', auth, a(async (req, res) => {
  const ok = await bcrypt.compare(String(req.body.current || ''), req.user.password_hash);
  if (!ok) throw new HttpError(400, 'Current password is wrong');
  const next = V.cleanPassword(req.body.next);
  if (next === req.body.current) throw new HttpError(400, 'Choose a new password');
  const hash = await bcrypt.hash(next, 12);
  await db.pool.query('UPDATE users SET password_hash = $2, must_change_password = FALSE WHERE id = $1',
    [req.user.id, hash]);
  await killSessions(req.user.id, req.sessionID);
  res.json({ ok: true });
}));

/* ---------- data ---------- */
api.get('/data', auth, a(async (req, res) => {
  const u = req.user;
  const cfg = await db.getConfig();
  const depts = Core.visibleDepts(u);
  const r = depts === null
    ? await db.pool.query('SELECT * FROM items ORDER BY created_at DESC')
    : await db.pool.query('SELECT * FROM items WHERE dept = ANY($1) ORDER BY created_at DESC', [depts]);
  const people = Core.canManageReminders(u)
    ? (await db.pool.query('SELECT key, name, email, phone FROM people ORDER BY name')).rows
    : [];
  // Everyone who can be a DRI: login users and the email-only people. Names only; emails stay
  // with those who manage them.
  const named = (await db.pool.query(
    `SELECT name FROM users WHERE active UNION SELECT name FROM people WHERE email <> '' ORDER BY name`
  )).rows.map((x) => x.name);
  const seenName = new Set();
  const userNames = named.filter((n) => { const k = Core.personKey(n); if (!k || seenName.has(k)) return false; seenName.add(k); return true; });
  res.json({
    user: publicUser(u),
    config: cfg,
    items: r.rows.map(rowToItem),
    people,
    userNames,
    centralTags: await centralTags(),
    mailEnabled: mailer.mailEnabled(),
    today: Core.todayISO(TZ),
    lastReminderRun: Core.canManageReminders(u) ? await mailer.lastRun() : null
  });
}));

/* ---------- items ---------- */
async function loadItem(id) {
  if (!UUID_RE.test(id)) throw new HttpError(404, 'Item not found');
  const r = await db.pool.query('SELECT * FROM items WHERE id = $1', [id]);
  if (!r.rows.length) throw new HttpError(404, 'Item not found');
  return r.rows[0];
}

api.post('/items', auth, a(async (req, res) => {
  const cfg = await db.getConfig();
  const { dept, v } = V.cleanItem(req.body, cfg, { strict: true });
  if (!Core.canEditDept(req.user, dept)) throw deny();
  autoFill(v, cfg, req.user);
  fillCentral(v, await centralTags());
  const note = V.cleanNote(req.body.note);
  const notes = note ? [noteEntry(req.user, v.status, note)] : [];
  const r = await db.pool.query(
    `INSERT INTO items (dept, v, notes, done_at, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $5) RETURNING *`,
    [dept, v, JSON.stringify(notes), v.status === cfg.doneStatus ? new Date() : null, req.user.id]
  );
  res.json({ item: rowToItem(r.rows[0]) });
}));

api.put('/items/:id', auth, a(async (req, res) => {
  const cfg = await db.getConfig();
  const old = await loadItem(req.params.id);
  const { dept, v } = V.cleanItem(req.body, cfg, { strict: true });
  if (!Core.canEditDept(req.user, old.dept) || !Core.canEditDept(req.user, dept)) throw deny();
  fillCentral(v, await centralTags());
  // "Assigned by" stays whoever added the task.
  if (old.v.f_assigned) v.f_assigned = old.v.f_assigned; else delete v.f_assigned;
  const note = V.cleanNote(req.body.note);
  let notes = old.notes;
  const statusChanged = (old.v.status || '') !== v.status;
  if (statusChanged || note) notes = addNote(notes, noteEntry(req.user, statusChanged ? v.status : null, note));
  const wasDone = old.v.status === cfg.doneStatus;
  const isDone = v.status === cfg.doneStatus;
  const doneAt = isDone ? (wasDone ? old.done_at : new Date()) : null;
  const r = await db.pool.query(
    `UPDATE items SET dept = $2, v = $3, notes = $4, done_at = $5, updated_at = now(), updated_by = $6
     WHERE id = $1 RETURNING *`,
    [old.id, dept, v, JSON.stringify(notes), doneAt, req.user.id]
  );
  res.json({ item: rowToItem(r.rows[0]) });
}));

api.patch('/items/:id/status', auth, a(async (req, res) => {
  const cfg = await db.getConfig();
  const old = await loadItem(req.params.id);
  const u = req.user;
  if (!Core.canSeeDept(u, old.dept)) throw new HttpError(404, 'Item not found');
  if (!Core.canUpdateStatusAtAll(u)) throw deny('View users cannot change status');
  const status = V.str(req.body.status, 60);
  const opts = cfg.fields.find((f) => f.key === 'status').options;
  if (!opts.includes(status)) throw new HttpError(400, `"${status}" is not a status`);
  if (!Core.canSetStatus(u, old.dept, status, cfg)) {
    if (u.role === 'edit') throw new HttpError(400, `Only an editor can move an item back to "${opts[0]}"`);
    throw deny();
  }
  const note = V.cleanNote(req.body.note);
  if (u.role === 'edit' && status === cfg.doneStatus && !note) {
    throw new HttpError(400, `Add a note when marking an item ${cfg.doneStatus}`);
  }
  const v = { ...old.v, status };
  const notes = addNote(old.notes, noteEntry(u, status, note));
  const wasDone = old.v.status === cfg.doneStatus;
  const doneAt = status === cfg.doneStatus ? (wasDone ? old.done_at : new Date()) : null;
  const r = await db.pool.query(
    `UPDATE items SET v = $2, notes = $3, done_at = $4, updated_at = now(), updated_by = $5
     WHERE id = $1 RETURNING *`,
    [old.id, v, JSON.stringify(notes), doneAt, u.id]
  );
  res.json({ item: rowToItem(r.rows[0]) });
}));

// The Notes field alone: Edit users may change it on items in their departments; Admins anywhere.
api.patch('/items/:id/notes', auth, a(async (req, res) => {
  const cfg = await db.getConfig();
  const old = await loadItem(req.params.id);
  if (!Core.canSeeDept(req.user, old.dept)) throw new HttpError(404, 'Item not found');
  if (!Core.canEditNotes(req.user, old.dept)) throw deny('Only Edit and Admin users can change notes');
  const field = cfg.fields.find((f) => f.key === 'f_notes');
  if (!field) throw new HttpError(400, 'There is no Notes field');
  const text = V.str(req.body.text, 5000);
  const v = Object.assign({}, old.v);
  if (text) v.f_notes = text; else delete v.f_notes;
  const r = await db.pool.query(
    'UPDATE items SET v = $2, updated_at = now(), updated_by = $3 WHERE id = $1 RETURNING *',
    [old.id, v, req.user.id]
  );
  res.json({ item: rowToItem(r.rows[0]) });
}));

api.delete('/items/:id', auth, a(async (req, res) => {
  const old = await loadItem(req.params.id);
  if (!Core.canEditDept(req.user, old.dept)) throw deny();
  await db.pool.query('DELETE FROM items WHERE id = $1', [old.id]);
  res.json({ ok: true });
}));

api.post('/items/bulk', auth, need(Core.canEditAny), a(async (req, res) => {
  const list = req.body.items;
  if (!Array.isArray(list)) throw new HttpError(400, 'items must be a list');
  if (list.length > 3000) throw new HttpError(400, 'At most 3000 items per upload');
  const cfg = await db.getConfig();
  const existing = await db.pool.query(`SELECT dept, v->>'topic' AS topic, v->>'dri' AS dri FROM items`);
  const tags = await centralTags();
  const seen = new Set(existing.rows.map((r) => dupKey(r.dept, r)));
  const rows = [];
  const rejected = [];
  let duplicates = 0;
  list.forEach((raw, i) => {
    try {
      const it = V.cleanItem(raw, cfg);
      if (!it.v.f_assigned && cfg.fields.some((f) => f.key === 'f_assigned')) it.v.f_assigned = req.user.name;
      fillCentral(it.v, tags);
      if (!Core.canEditDept(req.user, it.dept)) throw deny(`Not allowed for department "${it.dept}"`);
      const k = dupKey(it.dept, it.v);
      if (seen.has(k)) { duplicates++; return; }
      seen.add(k);
      // An imported "Status Comments (DRI)" cell becomes the item's first status note.
      const note = V.cleanNote(raw.note);
      const notes = note ? [noteEntry(req.user, it.v.status, note)] : [];
      rows.push({ dept: it.dept, v: it.v, notes, done: it.v.status === cfg.doneStatus });
    } catch (e) {
      rejected.push({ row: i + 1, error: e.message });
    }
  });
  if (rows.length) {
    await db.tx(async (c) => {
      const ins = await c.query(
        `INSERT INTO items (dept, v, notes, done_at, created_by, updated_by)
         SELECT x.dept, x.v, x.notes, CASE WHEN x.done THEN now() END, $2, $2
         FROM jsonb_to_recordset($1::jsonb) AS x(dept text, v jsonb, notes jsonb, done boolean)
         RETURNING id`,
        [JSON.stringify(rows), req.user.id]
      );
      // Moving existing items over from the sheet should not email every DRI a "new task" mail.
      if (req.body.notify !== true) {
        await c.query(
          `INSERT INTO item_mails (item_id, kind, ref, status) SELECT unnest($1::uuid[]), 'created', '', 'skipped'`,
          [ins.rows.map((r) => r.id)]
        );
      }
    });
  }
  res.json({ inserted: rows.length, duplicates, rejected });
}));

function editableFilter(user) {
  return Core.isAdmin(user) ? { sql: '', args: [] } : { sql: ' AND dept = ANY($2)', args: [user.departments] };
}

api.post('/items/bulk-delete', auth, need(Core.canEditAny), a(async (req, res) => {
  const ids = cleanIds(req.body.ids);
  const f = editableFilter(req.user);
  const r = await db.pool.query(`DELETE FROM items WHERE id = ANY($1::uuid[])${f.sql}`, [ids, ...f.args]);
  res.json({ deleted: r.rowCount });
}));

api.post('/items/bulk-update', auth, need(Core.canEditAny), a(async (req, res) => {
  const ids = cleanIds(req.body.ids);
  const cfg = await db.getConfig();
  const u = req.user;
  const status = req.body.status != null ? V.str(req.body.status, 60) : null;
  const dept = req.body.dept != null ? V.str(req.body.dept, 60) : null;
  if (status !== null && !cfg.fields.find((f) => f.key === 'status').options.includes(status)) {
    throw new HttpError(400, `"${status}" is not a status`);
  }
  if (dept !== null && (!cfg.departments.includes(dept) || !Core.canEditDept(u, dept))) {
    throw deny(`Not allowed for department "${dept}"`);
  }
  if (status === null && dept === null) throw new HttpError(400, 'Nothing to change');
  const updated = await db.tx(async (c) => {
    const f = editableFilter(u);
    const r = await c.query(`SELECT * FROM items WHERE id = ANY($1::uuid[])${f.sql} FOR UPDATE`, [ids, ...f.args]);
    for (const old of r.rows) {
      const v = { ...old.v };
      let notes = old.notes;
      let doneAt = old.done_at;
      if (status !== null && v.status !== status) {
        v.status = status;
        notes = addNote(notes, noteEntry(u, status, ''));
        doneAt = status === cfg.doneStatus ? new Date() : null;
      }
      await c.query(
        `UPDATE items SET v = $2, notes = $3, done_at = $4, dept = $5, updated_at = now(), updated_by = $6
         WHERE id = $1`,
        [old.id, v, JSON.stringify(notes), doneAt, dept || old.dept, u.id]
      );
    }
    return r.rows.length;
  });
  res.json({ updated });
}));

api.post('/items/delete-done', auth, need(Core.isAdminPlus), a(async (req, res) => {
  const cfg = await db.getConfig();
  const r = await db.pool.query(`DELETE FROM items WHERE v->>'status' = $1`, [cfg.doneStatus]);
  res.json({ deleted: r.rowCount });
}));

api.post('/items/delete-all', auth, need(Core.isAdminPlus), a(async (req, res) => {
  if (req.body.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm');
  const r = await db.pool.query('DELETE FROM items');
  res.json({ deleted: r.rowCount });
}));

/* ---------- config ---------- */
api.put('/config', auth, need(Core.canConfigure), a(async (req, res) => {
  const next = V.cleanConfig(req.body.config);
  const renames = req.body.renames && typeof req.body.renames === 'object' ? req.body.renames : {};
  const statusRenames = req.body.statusRenames && typeof req.body.statusRenames === 'object'
    ? req.body.statusRenames : {};
  const saved = await db.tx(async (c) => {
    const old = await db.getConfig(c);
    const renamedFrom = new Set();
    for (const [from, to] of Object.entries(renames)) {
      if (!old.departments.includes(from) || !next.departments.includes(to) || from === to) continue;
      renamedFrom.add(from);
      await c.query('UPDATE items SET dept = $2 WHERE dept = $1', [from, to]);
      await c.query('UPDATE users SET departments = array_replace(departments, $1, $2)', [from, to]);
    }
    const removed = old.departments.filter((d) => !next.departments.includes(d) && !renamedFrom.has(d));
    if (removed.length) {
      const n = await c.query('SELECT dept, COUNT(*)::int AS n FROM items WHERE dept = ANY($1) GROUP BY dept', [removed]);
      if (n.rows.length) {
        throw new HttpError(400, `"${n.rows[0].dept}" still has ${n.rows[0].n} task(s). Move or delete them first.`);
      }
      // An Edit or View user with no departments left would see every department, so stop here.
      const left = await c.query(
        `SELECT name FROM users WHERE active AND role IN ('edit', 'view')
         AND cardinality(departments) > 0 AND departments <@ $1::text[] LIMIT 1`, [removed]);
      if (left.rows.length) {
        throw new HttpError(400, `${left.rows[0].name} only has departments you are removing. Give them another department first.`);
      }
      for (const d of removed) await c.query('UPDATE users SET departments = array_remove(departments, $1)', [d]);
    }
    // de-duplicate user department lists after renames
    await c.query(`UPDATE users SET departments = ARRAY(SELECT DISTINCT unnest(departments))`);

    const opts = next.fields.find((f) => f.key === 'status').options;
    for (const [from, to] of Object.entries(statusRenames)) {
      if (from === to || !opts.includes(to)) continue;
      await c.query(`UPDATE items SET v = jsonb_set(v, '{status}', to_jsonb($2::text)) WHERE v->>'status' = $1`, [from, to]);
    }
    // Items whose status was removed go back to the first status.
    await c.query(
      `UPDATE items SET v = jsonb_set(v, '{status}', to_jsonb($1::text))
       WHERE NOT (coalesce(v->>'status', '') = ANY($2))`,
      [opts[0], opts]
    );
    await c.query(
      `UPDATE items SET done_at = CASE WHEN v->>'status' = $1 THEN coalesce(done_at, now()) ELSE NULL END`,
      [next.doneStatus]
    );
    await db.saveConfig(c, next);
    return next;
  });
  res.json({ config: saved });
}));

/* ---------- DRI contacts ---------- */
// Optional: MAIL_ALLOWED_DOMAINS=company.com,partner.org keeps task emails inside those domains.
const MAIL_DOMAINS = String(process.env.MAIL_ALLOWED_DOMAINS || '').split(',')
  .map((s) => s.trim().toLowerCase()).filter(Boolean);
function checkMailDomain(email) {
  if (!email || !MAIL_DOMAINS.length) return;
  if (!MAIL_DOMAINS.includes(email.split('@').pop())) {
    throw new HttpError(400, `Emails must end in ${MAIL_DOMAINS.map((d) => '@' + d).join(' or ')}`);
  }
}
api.put('/people', auth, need(Core.canManageReminders), a(async (req, res) => {
  const p = V.cleanPerson(req.body);
  checkMailDomain(p.email);
  // Only an Admin may change an email or phone already on file, so nobody can quietly
  // redirect someone else's task emails. Edit plus can fill in blanks.
  if (!Core.isAdmin(req.user)) {
    const old = (await db.pool.query('SELECT email, phone FROM people WHERE key = $1', [p.key])).rows[0];
    if (old && ((old.email && old.email !== p.email) || (old.phone && old.phone !== p.phone))) {
      throw deny('Only an Admin can change an email or phone already saved');
    }
  }
  await db.pool.query(
    `INSERT INTO people (key, name, email, phone) VALUES ($1, $2, $3, $4)
     ON CONFLICT (key) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, phone = EXCLUDED.phone`,
    [p.key, p.name, p.email, p.phone]
  );
  res.json({ person: p });
}));

api.post('/people/bulk', auth, need(Core.canManageReminders), a(async (req, res) => {
  const list = Array.isArray(req.body.people) ? req.body.people.slice(0, 3000) : [];
  const clean = [];
  const errors = [];
  for (const raw of list) {
    try { const p = V.cleanPerson(raw); checkMailDomain(p.email); clean.push(p); } catch (e) { errors.push(e.message); }
  }
  if (clean.length) {
    await db.pool.query(
      `INSERT INTO people (key, name, email, phone)
       SELECT DISTINCT ON (x.key) x.key, x.name, x.email, x.phone
       FROM jsonb_to_recordset($1::jsonb) AS x(key text, name text, email text, phone text)
       ON CONFLICT (key) DO UPDATE SET
         email = CASE WHEN people.email = '' THEN EXCLUDED.email ELSE people.email END,
         phone = CASE WHEN people.phone = '' THEN EXCLUDED.phone ELSE people.phone END`,
      [JSON.stringify(clean)]
    );
  }
  res.json({ saved: clean.length, errors });
}));

// Tag a person (login user or email-only) with their Central team DRI; an empty central removes
// the tag. Items for that DRI with no Central team DRI yet get it straight away.
api.put('/central-tags', auth, need(Core.canManageUsers), a(async (req, res) => {
  const name = V.str(req.body.name, 200);
  const central = V.str(req.body.central, 200);
  if (!Core.personKey(name)) throw new HttpError(400, 'Name is required');
  if (central && Core.personKey(central) === Core.personKey(name)) throw new HttpError(400, 'Someone cannot be their own Central team DRI');
  let filled = 0;
  const tags = await db.tx(async (c) => {
    const list = (await centralTags(c)).filter((t) => Core.personKey(t.name) !== Core.personKey(name));
    if (central) list.push({ name, central });
    list.sort((x, y) => x.name.localeCompare(y.name));
    await c.query(
      `INSERT INTO settings (key, value) VALUES ('central_tags', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(list)]
    );
    if (central) {
      const rows = (await c.query(`SELECT id, v FROM items WHERE coalesce(v->>'central', '') = '' AND coalesce(v->>'dri', '') <> ''`)).rows;
      for (const r of rows) {
        if (!fillCentral(r.v, list)) continue;
        await c.query('UPDATE items SET v = $2, updated_at = now(), updated_by = $3 WHERE id = $1', [r.id, r.v, req.user.id]);
        filled++;
      }
    }
    return list;
  });
  res.json({ tags, filled });
}));

api.delete('/people/:key', auth, need(Core.isAdmin, 'Only an Admin can delete a contact'), a(async (req, res) => {
  await db.pool.query('DELETE FROM people WHERE key = $1', [V.str(req.params.key, 200)]);
  res.json({ ok: true });
}));

/* ---------- users ---------- */
async function cleanRoleDepts(role, departments) {
  if (!Core.ROLES.includes(role)) throw new HttpError(400, 'Invalid role');
  const cfg = await db.getConfig();
  const asked = Array.isArray(departments) ? [...new Set(departments.map(String))] : [];
  let depts = asked.filter((d) => cfg.departments.includes(d));
  if (role === 'admin_plus' || role === 'admin') depts = [];
  // Unknown departments must not shrink to "none", which means every department.
  else if (asked.length && !depts.length) throw new HttpError(400, 'Pick departments from the list');
  return depts;
}

api.get('/users', auth, need(Core.canManageUsers), a(async (req, res) => {
  const r = await db.pool.query('SELECT * FROM users ORDER BY active DESC, name');
  res.json({ users: r.rows.map(publicUser) });
}));

api.post('/users', auth, need(Core.canManageUsers), a(async (req, res) => {
  const name = V.str(req.body.name, 200);
  if (!name) throw new HttpError(400, 'Name is required');
  const email = V.cleanEmail(req.body.email);
  const role = V.str(req.body.role, 20);
  const depts = await cleanRoleDepts(role, req.body.departments);
  const pw = req.body.password ? V.cleanPassword(req.body.password) : tempPassword();
  const hash = await bcrypt.hash(pw, 12);
  try {
    const r = await db.pool.query(
      `INSERT INTO users (email, name, password_hash, role, departments, must_change_password)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING id`,
      [email, name, hash, role, depts]
    );
    res.json({ id: r.rows[0].id, tempPassword: pw });
  } catch (e) {
    if (e.code === '23505') throw new HttpError(400, 'A user with that email already exists');
    throw e;
  }
}));

api.put('/users/:id', auth, need(Core.canManageUsers), a(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const r = await db.pool.query('SELECT * FROM users WHERE id = $1', [id]);
  const target = r.rows[0];
  if (!target) throw new HttpError(404, 'User not found');
  const name = req.body.name != null ? V.str(req.body.name, 200) : target.name;
  if (!name) throw new HttpError(400, 'Name is required');
  const role = req.body.role != null ? V.str(req.body.role, 20) : target.role;
  const depts = await cleanRoleDepts(role, req.body.departments != null ? req.body.departments : target.departments);
  const active = req.body.active != null ? !!req.body.active : target.active;
  if (target.role === 'admin_plus' && target.active && (role !== 'admin_plus' || !active)) {
    const n = await db.pool.query(
      `SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin_plus' AND active AND id <> $1`, [id]);
    if (!n.rows[0].n) throw new HttpError(400, 'Keep at least one active Admin plus');
  }
  await db.pool.query('UPDATE users SET name = $2, role = $3, departments = $4, active = $5 WHERE id = $1',
    [id, name, role, depts, active]);
  if (!active) await killSessions(id);
  const out = await db.pool.query('SELECT * FROM users WHERE id = $1', [id]);
  res.json({ user: publicUser(out.rows[0]) });
}));

api.post('/users/:id/reset-password', auth, need(Core.canManageUsers), a(async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const pw = tempPassword();
  const hash = await bcrypt.hash(pw, 12);
  const r = await db.pool.query(
    'UPDATE users SET password_hash = $2, must_change_password = TRUE WHERE id = $1', [id, hash]);
  if (!r.rowCount) throw new HttpError(404, 'User not found');
  await killSessions(id);
  res.json({ tempPassword: pw });
}));

/* ---------- reminders ---------- */
api.post('/reminders/send', auth, need(Core.canSendReminders), a(async (req, res) => {
  const names = Array.isArray(req.body.names) ? req.body.names.map((n) => V.str(n, 200)).filter(Boolean) : null;
  res.json(await mailer.sendReminders({ names }));
}));

api.use((req, res) => res.status(404).json({ error: 'Not found' }));

/* ---------- SPA fallback + errors ---------- */
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError || (err.status && err.status < 500)) {
    return res.status(err.status).json({ error: err.message });
  }
  if (err.type === 'entity.too.large') return res.status(400).json({ error: 'Request is too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

if (require.main === module) {
  db.init()
    .then(() => {
      mailer.cleanEmailNotes().then((n) => { if (n) console.log(`Trimmed signatures from email notes on ${n} items`); })
        .catch((e) => console.error('Email note clean-up failed:', e.message));
      app.listen(PORT, () => console.log(`Action Item Tracker running on http://localhost:${PORT}`));
    })
    .catch((e) => {
      console.error('Startup failed:', e.message);
      process.exit(1);
    });
}

module.exports = app;

'use strict';
const nodemailer = require('nodemailer');
const Core = require('../shared/core');
const db = require('./db');

const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

let transporter = null;
function mailEnabled() {
  return !!(process.env.SMTP_USER && process.env.SMTP_PASS);
}
function getTransporter() {
  if (!mailEnabled()) return null;
  if (!transporter) {
    const port = parseInt(process.env.SMTP_PORT || '465', 10);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
  }
  return transporter;
}

// An object, so nodemailer encodes the name and nothing in it can add another header or address.
function fromHeader(cfg) {
  if (process.env.MAIL_FROM) return process.env.MAIL_FROM;
  const name = String(cfg.sender || 'PMO').replace(/[\r\n"<>]/g, '').slice(0, 80) || 'PMO';
  return { name, address: process.env.SMTP_USER };
}

async function loadContext() {
  const cfg = await db.getConfig();
  const items = (await db.pool.query('SELECT id, dept, v FROM items')).rows;
  const people = (await db.pool.query('SELECT key, name, email, phone FROM people')).rows;
  const users = (await db.pool.query('SELECT name, email FROM users WHERE active')).rows;
  // DRI contacts win over user accounts with the same name.
  const contacts = people.filter((p) => p.email);
  const have = new Set(contacts.map((p) => p.key));
  for (const u of users) {
    const k = Core.personKey(u.name);
    if (k && !have.has(k)) { have.add(k); contacts.push({ key: k, name: u.name, email: u.email }); }
  }
  // Sheet names are often first names only ("Rajas"), so match those too.
  const emails = { get: (name) => (Core.matchPerson(name, contacts) || {}).email };
  return { cfg, items, emails };
}

/**
 * Builds and sends today's reminders.
 * names: optional list of DRI names to limit to.
 * Returns {sent, skipped, detail: [{name, email, status, error?}]}
 */
async function sendReminders({ names } = {}) {
  const t = getTransporter();
  if (!t) {
    const e = new Error('Email is not set up. Add SMTP_USER and SMTP_PASS.');
    e.status = 400;
    throw e;
  }
  const today = Core.todayISO(TZ);
  const { cfg, items, emails } = await loadContext();
  let list = Core.buildReminders(items, cfg, today).filter((r) => Core.reminderHasContent(r, cfg));
  if (Array.isArray(names) && names.length) {
    const want = new Set(names.map(Core.personKey));
    list = list.filter((r) => want.has(r.key));
  }
  const appUrl = process.env.APP_URL || '';
  const from = fromHeader(cfg);
  const detail = [];
  let sent = 0;
  let skipped = 0;
  for (const r of list) {
    const to = emails.get(r.name);
    if (!to) {
      skipped++;
      detail.push({ name: r.name, status: 'no_email' });
      continue;
    }
    const msg = Core.reminderText(r, cfg, today, appUrl);
    try {
      await t.sendMail({ from, to, subject: msg.subject, text: msg.body });
      sent++;
      detail.push({ name: r.name, email: to, status: 'sent' });
    } catch (err) {
      skipped++;
      console.error(`Reminder to ${to} failed:`, err.message);
      detail.push({ name: r.name, email: to, status: 'failed', error: String(err.message).slice(0, 200) });
    }
  }
  return { today, sent, skipped, detail };
}

/** The once-a-day digest. Skips if today already ran. */
async function runDaily({ force = false } = {}) {
  const today = Core.todayISO(TZ);
  if (force) await db.pool.query('DELETE FROM reminder_runs WHERE run_date = $1', [today]);
  const claim = await db.pool.query(
    'INSERT INTO reminder_runs (run_date) VALUES ($1) ON CONFLICT (run_date) DO NOTHING RETURNING run_date',
    [today]
  );
  const pruned = await db.pool.query('DELETE FROM session WHERE expire < now()');
  if (!claim.rows.length) {
    return { skipped: true, reason: 'Already sent today', today, prunedSessions: pruned.rowCount };
  }
  let res;
  try {
    res = await sendReminders();
  } catch (e) {
    await db.pool.query('DELETE FROM reminder_runs WHERE run_date = $1', [today]); // allow a retry
    throw e;
  }
  await db.pool.query(
    'UPDATE reminder_runs SET sent = $2, skipped = $3, detail = $4 WHERE run_date = $1',
    [today, res.sent, res.skipped, JSON.stringify(res.detail)]
  );
  return { ...res, prunedSessions: pruned.rowCount };
}

/* ---------- per-task emails ----------
 * Each open task gets emails to its DRI(s) on the schedule set in Setup (cfg.taskMails):
 *   after N    N hours after it was added
 *   before N   N days before its ETA (0 = on the day)
 *   overdue N  N days after its ETA, while still open
 * The hourly cron calls runHourly. Finished and on-hold tasks get no ETA emails, and ETA emails
 * go out from cfg.mailHour (IST) so nobody gets one at night. */
const MAX_PER_RUN = 150; // per hourly run
const DAILY_CAP = 350; // task emails in any 24 hours, leaving room for the digest under Gmail's 500
const HOUR = 3600 * 1000;
const CATCH_UP = 45 * HOUR; // an "after N hours" email missed for longer than this is dropped

function istHour() {
  return +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date()) % 24;
}
function mailHour(cfg) { return cfg.mailHour == null ? 9 : cfg.mailHour; }

// Replies are matched to their task by this tag in the subject.
function itemTag(id) { return `[#${String(id).slice(0, 8)}]`; }

function taskMailText(rule, it, cfg, today, appUrl, name) {
  const v = it.v;
  const label = (key, fallback) => ((cfg.fields.find((f) => f.key === key) || {}).label || fallback);
  const days = Core.isISODate(v.due) ? Core.diffDays(v.due, today) : null;
  let subject;
  let lead;
  if (rule.type === 'after') {
    subject = `New action item for you: ${v.topic}`;
    lead = `A new action item from the ${it.dept} meeting has you as DRI.`;
  } else if (days < 0) {
    subject = `Overdue by ${-days} day${days === -1 ? '' : 's'}: ${v.topic}`;
    lead = `This action item was due on ${Core.fmtLong(v.due)} and is still open.`;
  } else {
    const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
    subject = `Due ${when}: ${v.topic}`;
    lead = `This action item is due ${when} (${Core.fmtLong(v.due)}).`;
  }
  const lines = [
    `Hi ${String(name || '').trim().split(/\s+/)[0] || 'there'},`, '', lead, '',
    `${label('topic', 'Topic')}: ${v.topic}`,
    `Department: ${it.dept}`,
    v.f_city ? `${label('f_city', 'City')}: ${v.f_city}` : null,
    v.f_business ? `${label('f_business', 'Business')}: ${v.f_business}` : null,
    `${label('due', 'ETA')}: ${Core.isISODate(v.due) ? Core.fmtLong(v.due) : 'not set'}`,
    `Status: ${v.status || ''}`,
    v.central ? `${label('central', 'Central team DRI')}: ${v.central}` : null,
    v.f_assigned ? `${label('f_assigned', 'Assigned by')}: ${v.f_assigned}` : null,
    '',
    rule.type === 'after'
      ? 'Please pick it up and update its status in the tracker.'
      : 'Please update the status, or share a revised ETA if it is at risk.',
    'You can also just reply to this email: your reply is added to the task as a status note.',
    `To change the status too, start your reply with a line like "Status: ${Core.statusOptions(cfg)[1] || 'Picked'}".`,
    '', 'Thanks,', cfg.sender || 'PMO'
  ].filter((l) => l !== null);
  if (appUrl) lines.push('', `Open the tracker: ${appUrl}`);
  return { subject: `${subject} ${itemTag(it.id)}`, body: lines.join('\n') };
}

function ruleKind(rule) { return `${rule.type}:${rule.n}`; }

// Which task emails are due now for one item: [{rule, kind, ref}].
// For ETA rules only the closest one fires, so a task added two days before its ETA gets one
// "due in 2 days" email rather than several at once.
function dueTaskMails(it, cfg, today, now, hour, done) {
  const out = [];
  const has = (kind, ref) => done.has(`${it.id}|${kind}|${ref}`);
  const rules = Array.isArray(cfg.taskMails) ? cfg.taskMails : [];
  const age = now - new Date(it.created_at).getTime();
  // A 'created' row marks tasks (bulk uploads) that should get no "new task" emails.
  if (!has('created', '')) {
    for (const r of rules.filter((x) => x.type === 'after')) {
      if (age >= r.n * HOUR && age < r.n * HOUR + CATCH_UP && !has(ruleKind(r), '')) {
        out.push({ rule: r, kind: ruleKind(r), ref: '' });
      }
    }
  }
  if (hour < mailHour(cfg) || Core.isQuiet(it.v.status, cfg) || !Core.isISODate(it.v.due)) return out;
  const d = Core.diffDays(it.v.due, today);
  if (d >= 0) {
    // The smallest "before" rule that still covers today's distance to the ETA.
    const r = rules.filter((x) => x.type === 'before' && x.n >= d).sort((a, b) => a.n - b.n)[0];
    if (r && !has(ruleKind(r), it.v.due)) out.push({ rule: r, kind: ruleKind(r), ref: it.v.due });
  } else {
    // The largest "overdue" rule already reached, within 3 days of its day, so adding a rule
    // doesn't email every old overdue task at once.
    const r = rules.filter((x) => x.type === 'overdue' && -d >= x.n).sort((a, b) => b.n - a.n)[0];
    if (r && -d - r.n <= 3 && !has(ruleKind(r), it.v.due)) out.push({ rule: r, kind: ruleKind(r), ref: it.v.due });
  }
  return out;
}

async function runTaskMails() {
  const t = getTransporter();
  if (!t) return { skipped: true, reason: 'Email is not set up' };
  const today = Core.todayISO(TZ);
  const now = Date.now();
  const hour = istHour();
  const { cfg, emails } = await loadContext();
  const items = (await db.pool.query(
    `SELECT id, dept, v, created_at FROM items WHERE coalesce(v->>'status', '') <> $1`, [cfg.doneStatus]
  )).rows;
  const done = new Set((await db.pool.query(
    `SELECT item_id, kind, ref FROM item_mails m JOIN items i ON i.id = m.item_id WHERE coalesce(i.v->>'status', '') <> $1`,
    [cfg.doneStatus]
  )).rows.map((r) => `${r.item_id}|${r.kind}|${r.ref}`));
  const appUrl = process.env.APP_URL || '';
  const from = fromHeader(cfg);
  const detail = [];
  let sent = 0;
  // Gmail allows about 500 a day; keep task emails under DAILY_CAP so the digest still goes out.
  const recent = (await db.pool.query(
    `SELECT count(*)::int AS n FROM item_mails WHERE status = 'sent' AND sent_at > now() - interval '24 hours'`
  )).rows[0].n;
  const budget = Math.max(0, Math.min(MAX_PER_RUN, DAILY_CAP - recent));
  for (const it of items) {
    for (const job of dueTaskMails(it, cfg, today, now, hour, done)) {
      if (sent >= budget) return { today, sent, detail, more: true };
      let status = 'no_email';
      let failed = false;
      for (const name of Core.splitDRIs(it.v.dri)) {
        const to = emails.get(name);
        if (!to) { detail.push({ item: it.id, kind: job.kind, name, status: 'no_email' }); continue; }
        const msg = taskMailText(job.rule, it, cfg, today, appUrl, name);
        try {
          await t.sendMail({ from, to, replyTo: process.env.SMTP_USER, subject: msg.subject, text: msg.body });
          sent++;
          status = 'sent';
          detail.push({ item: it.id, kind: job.kind, name, email: to, status: 'sent' });
        } catch (err) {
          failed = true;
          console.error(`Task email to ${to} failed:`, err.message);
          detail.push({ item: it.id, kind: job.kind, name, email: to, status: 'failed', error: String(err.message).slice(0, 200) });
        }
      }
      // A failure is retried next hour unless someone on the item already got it.
      if (failed && status !== 'sent') continue;
      await db.pool.query(
        `INSERT INTO item_mails (item_id, kind, ref, status) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [it.id, job.kind, job.ref, status]
      );
    }
  }
  return { today, sent, detail };
}

/* ---------- replies ----------
 * Reads unread replies in the sending Gmail inbox (IMAP, same App Password). A reply whose subject
 * carries a task tag like [#1a2b3c4d], sent from a known contact or user, becomes a status note on
 * that task. A first line "Status: <status>" also changes the status. Handled mail is marked read.
 * A reply counts only if the receiving server verified the sender (DMARC or a matching DKIM
 * signature) and the sender is the task's DRI, Central team DRI or whoever added it. */
const MAX_REPLIES = 40;
const MAX_REPLY_BYTES = 1024 * 1024;
// The server that stamps Authentication-Results on incoming mail (Gmail by default).
const AUTHSERV = (process.env.IMAP_AUTHSERV_ID || 'mx.google.com').toLowerCase();

function headerList(mail, name) {
  const h = mail.headers && mail.headers.get(name);
  return (Array.isArray(h) ? h : h ? [h] : []).map((x) => String(typeof x === 'object' && x.value ? x.value : x));
}
// Only the topmost Authentication-Results from our own server counts; senders can add others below it.
function senderVerified(mail, fromAddr) {
  const domain = fromAddr.split('@').pop();
  const ours = headerList(mail, 'authentication-results')
    .map((h) => h.replace(/\s+/g, ' ').trim().toLowerCase())
    .find((h) => h.startsWith(AUTHSERV + ';') || h.startsWith(AUTHSERV + ' '));
  if (!ours || !domain) return false;
  const esc = domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const end = '(?=[\\s;]|$)'; // the whole domain, so "company.com.evil.net" doesn't count
  if (new RegExp(`\\bdmarc=pass\\b[^;]*header\\.from=${esc}${end}`).test(ours)) return true;
  return new RegExp(`\\bdkim=pass\\b[^;]*header\\.(i|d)=@?${esc}${end}`).test(ours);
}
// Out-of-office and other automatic replies.
function isAutoReply(mail) {
  const auto = headerList(mail, 'auto-submitted').join(' ').toLowerCase();
  if (auto && !/^\s*no\b/.test(auto)) return true;
  if (/\b(auto_reply|bulk|junk|list)\b/i.test(headerList(mail, 'precedence').join(' '))) return true;
  return headerList(mail, 'x-autoreply').length > 0 || headerList(mail, 'x-autorespond').length > 0;
}

// The new text of a reply, without the quoted original below it.
function replyText(text) {
  const out = [];
  for (const line of String(text || '').replace(/\r/g, '').split('\n')) {
    const t = line.trim();
    if (/^>/.test(t)) break;
    if (/^On .{4,300}wrote:$/i.test(t)) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(t)) break;
    if (/^(From|Sent|To|Subject):\s/.test(t) && out.some((l) => l.trim())) break;
    if (/^--$/.test(t)) break; // signature
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

async function processReplies() {
  if (!mailEnabled()) return { skipped: true, reason: 'Email is not set up' };
  let ImapFlow;
  let simpleParser;
  try {
    ({ ImapFlow } = require('imapflow'));
    ({ simpleParser } = require('mailparser'));
  } catch (e) {
    return { skipped: true, reason: 'imapflow / mailparser not installed' };
  }
  const cfg = await db.getConfig();
  const opts = Core.statusOptions(cfg);
  const people = (await db.pool.query(`SELECT name, email FROM people WHERE email <> ''`)).rows;
  const users = (await db.pool.query('SELECT * FROM users WHERE active')).rows;
  const byEmail = new Map();
  for (const p of people) byEmail.set(p.email.toLowerCase(), { name: p.name, user: null });
  for (const u of users) byEmail.set(u.email.toLowerCase(), { name: u.name, user: u }); // users win: they have a role
  const own = String(process.env.SMTP_USER || '').toLowerCase();
  const { emails } = await loadContext();

  const client = new ImapFlow({
    host: process.env.IMAP_HOST || 'imap.gmail.com',
    port: parseInt(process.env.IMAP_PORT || '993', 10),
    secure: true,
    auth: { user: process.env.IMAP_USER || process.env.SMTP_USER, pass: process.env.IMAP_PASS || process.env.SMTP_PASS },
    logger: false
  });
  const result = { added: 0, ignored: 0, unverified: 0, notOwner: 0 };
  await client.connect();
  const lock = await client.getMailboxLock('INBOX');
  try {
    const since = new Date(Date.now() - 14 * 24 * HOUR);
    const uids = (await client.search({ seen: false, since, subject: '[#' }, { uid: true })) || [];
    for (const uid of uids.slice(0, MAX_REPLIES)) {
      // Mark it read first, so a message that fails below isn't retried every hour.
      await client.messageFlagsAdd(String(uid), ['\Seen'], { uid: true });
      const head = await client.fetchOne(String(uid), { size: true }, { uid: true });
      if (!head || head.size > MAX_REPLY_BYTES) { result.ignored++; continue; }
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      const mail = await simpleParser(msg.source);
      const tag = /\[#([0-9a-f]{8})\]/i.exec(mail.subject || '');
      const fromAddr = String(((mail.from && mail.from.value && mail.from.value[0]) || {}).address || '').toLowerCase();
      const who = byEmail.get(fromAddr);
      if (!tag || !who || fromAddr === own || isAutoReply(mail)) { result.ignored++; continue; }
      // The From address is easy to fake; trust it only if the receiving server verified it.
      if (!senderVerified(mail, fromAddr)) { result.unverified++; continue; }
      const found = await db.pool.query(`SELECT * FROM items WHERE id::text LIKE $1`, [tag[1].toLowerCase() + '%']);
      if (found.rows.length !== 1) { result.ignored++; continue; }
      const it = found.rows[0];
      // Only the people the task emails go to (DRI, Central team DRI) or whoever added it may reply.
      const owners = new Set(Core.splitDRIs(it.v.dri).concat(Core.splitDRIs(it.v.central))
        .map((n) => String(emails.get(n) || '').toLowerCase()).filter(Boolean));
      if (!owners.has(fromAddr) && !(who.user && who.user.id === it.created_by)) { result.notOwner++; continue; }
      let text = replyText(mail.text || '');
      let status = null;
      const m = /^\s*status\s*[:-]\s*(.+)$/i.exec(text.split('\n')[0] || '');
      if (m) {
        const want = opts.find((o) => o.toLowerCase() === m[1].trim().toLowerCase());
        if (want) {
          text = text.split('\n').slice(1).join('\n').trim();
          // Same rule as in the app: a user may only set statuses their role allows.
          const allowed = !who.user || Core.canSetStatus(who.user, it.dept, want, cfg);
          if (allowed && want !== opts[0] && want !== it.v.status) status = want;
        }
      }
      if (!text && !status) { result.ignored++; continue; }
      const note = {
        at: new Date().toISOString(), by: who.user ? who.user.id : null, byName: who.name, status,
        text: text.slice(0, 5000), via: 'email'
      };
      const v = status ? { ...it.v, status } : it.v;
      const doneAt = status ? (status === cfg.doneStatus ? (it.done_at || new Date()) : null) : it.done_at;
      await db.pool.query(
        `UPDATE items SET v = $2, notes = $3, done_at = $4, updated_at = now() WHERE id = $1`,
        [it.id, v, JSON.stringify([note].concat(it.notes || []).slice(0, 50)), doneAt]
      );
      result.added++;
    }
  } finally {
    lock.release();
    await client.logout().catch(() => {});
  }
  return result;
}

// Everything the hourly cron does. Each part runs even if another fails. Two runs never overlap:
// a second one (a manual run during the scheduled one) stops at once.
const HOURLY_LOCK = 734512001;
async function runHourly() {
  // A transaction-level lock, because Neon's pooled connections don't keep session locks.
  // The lock ends with the transaction, even if the run crashes.
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const got = await c.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [HOURLY_LOCK]);
    if (!got.rows[0].ok) return { skipped: true, reason: 'Another run is in progress' };
    return await hourlyParts();
  } finally {
    await c.query('COMMIT').catch(() => {});
    c.release();
  }
}
async function hourlyParts() {
  const out = {};
  const part = async (name, fn) => {
    try {
      out[name] = await fn();
    } catch (e) {
      console.error(`Hourly ${name} failed:`, e.message);
      out[name] = { error: String(e.message).slice(0, 200) };
    }
  };
  const cfg = await db.getConfig();
  await part('replies', processReplies);
  await part('taskMails', runTaskMails);
  const today = Core.todayISO(TZ);
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  const digest = cfg.digest || { on: true, days: [1, 2, 3, 4, 5, 6] };
  if (!mailEnabled()) out.digest = { skipped: true, reason: 'Email is not set up' };
  else if (!digest.on || !digest.days.includes(weekday)) out.digest = { skipped: true, reason: 'No digest today' };
  else if (istHour() < mailHour(cfg)) out.digest = { skipped: true, reason: 'Before the digest hour' };
  else await part('digest', () => runDaily());
  return out;
}

async function lastRun() {
  const r = await db.pool.query(
    `SELECT to_char(run_date, 'YYYY-MM-DD') AS date, started_at, sent, skipped
     FROM reminder_runs ORDER BY run_date DESC LIMIT 1`
  );
  return r.rows[0] || null;
}

module.exports = { mailEnabled, sendReminders, runDaily, runTaskMails, runHourly, processReplies, replyText, dueTaskMails, lastRun, TZ };

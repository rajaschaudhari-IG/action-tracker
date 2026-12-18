'use strict';
// All email. Called by the hourly job (runHourly), the manual digest workflow (runDaily) and the
// Reminders tab (sendReminders).
//   Task emails (runTaskMails): the rules in Fields & setup → Reminders decide which emails are due;
//     they are grouped per DRI, rule and review date, so a meeting's tasks go out in one email.
//     item_mails records each one so nothing is sent twice.
//   Digest (runDaily): one email per DRI on digest days, once the digest hour has passed.
//   Sending: with MAIL_RELAY_SECRET set, emails go into mail_outbox and the Apps Script relay
//     (docs/mail-relay.gs) sends them from the Gmail account; otherwise nodemailer sends over SMTP.
//   Replies (processReplies): reads tagged, unread replies over IMAP and adds them to their tasks,
//     only from verified senders who own the task. It marks them read; it never deletes email.
const nodemailer = require('nodemailer');
const Core = require('../shared/core');
const db = require('./db');
const Html = require('./mailhtml');

// The plain-text part loses its emoji: Gmail's Apps Script turns them into "??????".
// (The HTML part, which is what people see, uses coloured dots instead.)
function plain(text) {
  return String(text || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}]️?\s?/gu, '');
}

const TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

let transporter = null;
// Render's free plan blocks outgoing SMTP. With MAIL_RELAY_SECRET set, emails are queued in the
// mail_outbox table instead, and an Apps Script in the sending Google account (docs/mail-relay.gs)
// collects them every hour and sends them with Gmail. It calls the tracker, so it needs no
// public web address of its own.
const OUTBOX = !!process.env.MAIL_RELAY_SECRET;
function mailEnabled() {
  return !!(process.env.SMTP_USER && (OUTBOX || process.env.SMTP_PASS));
}
function getTransporter() {
  if (!mailEnabled()) return null;
  if (!transporter) {
    if (OUTBOX) {
      transporter = outboxTransport();
    } else {
      const port = parseInt(process.env.SMTP_PORT || '465', 10);
      transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'smtp.gmail.com',
        port,
        secure: port === 465,
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        // Fail fast if the host blocks mail ports, instead of hanging for minutes per email.
        connectionTimeout: 20000,
        greetingTimeout: 15000,
        socketTimeout: 30000
      });
    }
  }
  return transporter;
}

function outboxTransport() {
  return {
    async sendMail(m) {
      await db.pool.query(
        `INSERT INTO mail_outbox (to_addr, subject, body, html, from_name, reply_to) VALUES ($1, $2, $3, $4, $5, $6)`,
        [String(m.to), String(m.subject || ''), String(m.text || ''), m.html ? String(m.html) : null,
          m.from && typeof m.from === 'object' ? m.from.name : null, m.replyTo || null]
      );
    }
  };
}

// The Apps Script takes a batch to send. A batch it took but never reported back on is offered
// again after 20 minutes; an email that failed 5 times is left alone.
async function claimOutbox(limit = 40) {
  await db.pool.query(`DELETE FROM mail_outbox WHERE created_at < now() - interval '30 days'`);
  const r = await db.pool.query(
    `UPDATE mail_outbox SET claimed_at = now(), attempts = attempts + 1
     WHERE id IN (SELECT id FROM mail_outbox
       WHERE sent_at IS NULL AND attempts < 5 AND (claimed_at IS NULL OR claimed_at < now() - interval '20 minutes')
       ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id, to_addr, subject, body, html, from_name, reply_to`, [limit]);
  return r.rows.sort((a, b) => a.id - b.id).map((x) => ({
    id: String(x.id), to: x.to_addr, subject: x.subject, text: x.body, html: x.html || undefined,
    name: x.from_name, replyTo: x.reply_to
  }));
}
async function finishOutbox(sent, failed) {
  const ids = (a) => a.map((x) => parseInt(x, 10)).filter((n) => n > 0).slice(0, 500);
  const ok = ids(sent);
  if (ok.length) await db.pool.query(`UPDATE mail_outbox SET sent_at = now(), error = NULL WHERE id = ANY($1)`, [ok]);
  for (const f of failed.slice(0, 500)) {
    const id = parseInt(f && f.id, 10);
    if (id > 0) {
      await db.pool.query(`UPDATE mail_outbox SET claimed_at = NULL, error = $2 WHERE id = $1 AND sent_at IS NULL`,
        [id, String((f && f.error) || 'failed').slice(0, 300)]);
    }
  }
  return { sent: ok.length, failed: failed.length };
}
async function outboxStatus() {
  const r = await db.pool.query(
    `SELECT count(*) FILTER (WHERE sent_at IS NULL AND attempts < 5)::int AS waiting,
            count(*) FILTER (WHERE sent_at > now() - interval '24 hours')::int AS sent24h,
            count(*) FILTER (WHERE sent_at IS NULL AND attempts >= 5)::int AS gaveUp
     FROM mail_outbox`);
  return r.rows[0];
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
 * Builds and sends today's reminders: one email per Not picked action item, to each of its DRIs.
 * Central team DRIs get no emails. Items someone has picked up,
 * blocked, deprioritised or finished get no email.
 * names: optional list of DRI names to limit to.
 * Returns {sent, skipped, detail: [{name, email, items, status, error?}]}; sent counts emails.
 */
const DIGEST_CAP = 140; // daily reminder emails, so they and the task emails stay under Gmail's 500 a day
async function sendReminders({ names } = {}) {
  const t = getTransporter();
  if (!t) {
    const e = new Error('Email is not set up. Add SMTP_USER and SMTP_PASS.');
    e.status = 400;
    throw e;
  }
  const today = Core.todayISO(TZ);
  const { cfg, items, emails } = await loadContext();
  const fresh = (it) => Core.isNotPicked(it.v.status, cfg);
  let list = Core.buildReminders(items.filter(fresh), cfg, today).filter((r) => Core.reminderHasContent(r, cfg));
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
    const mine = [].concat(r.overdue, r.today, r.soon, cfg.includeLater ? [].concat(r.later, r.nodate, r.ongoing) : [])
      .map((it) => ({ it, role: 'dri' }));
    if (!mine.length) continue;
    const to = emails.get(r.name);
    if (!to) {
      skipped += mine.length;
      detail.push({ name: r.name, items: mine.length, status: 'no_email' });
      continue;
    }
    let ok = 0;
    let err = '';
    for (const { it, role } of mine) {
      if (sent >= DIGEST_CAP) { skipped++; err = err || 'Daily limit reached'; continue; }
      const msg = taskMailText({ type: 'daily', role }, it, cfg, today, appUrl, r.name);
      try {
        await t.sendMail({ from, to, replyTo: process.env.SMTP_USER, subject: msg.subject, text: plain(msg.body), html: msg.html });
        sent++;
        ok++;
      } catch (e) {
        skipped++;
        err = String(e.message).slice(0, 200);
        console.error(`Reminder to ${to} failed:`, e.message);
      }
    }
    detail.push(Object.assign({ name: r.name, email: to, items: mine.length, sent: ok, status: ok ? 'sent' : 'failed' }, err ? { error: err } : {}));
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
// Collated emails (several tasks) carry this instead; replies name each task by its tag.
const REVIEW_TAG = '[#review]';

function taskMailText(rule, it, cfg, today, appUrl, name) {
  const v = it.v;
  const label = (key, fallback) => ((cfg.fields.find((f) => f.key === key) || {}).label || fallback);
  const days = Core.isISODate(v.due) ? Core.diffDays(v.due, today) : null;
  let subject;
  let lead;
  if (rule.type === 'after') {
    subject = `New action item for you: ${v.topic}`;
    lead = `A new action item from the ${it.dept} meeting has you as DRI.`;
  } else if (days == null) {
    subject = `Not picked yet: ${v.topic}`;
    lead = 'This action item has no ETA yet and has not been picked up.';
  } else if (days < 0) {
    subject = `Overdue by ${-days} day${days === -1 ? '' : 's'}: ${v.topic}`;
    lead = `This action item was due on ${Core.fmtLong(v.due)} and is still open.`;
  } else {
    const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
    subject = `Due ${when}: ${v.topic}`;
    lead = `This action item is due ${when} (${Core.fmtLong(v.due)}).`;
  }
  const rows = [
    [label('topic', 'Topic'), v.topic],
    ['Department', it.dept],
    v.f_city ? [label('f_city', 'City'), v.f_city] : null,
    v.f_business ? [label('f_business', 'Business'), v.f_business] : null,
    [label('due', 'ETA'), Core.isISODate(v.due) ? Core.fmtLong(v.due) : 'not set'],
    ['Status', v.status || ''],
    v.central ? [label('central', 'Central team DRI'), v.central] : null,
    v.f_assigned ? [label('f_assigned', 'Assigned by'), v.f_assigned] : null
  ].filter(Boolean);
  const help = [
    rule.type === 'after'
      ? 'Please pick it up and update its status in the tracker.'
      : 'Please update the status, or share a revised ETA if it is at risk.',
    'You can also just reply to this email: your reply is added to the task as a status note.',
    'To change the status too, start your reply with a line like:'
  ];
  const example = `Status: ${Core.statusOptions(cfg)[1] || 'Picked'}`;
  const lines = [`Hi ${String(name || '').trim().split(/\s+/)[0] || 'there'},`, '', lead, '']
    .concat(rows.map(([k, val]) => `${k}: ${val}`), [''], help.slice(0, 2),
      [`To change the status too, start your reply with a line like "${example}".`], ['', 'Thanks,', cfg.sender || 'PMO']);
  if (appUrl) lines.push('', `Open the tracker: ${appUrl}`);
  const html = Html.taskHtml({ lead, it, rows: rows.filter((r) => r[0] !== label('topic', 'Topic')), help, example, name, cfg, today, appUrl });
  return { subject: `${subject} ${itemTag(it.id)}`, body: lines.join('\n'), html };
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
  )).rows.filter((it) => Core.isNotPicked(it.v.status, cfg)); // only items nobody has picked up
  const done = new Set((await db.pool.query(
    `SELECT item_id, kind, ref FROM item_mails m JOIN items i ON i.id = m.item_id WHERE coalesce(i.v->>'status', '') <> $1`,
    [cfg.doneStatus]
  )).rows.map((r) => `${r.item_id}|${r.kind}|${r.ref}`));
  const appUrl = process.env.APP_URL || '';
  const from = fromHeader(cfg);
  const detail = [];
  const rules = Array.isArray(cfg.taskMails) ? cfg.taskMails : [];
  const toOf = (name) => String(emails.get(name) || '').toLowerCase();
  // One email per task: the key holds the task, so tasks are never merged into one email.
  const gkey = (to, kind, it) => `${to}|${kind}|${it.id}`;

  const jobs = []; // one per task and rule: {it, job, sent, failed, held}
  const groups = new Map(); // gkey -> {to, name, rule, kind, review, list, jobs}
  for (const it of items) {
    for (const job of dueTaskMails(it, cfg, today, now, hour, done)) {
      const j = { it, job, sent: false, failed: false, held: false };
      jobs.push(j);
      for (const name of Core.splitDRIs(it.v.dri)) {
        const to = toOf(name);
        if (!to) { detail.push({ item: it.id, kind: job.kind, name, status: 'no_email' }); continue; }
        const k = gkey(to, job.kind, it);
        if (!groups.has(k)) groups.set(k, { to, name, rule: job.rule, kind: job.kind, review: it.v.created || '', list: [], jobs: [] });
        groups.get(k).list.push(it);
        groups.get(k).jobs.push(j);
      }
    }
  }

  // Gmail allows about 500 a day; keep task emails under DAILY_CAP so the digest still goes out.
  const recent = (await db.pool.query(
    `SELECT count(*)::int AS n FROM item_mails WHERE status = 'sent' AND sent_at > now() - interval '24 hours'`
  )).rows[0].n;
  const budget = Math.max(0, Math.min(MAX_PER_RUN, DAILY_CAP - recent));
  let sent = 0;
  let more = false;
  for (const g of groups.values()) {
    if (sent >= budget) { more = true; g.jobs.forEach((j) => { j.held = true; }); continue; }
    const msg = taskMailText(g.rule, g.list[0], cfg, today, appUrl, g.name);
    try {
      await t.sendMail({ from, to: g.to, replyTo: process.env.SMTP_USER, subject: msg.subject, text: plain(msg.body), html: msg.html });
      sent++;
      g.jobs.forEach((j) => { j.sent = true; });
      detail.push({ kind: g.kind, name: g.name, email: g.to, items: g.list.length, status: 'sent' });
    } catch (err) {
      g.jobs.forEach((j) => { j.failed = true; });
      console.error(`Task email to ${g.to} failed:`, err.message);
      detail.push({ kind: g.kind, name: g.name, email: g.to, status: 'failed', error: String(err.message).slice(0, 200) });
    }
  }
  // Record what was handled. A held or failed task is tried again next hour, unless someone on it
  // already got the email.
  for (const j of jobs) {
    if (!j.sent && (j.held || j.failed)) continue;
    await db.pool.query(
      `INSERT INTO item_mails (item_id, kind, ref, status) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [j.it.id, j.job.kind, j.job.ref, j.sent ? 'sent' : 'no_email']
    );
  }
  return more ? { today, sent, detail, more } : { today, sent, detail };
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

// The new text of a reply: what the person wrote, without the quoted original below it and
// without their signature (sign-off, title, company lines, links, "Sent from my iPhone").
const SIGN_OFF = /^((thanks?( you)?(,| and| &)? *(best |kind |warm )?regards|(best|kind|warm|with) regards|regards|best wishes|sincerely|cheers)(\s*[,.!-]|\s*$)|sent from my\b|get outlook for\b)/i;
const THANKS_LINE = /^(thanks?|thank you|thanks? (a lot|again)|many thanks|best|br|rgds)[\s,.!]*$/i;
function replyText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^>/.test(t)) break;
    // "On Thu, 17 Dec 2026 at 9:50 AM, Name <a@b.com> wrote:" — Gmail often wraps it onto 2-3 lines.
    if (/^On\s/.test(t) && /^On\s.{4,300}?\bwrote:\s*$/i.test(lines.slice(i, i + 3).map((l) => l.trim()).join(' '))) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(t)) break;
    if (/^_{8,}$/.test(t)) break; // Outlook's line above the quoted mail
    if (/^(From|Sent|To|Subject):\s/.test(t) && out.some((l) => l.trim())) break;
    if (/^--\s*$/.test(t)) break; // signature
    if (out.some((l) => l.trim()) && (SIGN_OFF.test(t) || THANKS_LINE.test(t))) break;
    out.push(lines[i]);
  }
  let s = out.join('\n');
  // Some mail apps send everything as one long line: cut there too.
  s = s.replace(/\s+On\s(Mon|Tue|Wed|Thu|Fri|Sat|Sun|\d{1,2}\s|[A-Z][a-z]{2,8}\s\d)[\s\S]{0,300}?\bwrote:[\s\S]*$/, '');
  s = s.replace(/(\S)\s+(?:(?:Thanks?(?: you)?(?:,| and| &)? *(?:Best |Kind |Warm )?Regards|(?:Best|Kind|Warm|With) Regards|Regards)\s*,|Sent from my\b)[\s\S]*$/i,
    (m, end) => end);
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// What a reply asks to change: [{prefix, text}]. A reply to a one-task email (its tag in the
// subject) is all about that task. A reply to a collated email names tasks line by line:
// "#1a2b3c4d Picked - started on it"; lines that follow without a tag join the task above.
function replyUpdates(subject, text) {
  const one = /\[#([0-9a-f]{8})\]/i.exec(subject);
  if (one) return text ? [{ prefix: one[1].toLowerCase(), text, strict: true }] : [];
  if (subject.indexOf(REVIEW_TAG) === -1) return [];
  const out = [];
  let cur = null;
  for (const line of text.split('\n')) {
    // The # is optional: "55aa66bb Finished" works too.
    const m = /^\s*(?:\d+[.)]\s*)?\[?#?([0-9a-f]{8})\]?(?=[\s:\-–—]|$)\s*[:\-–—]?\s*(.*)$/i.exec(line);
    if (m) {
      cur = out.find((u) => u.prefix === m[1].toLowerCase());
      if (!cur) { cur = { prefix: m[1].toLowerCase(), text: '' }; out.push(cur); }
      cur.text = (cur.text ? cur.text + '\n' : '') + m[2].trim();
    } else if (cur && line.trim()) {
      cur.text += '\n' + line.trim();
    }
  }
  return out.map((u) => ({ prefix: u.prefix, text: u.text.trim(), strict: false }));
}

// A status at the start of a reply. A one-task reply needs "Status: Picked" on its first line;
// a line in a collated reply may also say just "Picked - note" or "Picked: note" ("Finished the
// draft" is a note, not a status). Returns {status, rest} or null.
function leadingStatus(text, opts, strict) {
  const said = /^\s*status\s*[:\-–—]\s*/i.exec(text);
  if (strict && !said) return null;
  const t = said ? text.slice(said[0].length) : text;
  const end = /^(\s*$|[ \t]*[:\-–—,.;!]|[ \t]*\n)/;
  const hit = opts.slice().sort((a, b) => b.length - a.length)
    .find((o) => t.toLowerCase().startsWith(o.toLowerCase()) && end.test(t.slice(o.length)));
  if (!hit) return null;
  return { status: hit, rest: t.slice(hit.length).replace(/^[\s:\-–—,.;!]+/, '').trim() };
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
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
      const head = await client.fetchOne(String(uid), { size: true }, { uid: true });
      if (!head || head.size > MAX_REPLY_BYTES) { result.ignored++; continue; }
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      const mail = await simpleParser(msg.source);
      const fromAddr = String(((mail.from && mail.from.value && mail.from.value[0]) || {}).address || '').toLowerCase();
      const who = byEmail.get(fromAddr);
      if (!who || fromAddr === own || isAutoReply(mail)) { result.ignored++; continue; }
      const updates = replyUpdates(mail.subject || '', replyText(mail.text || ''));
      if (!updates.length) { result.ignored++; continue; }
      // The From address is easy to fake; trust it only if the receiving server verified it.
      if (!senderVerified(mail, fromAddr)) { result.unverified++; continue; }
      for (const u of updates) {
        const found = await db.pool.query(`SELECT * FROM items WHERE id::text LIKE $1`, [u.prefix + '%']);
        if (found.rows.length !== 1) { result.ignored++; continue; }
        const it = found.rows[0];
        // Only the people the task emails go to (DRI, Central team DRI) or whoever added it may reply.
        const owners = new Set(Core.splitDRIs(it.v.dri).concat(Core.splitDRIs(it.v.central))
          .map((n) => String(emails.get(n) || '').toLowerCase()).filter(Boolean));
        if (!owners.has(fromAddr) && !(who.user && who.user.id === it.created_by)) { result.notOwner++; continue; }
        let text = u.text;
        let status = null;
        const want = leadingStatus(text, opts, u.strict);
        if (want) {
          text = want.rest;
          // Same rule as in the app: a user may only set statuses their role allows.
          const allowed = !who.user || Core.canSetStatus(who.user, it.dept, want.status, cfg);
          if (allowed && want.status !== opts[0] && want.status !== it.v.status) status = want.status;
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
  if (OUTBOX) await part('outbox', outboxStatus); // counts only: waiting, sent in 24 h, given up
  return out;
}

async function lastRun() {
  const r = await db.pool.query(
    `SELECT to_char(run_date, 'YYYY-MM-DD') AS date, started_at, sent, skipped
     FROM reminder_runs ORDER BY run_date DESC LIMIT 1`
  );
  return r.rows[0] || null;
}

// Email-reply notes saved before replyText learned to drop signatures and wrapped "wrote:"
// lines: trim them the same way. Runs at start-up; a note that would become empty is left alone.
async function cleanEmailNotes() {
  const rows = (await db.pool.query(`SELECT id, notes FROM items WHERE notes @> '[{"via":"email"}]'::jsonb`)).rows;
  let fixed = 0;
  for (const r of rows) {
    let changed = false;
    const notes = (r.notes || []).map((n) => {
      if (!n || n.via !== 'email' || !n.text) return n;
      const t = replyText(n.text);
      if (!t || t === n.text) return n;
      changed = true;
      return Object.assign({}, n, { text: t });
    });
    if (!changed) continue;
    await db.pool.query('UPDATE items SET notes = $2 WHERE id = $1', [r.id, JSON.stringify(notes)]);
    fixed++;
  }
  return fixed;
}

module.exports = { cleanEmailNotes, mailEnabled, claimOutbox, finishOutbox, outboxStatus, sendReminders, runDaily, runTaskMails, runHourly, processReplies, replyText, dueTaskMails, lastRun, TZ };

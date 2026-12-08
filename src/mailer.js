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
  const from = process.env.MAIL_FROM || `"${(cfg.sender || 'PMO').replace(/"/g, '')}" <${process.env.SMTP_USER}>`;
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

/** The once-a-day job. Skips if today already ran. */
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
 * Every new task gets up to three emails to its DRI(s):
 *   created  about 3 hours after it was added
 *   due3     3 days before its ETA
 *   due1     1 day before its ETA (or on the day, if that run was missed)
 * The hourly cron calls runTaskMails. Done and ongoing tasks get no ETA emails, and ETA emails
 * go out from 9 AM IST so nobody gets one at night. */
const MAX_PER_RUN = 150; // stays well under Gmail's 500 a day, with the daily digest
const HOUR = 3600 * 1000;

function istHour() {
  return +new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(new Date()) % 24;
}

function taskMailText(kind, it, cfg, today, appUrl, name) {
  const v = it.v;
  const label = (key, fallback) => ((cfg.fields.find((f) => f.key === key) || {}).label || fallback);
  const days = Core.isISODate(v.due) ? Core.diffDays(v.due, today) : null;
  let subject;
  let lead;
  if (kind === 'created') {
    subject = `New action item for you: ${v.topic}`;
    lead = `A new action item from the ${it.dept} meeting has you as DRI.`;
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
    '',
    kind === 'created'
      ? 'Please pick it up and update its status in the tracker.'
      : 'Please update the status, or share a revised ETA if it is at risk.',
    '', 'Thanks,', cfg.sender || 'PMO'
  ].filter((l) => l !== null);
  if (appUrl) lines.push('', `Open the tracker: ${appUrl}`);
  return { subject, body: lines.join('\n') };
}

// Which task emails are due now for one item: [{kind, ref}].
function dueTaskMails(it, cfg, today, now, hour, done) {
  const out = [];
  const has = (kind, ref) => done.has(`${it.id}|${kind}|${ref}`);
  const age = now - new Date(it.created_at).getTime();
  // Only tasks from the last 2 days, so tasks that existed before this feature get no "new task" email.
  if (age >= 3 * HOUR && age < 48 * HOUR && !has('created', '')) out.push({ kind: 'created', ref: '' });
  if (hour < 9 || it.v.status === cfg.ongoingStatus || !Core.isISODate(it.v.due)) return out;
  const d = Core.diffDays(it.v.due, today);
  if (d >= 2 && d <= 3 && !has('due3', it.v.due)) out.push({ kind: 'due3', ref: it.v.due });
  if (d >= 0 && d <= 1 && !has('due1', it.v.due)) out.push({ kind: 'due1', ref: it.v.due });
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
  const from = process.env.MAIL_FROM || `"${(cfg.sender || 'PMO').replace(/"/g, '')}" <${process.env.SMTP_USER}>`;
  const detail = [];
  let sent = 0;
  for (const it of items) {
    for (const job of dueTaskMails(it, cfg, today, now, hour, done)) {
      if (sent >= MAX_PER_RUN) return { today, sent, detail, more: true };
      let status = 'no_email';
      let failed = false;
      for (const name of Core.splitDRIs(it.v.dri)) {
        const to = emails.get(name);
        if (!to) { detail.push({ item: it.id, kind: job.kind, name, status: 'no_email' }); continue; }
        const msg = taskMailText(job.kind, it, cfg, today, appUrl, name);
        try {
          await t.sendMail({ from, to, subject: msg.subject, text: msg.body });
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

async function lastRun() {
  const r = await db.pool.query(
    `SELECT to_char(run_date, 'YYYY-MM-DD') AS date, started_at, sent, skipped
     FROM reminder_runs ORDER BY run_date DESC LIMIT 1`
  );
  return r.rows[0] || null;
}

module.exports = { mailEnabled, sendReminders, runDaily, runTaskMails, lastRun, TZ };

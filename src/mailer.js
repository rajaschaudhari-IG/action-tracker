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

async function lastRun() {
  const r = await db.pool.query(
    `SELECT to_char(run_date, 'YYYY-MM-DD') AS date, started_at, sent, skipped
     FROM reminder_runs ORDER BY run_date DESC LIMIT 1`
  );
  return r.rows[0] || null;
}

module.exports = { mailEnabled, sendReminders, runDaily, lastRun, TZ };

'use strict';
// Postgres (Neon in production): connection pool, the schema (created or upgraded on every start,
// so there are no migration scripts), the settings/config store with its one-off upgrades, and the
// first Admin plus created from ADMIN_EMAIL / ADMIN_PASSWORD when there are no users.
// Tables: users, items (field values in JSONB), settings, people (DRI contacts), item_mails (task
// emails already handled), reminder_runs (one row per digest day), mail_outbox (emails waiting for
// the Apps Script relay), session (login tokens).
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const Core = require('../shared/core');
const { cleanConfig } = require('./validate');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Add it to .env (local) or Render → Environment.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 15000
});
pool.on('error', (err) => console.error('Postgres pool error:', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin_plus','admin','edit_plus','edit','view')),
  departments TEXT[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dept TEXT NOT NULL,
  v JSONB NOT NULL DEFAULT '{}',
  notes JSONB NOT NULL DEFAULT '[]',
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  updated_by INT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS items_dept_idx ON items (dept);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL
);
CREATE TABLE IF NOT EXISTS people (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT ''
);
-- One row per task email already handled: kind is the rule (after:3, before:1, overdue:2) or
-- 'created' for bulk uploads that skip the new-task email; ref is the ETA it was sent for
-- (so a moved ETA gets fresh emails); status is sent / no_email / skipped.
CREATE TABLE IF NOT EXISTS item_mails (
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, kind, ref)
);
CREATE TABLE IF NOT EXISTS reminder_runs (
  run_date DATE PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent INT NOT NULL DEFAULT 0,
  skipped INT NOT NULL DEFAULT 0,
  detail JSONB NOT NULL DEFAULT '[]'
);
-- Emails waiting for the Apps Script relay (Render's free plan blocks SMTP). Kept 30 days.
CREATE TABLE IF NOT EXISTS mail_outbox (
  id BIGSERIAL PRIMARY KEY,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  from_name TEXT,
  reply_to TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  attempts INT NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  error TEXT
);
-- The HTML version of the email (older rows have text only).
ALTER TABLE mail_outbox ADD COLUMN IF NOT EXISTS html TEXT;
-- The Edit plus role was removed: its users become Edit, keeping their departments.
UPDATE users SET role = 'edit' WHERE role = 'edit_plus';
CREATE TABLE IF NOT EXISTS session (
  sid VARCHAR NOT NULL PRIMARY KEY,
  sess JSON NOT NULL,
  expire TIMESTAMP(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON session (expire);
`;

async function init() {
  await pool.query(SCHEMA);
  await getConfig();
  await migrateConfig();
  await bootstrapAdmin();
}

// Version 2: new statuses, City as a dropdown, required fields, and the editable email schedule.
const OLD_STATUSES = {
  'Continuous task (Not Picked)': 'Not picked',
  WIP: 'Picked',
  'Continuous task (Picked)': 'Picked',
  Completed: 'Finished'
};
async function migrateConfig() {
  await tx(async (c) => {
    const cfg = await getConfig(c);
    if ((cfg.version || 0) >= 2) return;
    const status = cfg.fields.find((f) => f.key === 'status');
    if (status && status.options.every((o) => o in OLD_STATUSES)) {
      for (const [from, to] of Object.entries(OLD_STATUSES)) {
        await c.query(`UPDATE items SET v = jsonb_set(v, '{status}', to_jsonb($2::text)) WHERE v->>'status' = $1`, [from, to]);
      }
      status.options = Core.STATUSES.slice();
      cfg.doneStatus = 'Finished';
      cfg.quietStatuses = ['Deprioritised'];
      delete cfg.ongoingStatus;
    }
    for (const f of cfg.fields) {
      if (f.key === 'f_city' && f.type === 'text') { f.type = 'select'; f.options = Core.CITIES.slice(); }
      if (f.key === 'f_city' || f.key === 'f_business' || f.key === 'topic') f.required = true;
    }
    // Missing settings (email schedule, default ETA) take their defaults in cleanConfig.
    const next = cleanConfig({ ...cfg, version: 2 });
    await c.query(
      `UPDATE items SET done_at = CASE WHEN v->>'status' = $1 THEN coalesce(done_at, now()) ELSE NULL END`,
      [next.doneStatus]
    );
    await saveConfig(c, next);
    console.log('Config moved to version 2 (new statuses, City dropdown, email schedule)');
  });
}

async function getConfig(client = pool) {
  const r = await client.query(`SELECT value FROM settings WHERE key = 'config'`);
  if (r.rows.length) return r.rows[0].value;
  const cfg = Core.clone(Core.DEFAULT_CONFIG);
  await client.query(
    `INSERT INTO settings (key, value) VALUES ('config', $1) ON CONFLICT (key) DO NOTHING`,
    [cfg]
  );
  return cfg;
}

async function saveConfig(client, cfg) {
  await client.query(
    `INSERT INTO settings (key, value) VALUES ('config', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [cfg]
  );
}

async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function upsertAdmin(email, name, password, { mustChange }) {
  const hash = await bcrypt.hash(password, 12);
  await pool.query(
    `INSERT INTO users (email, name, password_hash, role, departments, active, must_change_password)
     VALUES ($1, $2, $3, 'admin_plus', '{}', TRUE, $4)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash,
       role = 'admin_plus', active = TRUE, must_change_password = EXCLUDED.must_change_password`,
    [email.toLowerCase(), name, hash, mustChange]
  );
}

async function bootstrapAdmin() {
  const r = await pool.query('SELECT COUNT(*)::int AS n FROM users');
  if (r.rows[0].n > 0) return;
  const email = (process.env.ADMIN_EMAIL || '').trim();
  const password = process.env.ADMIN_PASSWORD || '';
  if (!email || password.length < 12 || /^(tempPass123|password|changeme)/i.test(password)) {
    console.warn('No users exist yet. Set ADMIN_EMAIL and a long, unique ADMIN_PASSWORD (12+ chars) and restart, ' +
      'or run: node scripts/create-admin.js you@company.com "Your Name" "<a long temporary password>"');
    return;
  }
  await upsertAdmin(email, (process.env.ADMIN_NAME || 'Admin').trim(), password, { mustChange: true });
  console.log(`Created first Admin plus: ${email} (must change password at first login)`);
}

module.exports = { pool, init, getConfig, saveConfig, tx, upsertAdmin, cleanConfig };

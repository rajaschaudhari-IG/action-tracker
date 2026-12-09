'use strict';
// Server-side cleaning of everything a browser sends: config (fields, departments, statuses, email
// schedule), task values, notes, DRI contacts and passwords. Anything invalid becomes an HttpError
// with a 400 and a message the UI can show.
const Core = require('../shared/core');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const str = (v, max) => (v == null ? '' : String(v)).replace(/\u0000/g, '').trim().slice(0, max);
const bad = (msg) => new HttpError(400, msg);

function uniqueStrings(arr, maxLen, maxCount, what) {
  if (!Array.isArray(arr)) throw bad(`${what} must be a list`);
  const out = [];
  const seen = new Set();
  for (const raw of arr) {
    const s = str(raw, maxLen);
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  if (out.length > maxCount) throw bad(`At most ${maxCount} ${what}`);
  return out;
}

/* ---------- config ---------- */
function cleanConfig(input) {
  if (!input || typeof input !== 'object') throw bad('Config is missing');
  const departments = uniqueStrings(input.departments, 60, 50, 'departments');
  if (!departments.length) throw bad('Keep at least one department');

  if (!Array.isArray(input.fields)) throw bad('Fields must be a list');
  const fields = [];
  const keys = new Set();
  for (const f of input.fields) {
    if (!f || typeof f !== 'object') continue;
    const key = str(f.key, 50);
    const builtin = Core.BUILTIN_KEYS.includes(key);
    if (!builtin && !/^f_[a-z0-9_]{1,40}$/.test(key)) throw bad(`Invalid field key "${key}"`);
    if (keys.has(key)) throw bad(`Duplicate field "${key}"`);
    keys.add(key);
    const def = Core.DEFAULT_CONFIG.fields.find((d) => d.key === key);
    const type = builtin ? def.type : str(f.type, 20);
    if (!Core.FIELD_TYPES.includes(type)) throw bad(`Invalid field type "${type}"`);
    const field = { key, label: str(f.label, 60) || (def ? def.label : key), type };
    if (builtin) field.builtin = true;
    if (f.hidden && key !== 'topic') field.hidden = true;
    if ((f.required || key === 'topic') && key !== 'f_assigned') field.required = true;
    if (type === 'select') {
      field.options = uniqueStrings(f.options || [], 60, 100, 'options');
      if (key === 'status' && !field.options.length) throw bad('Status needs at least one option');
    }
    fields.push(field);
  }
  for (const d of Core.DEFAULT_CONFIG.fields) {
    // Built-in fields always exist; optional default fields stay deleted once removed.
    if (d.builtin && !keys.has(d.key)) fields.push(Core.clone(d));
  }
  if (fields.length > 40) throw bad('At most 40 fields');

  const statusOpts = fields.find((f) => f.key === 'status').options;
  let doneStatus = str(input.doneStatus, 60);
  if (!statusOpts.includes(doneStatus)) doneStatus = statusOpts[statusOpts.length - 1];
  // On-hold statuses: never overdue, no ETA emails. The older single ongoingStatus folds in.
  const quiet = (Array.isArray(input.quietStatuses) ? input.quietStatuses : [])
    .concat(input.ongoingStatus ? [input.ongoingStatus] : [])
    .map((s) => str(s, 60));
  const quietStatuses = statusOpts.filter((s) => s !== doneStatus && quiet.includes(s));

  const D = Core.DEFAULT_CONFIG;
  const soonDays = int(input.soonDays, 0, 30, 3);
  const digestIn = input.digest && typeof input.digest === 'object' ? input.digest : D.digest;
  const days = Array.isArray(digestIn.days) ? digestIn.days.map(Number) : D.digest.days;

  return {
    version: Math.max(int(input.version, 0, 99, 0), D.version),
    departments,
    fields,
    doneStatus,
    quietStatuses,
    soonDays,
    sender: str(input.sender, 80) || 'PMO',
    includeLater: input.includeLater !== false,
    defaultEtaDays: int(input.defaultEtaDays, 0, 365, D.defaultEtaDays),
    mailHour: int(input.mailHour, 0, 23, D.mailHour),
    digest: { on: digestIn.on !== false, days: [0, 1, 2, 3, 4, 5, 6].filter((d) => days.includes(d)) },
    taskMails: cleanMailRules(Array.isArray(input.taskMails) ? input.taskMails : D.taskMails)
  };
}

function int(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

const RULE_MAX = { after: 168, before: 60, overdue: 60 };
function cleanMailRules(list) {
  const out = [];
  const seen = new Set();
  for (const r of list) {
    if (!r || !Core.MAIL_TYPES.includes(r.type)) continue;
    const n = parseInt(r.n, 10);
    if (!Number.isFinite(n) || n < (r.type === 'before' ? 0 : 1) || n > RULE_MAX[r.type]) {
      throw bad(`Email rule "${r.n} ${Core.MAIL_TYPE_LABELS[r.type]}": use a number from ${r.type === 'before' ? 0 : 1} to ${RULE_MAX[r.type]}`);
    }
    const k = r.type + ':' + n;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ type: r.type, n });
  }
  if (out.length > 12) throw bad('At most 12 task email rules');
  return out;
}

/* ---------- items ---------- */
function cleanValue(field, raw) {
  switch (field.type) {
    case 'text': return str(raw, field.key === 'topic' ? 1000 : 500);
    case 'longtext': return str(raw, 5000);
    case 'person': return str(raw, 200);
    case 'date': {
      const s = str(raw, 10);
      if (!s) return '';
      if (!Core.isISODate(s)) throw bad(`${field.label}: use a date like 2026-11-18`);
      return s;
    }
    case 'select': {
      const s = str(raw, 60);
      if (!s) return '';
      if (!field.options.includes(s)) {
        // Status must be valid; other dropdowns drop values whose option was removed.
        if (field.key === 'status') throw bad(`${field.label}: "${s}" is not an option`);
        return '';
      }
      return s;
    }
    case 'tags': {
      const arr = Array.isArray(raw) ? raw : String(raw || '').split(',');
      return uniqueStrings(arr, 60, 30, `${field.label} tags`);
    }
    case 'number': {
      if (raw === '' || raw == null) return '';
      const n = Number(raw);
      if (!Number.isFinite(n)) throw bad(`${field.label} must be a number`);
      return n;
    }
    default: return '';
  }
}

// strict: enforce every required field (the add / edit form). Bulk uploads only need the topic,
// since rows moved over from the sheet often lack City or Business.
function cleanItem(body, cfg, { strict = false } = {}) {
  if (!body || typeof body !== 'object') throw bad('Item is missing');
  const dept = str(body.dept, 60);
  if (!cfg.departments.includes(dept)) throw bad(`Unknown department "${dept}"`);
  const input = body.v && typeof body.v === 'object' ? body.v : {};
  const v = {};
  for (const f of cfg.fields) {
    const val = cleanValue(f, input[f.key]);
    if (val === '' || (Array.isArray(val) && !val.length)) continue;
    v[f.key] = val;
  }
  if (!v.topic) throw bad(`${(cfg.fields.find((f) => f.key === 'topic') || {}).label || 'Topic'} is required`);
  if (strict) {
    const missing = cfg.fields.find((f) => f.required && !f.hidden && f.key !== 'f_assigned' && v[f.key] == null);
    if (missing) throw bad(`${missing.label} is required`);
  }
  const statusField = cfg.fields.find((f) => f.key === 'status');
  if (!v.status) v.status = statusField.options[0];
  return { dept, v };
}

function cleanNote(text) {
  const s = str(text, 5000);
  if (Core.countWords(s) > 500) throw bad('Status notes are limited to 500 words');
  return s;
}

// No characters that could add a second recipient or header to a mailto: link or an email.
const EMAIL_RE = /^[^\s@?&#%"<>,;:()[\]\\]+@[^\s@?&#%"<>,;:()[\]\\]+\.[a-z]{2,}$/;

function cleanPerson(p) {
  if (!p || typeof p !== 'object') throw bad('Contact is missing');
  const name = str(p.name, 200);
  const key = Core.personKey(name);
  if (!key) throw bad('Contact name is required');
  const email = str(p.email, 200).toLowerCase();
  if (email && !EMAIL_RE.test(email)) throw bad(`Invalid email for ${name}`);
  const phone = str(p.phone, 30).replace(/[^\d+]/g, '');
  return { key, name, email, phone };
}

function cleanEmail(e) {
  const s = str(e, 200).toLowerCase();
  if (!EMAIL_RE.test(s)) throw bad('Enter a valid email');
  return s;
}

function cleanPassword(p) {
  const s = typeof p === 'string' ? p : '';
  if (s.length < 8) throw bad('Password must be at least 8 characters');
  if (s.length > 200) throw bad('Password must be at most 200 characters');
  if (s.length > 200) throw bad('Password is too long');
  return s;
}

module.exports = { HttpError, str, cleanConfig, cleanItem, cleanNote, cleanPerson, cleanEmail, cleanPassword };

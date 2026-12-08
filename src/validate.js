'use strict';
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
  let ongoingStatus = str(input.ongoingStatus, 60);
  if (!statusOpts.includes(ongoingStatus) || ongoingStatus === doneStatus) ongoingStatus = '';

  let soonDays = parseInt(input.soonDays, 10);
  if (!Number.isFinite(soonDays) || soonDays < 0) soonDays = 3;
  soonDays = Math.min(soonDays, 30);

  return {
    departments,
    fields,
    doneStatus,
    ongoingStatus,
    soonDays,
    sender: str(input.sender, 80) || 'PMO',
    includeLater: input.includeLater !== false
  };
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

function cleanItem(body, cfg) {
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
  const statusField = cfg.fields.find((f) => f.key === 'status');
  if (!v.status) v.status = statusField.options[0];
  return { dept, v };
}

function cleanNote(text) {
  const s = str(text, 5000);
  if (Core.countWords(s) > 500) throw bad('Status notes are limited to 500 words');
  return s;
}

function cleanPerson(p) {
  if (!p || typeof p !== 'object') throw bad('Contact is missing');
  const name = str(p.name, 200);
  const key = Core.personKey(name);
  if (!key) throw bad('Contact name is required');
  const email = str(p.email, 200).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(`Invalid email for ${name}`);
  const phone = str(p.phone, 30).replace(/[^\d+]/g, '');
  return { key, name, email, phone };
}

function cleanEmail(e) {
  const s = str(e, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad('Enter a valid email');
  return s;
}

function cleanPassword(p) {
  const s = typeof p === 'string' ? p : '';
  if (s.length < 8) throw bad('Password must be at least 8 characters');
  if (s.length > 200) throw bad('Password is too long');
  return s;
}

module.exports = { HttpError, str, cleanConfig, cleanItem, cleanNote, cleanPerson, cleanEmail, cleanPassword };

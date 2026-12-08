/* Shared logic used by both the browser and the Node server.
 * Roles, permissions, default config, dates, due buckets and reminder text
 * live here so the UI and the API can never disagree. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROLES = ['admin_plus', 'admin', 'edit_plus', 'edit', 'view'];
  var ROLE_LABELS = {
    admin_plus: 'Admin plus',
    admin: 'Admin',
    edit_plus: 'Edit plus',
    edit: 'Edit',
    view: 'View'
  };
  var FIELD_TYPES = ['text', 'longtext', 'date', 'select', 'tags', 'person', 'number'];
  var BUILTIN_KEYS = ['topic', 'created', 'dri', 'due', 'status'];
  var EDIT_STATUSES = ['Picked', 'Completed'];

  var DEFAULT_CONFIG = {
    departments: ['Sales', 'Product', 'Lender Side', 'HR / TA'],
    fields: [
      { key: 'topic', label: 'Action Item Topic', type: 'text', builtin: true },
      { key: 'created', label: 'Creation Date', type: 'date', builtin: true },
      { key: 'dri', label: 'DRI', type: 'person', builtin: true },
      { key: 'due', label: 'Completion Date', type: 'date', builtin: true },
      { key: 'status', label: 'Status', type: 'select', builtin: true,
        options: ['Not Started', 'Picked', 'In Progress', 'Blocked', 'Completed'] }
    ],
    doneStatus: 'Completed',
    soonDays: 3,
    sender: 'PMO',
    includeLater: true
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ---------- permissions ---------- */
  function isAdmin(u) { return !!u && (u.role === 'admin_plus' || u.role === 'admin'); }
  function isAdminPlus(u) { return !!u && u.role === 'admin_plus'; }
  function userDepts(u) { return (u && Array.isArray(u.departments)) ? u.departments : []; }

  // Departments a user may see. null means "all".
  function visibleDepts(u) {
    if (!u) return [];
    if (isAdmin(u)) return null;
    var d = userDepts(u);
    if (u.role === 'edit_plus') return d;
    return d.length ? d : null;
  }
  function canSeeDept(u, dept) {
    var v = visibleDepts(u);
    return v === null || v.indexOf(dept) !== -1;
  }
  function canEditDept(u, dept) {
    if (!u) return false;
    if (isAdmin(u)) return true;
    return u.role === 'edit_plus' && userDepts(u).indexOf(dept) !== -1;
  }
  function canEditAny(u) { return !!u && (isAdmin(u) || u.role === 'edit_plus'); }
  // Can this user set this status on an item in this dept?
  function canSetStatus(u, dept, status) {
    if (!u || !canSeeDept(u, dept)) return false;
    if (canEditDept(u, dept)) return true;
    return u.role === 'edit' && EDIT_STATUSES.indexOf(status) !== -1;
  }
  function canUpdateStatusAtAll(u) { return !!u && u.role !== 'view'; }
  function canManageReminders(u) { return canEditAny(u); }
  function canSendReminders(u) { return isAdmin(u); }
  function canConfigure(u) { return isAdminPlus(u); }
  function canManageUsers(u) { return isAdminPlus(u); }

  /* ---------- dates (all ISO YYYY-MM-DD strings) ---------- */
  function todayISO(tz) {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: tz || 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
      }).format(new Date());
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }
  function isISODate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  function toUTC(iso) { return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)); }
  function diffDays(a, b) { return Math.round((toUTC(a) - toUTC(b)) / 86400000); } // a - b
  function addDays(iso, n) { return new Date(toUTC(iso) + n * 86400000).toISOString().slice(0, 10); }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtShort(iso) {
    if (!isISODate(iso)) return '';
    return (+iso.slice(8, 10)) + ' ' + MONTHS[+iso.slice(5, 7) - 1];
  }
  function fmtLong(iso) {
    if (!isISODate(iso)) return '';
    return fmtShort(iso) + ' ' + iso.slice(0, 4);
  }

  /* ---------- buckets ---------- */
  var BUCKETS = ['overdue', 'today', 'soon', 'later', 'nodate', 'done'];
  var BUCKET_LABELS = {
    overdue: 'Overdue', today: 'Due today', soon: 'Due soon',
    later: 'Later', nodate: 'No date', done: 'Done'
  };
  function isDone(item, cfg) { return (item.v && item.v.status) === cfg.doneStatus; }
  function dueBucket(item, cfg, today) {
    if (isDone(item, cfg)) return 'done';
    var due = item.v && item.v.due;
    if (!isISODate(due)) return 'nodate';
    var d = diffDays(due, today);
    if (d < 0) return 'overdue';
    if (d === 0) return 'today';
    if (d <= (cfg.soonDays == null ? 3 : cfg.soonDays)) return 'soon';
    return 'later';
  }

  /* ---------- people ---------- */
  function splitDRIs(s) {
    if (!s) return [];
    var seen = {};
    return String(s).split(/\s*(?:,|&|\/|;|\+|\band\b)\s*/i)
      .map(function (x) { return x.trim(); })
      .filter(function (x) {
        var k = personKey(x);
        if (!k || seen[k]) return false;
        seen[k] = true;
        return true;
      });
  }
  function personKey(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  function countWords(s) {
    var t = String(s || '').trim();
    return t ? t.split(/\s+/).length : 0;
  }

  /* ---------- reminders ---------- */
  // Returns [{name, key, overdue:[], today:[], soon:[], later:[], nodate:[]}] for every DRI with open items.
  function buildReminders(items, cfg, today) {
    var map = {};
    items.forEach(function (it) {
      var b = dueBucket(it, cfg, today);
      if (b === 'done') return;
      splitDRIs(it.v && it.v.dri).forEach(function (name) {
        var k = personKey(name);
        if (!map[k]) map[k] = { name: name, key: k, overdue: [], today: [], soon: [], later: [], nodate: [] };
        map[k][b].push(it);
      });
    });
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.forEach(function (r) {
      ['overdue', 'today', 'soon', 'later'].forEach(function (g) {
        r[g].sort(function (a, b) { return (a.v.due || '').localeCompare(b.v.due || ''); });
      });
    });
    list.sort(function (a, b) {
      return (b.overdue.length - a.overdue.length) || (b.today.length - a.today.length) ||
        a.name.localeCompare(b.name);
    });
    return list;
  }

  function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || 'there'; }

  function reminderLine(it, today) {
    var s = '• [' + it.dept + '] ' + (it.v.topic || '') + ' — ' + (it.v.status || '');
    if (isISODate(it.v.due)) {
      var d = diffDays(it.v.due, today);
      if (d < 0) s += ' · was due ' + fmtShort(it.v.due) + ' (' + (-d) + 'd late)';
      else if (d === 0) s += ' · due today';
      else s += ' · due ' + fmtShort(it.v.due);
    }
    return s;
  }

  function reminderText(r, cfg, today, appUrl) {
    var subject = 'Action items: ' + r.overdue.length + ' overdue, ' + r.today.length +
      ' due today — ' + fmtShort(today);
    var out = ['Hi ' + firstName(r.name) + ',', '', 'Your open action items as of ' + fmtShort(today) + ':'];
    function group(title, arr) {
      if (!arr.length) return;
      out.push('', title + ' (' + arr.length + ')');
      arr.forEach(function (it) { out.push(reminderLine(it, today)); });
    }
    group('🔴 OVERDUE', r.overdue);
    group('🟠 DUE TODAY', r.today);
    group('🟡 DUE IN NEXT ' + (cfg.soonDays == null ? 3 : cfg.soonDays) + ' DAYS', r.soon);
    if (cfg.includeLater) group('⚪ OTHER OPEN ITEMS', r.later.concat(r.nodate));
    out.push('', 'Please update the status, or share a revised ETA for anything at risk.', '',
      'Thanks,', cfg.sender || 'PMO');
    if (appUrl) out.push('', 'Open the tracker: ' + appUrl);
    return { subject: subject, body: out.join('\n') };
  }
  function reminderHasContent(r, cfg) {
    return r.overdue.length + r.today.length + r.soon.length +
      (cfg.includeLater ? r.later.length + r.nodate.length : 0) > 0;
  }

  return {
    ROLES: ROLES, ROLE_LABELS: ROLE_LABELS, FIELD_TYPES: FIELD_TYPES, BUILTIN_KEYS: BUILTIN_KEYS,
    EDIT_STATUSES: EDIT_STATUSES, DEFAULT_CONFIG: DEFAULT_CONFIG, BUCKETS: BUCKETS, BUCKET_LABELS: BUCKET_LABELS,
    clone: clone, isAdmin: isAdmin, isAdminPlus: isAdminPlus, visibleDepts: visibleDepts,
    canSeeDept: canSeeDept, canEditDept: canEditDept, canEditAny: canEditAny, canSetStatus: canSetStatus,
    canUpdateStatusAtAll: canUpdateStatusAtAll, canManageReminders: canManageReminders,
    canSendReminders: canSendReminders, canConfigure: canConfigure, canManageUsers: canManageUsers,
    todayISO: todayISO, isISODate: isISODate, diffDays: diffDays, addDays: addDays,
    fmtShort: fmtShort, fmtLong: fmtLong, isDone: isDone, dueBucket: dueBucket,
    splitDRIs: splitDRIs, personKey: personKey, countWords: countWords,
    buildReminders: buildReminders, reminderText: reminderText, reminderHasContent: reminderHasContent
  };
});

/* Shared logic used by both the browser and the Node server.
 * Roles, permissions, default config, dates, due buckets and reminder text
 * live here so the UI and the API can never disagree. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Admin plus: everything, including users and setup. Admin: every item in every department.
  // Edit: their departments; can change status, add status notes and edit the Notes field.
  // View: their departments, read only. Edit and View with no department picked see all.
  var ROLES = ['admin_plus', 'admin', 'edit', 'view'];
  var ROLE_LABELS = {
    admin_plus: 'Admin plus',
    admin: 'Admin',
    edit: 'Edit',
    view: 'View'
  };
  var FIELD_TYPES = ['text', 'longtext', 'date', 'select', 'tags', 'person', 'number'];
  var BUILTIN_KEYS = ['topic', 'created', 'dri', 'central', 'due', 'status'];

  var CITIES = ['Mumbai', 'Hyderabad', 'Pune', 'Chennai', 'Bangalore', 'Kolkata', 'Delhi', 'Global'];
  var STATUSES = ['Not picked', 'Picked', 'Blocked', 'Deprioritised', 'Finished'];
  // Task email rules. after: hours after the task is added. before: days before its ETA.
  // overdue: days after its ETA, while it is still open.
  var MAIL_TYPES = ['after', 'before', 'overdue'];
  var MAIL_TYPE_LABELS = { after: 'hours after it is added', before: 'days before the ETA', overdue: 'days after the ETA (still open)' };

  // Defaults follow the "Action Items" Google Sheet: one department per meeting tab and the same columns.
  var DEFAULT_CONFIG = {
    version: 2,
    departments: ['Sales', 'Accelerate OPS', 'Product', 'Lender Management', 'Hiring Team',
      'Finance Sync', 'Central Team', 'Central Team Adhoc'],
    fields: [
      { key: 'created', label: 'Review date', type: 'date', builtin: true },
      { key: 'f_city', label: 'City', type: 'select', options: CITIES, required: true },
      { key: 'f_business', label: 'Business', type: 'select', options: ['DIY', 'Lending', 'DMP', 'Global'], required: true },
      { key: 'topic', label: 'Topic', type: 'text', builtin: true, required: true },
      { key: 'dri', label: 'DRI', type: 'person', builtin: true },
      { key: 'central', label: 'Central team DRI', type: 'person', builtin: true },
      { key: 'due', label: 'ETA (Closure date)', type: 'date', builtin: true },
      { key: 'status', label: 'Status', type: 'select', builtin: true, options: STATUSES },
      { key: 'f_notes', label: 'Notes', type: 'longtext' },
      // Filled in automatically with the name of whoever adds the task.
      { key: 'f_assigned', label: 'Assigned by', type: 'person' }
    ],
    doneStatus: 'Finished',
    // On-hold statuses never go overdue and get no ETA emails.
    quietStatuses: ['Deprioritised'],
    soonDays: 3,
    sender: 'PMO',
    includeLater: true,
    defaultEtaDays: 7,
    // Emails go out from this hour (IST): the daily digest, and ETA emails.
    mailHour: 9,
    digest: { on: true, days: [1, 2, 3, 4, 5, 6] }, // 0 = Sunday
    taskMails: [{ type: 'after', n: 3 }, { type: 'before', n: 3 }, { type: 'before', n: 1 }]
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
    return d.length ? d : null;
  }
  function canSeeDept(u, dept) {
    var v = visibleDepts(u);
    return v === null || v.indexOf(dept) !== -1;
  }
  // Adding, editing and deleting items: Admins only (every department).
  function canEditDept(u, dept) { return isAdmin(u); }
  function canEditAny(u) { return isAdmin(u); }
  // The Notes field: Admins, and Edit users on items they can see.
  function canEditNotes(u, dept) { return !!u && canSeeDept(u, dept) && (isAdmin(u) || u.role === 'edit'); }
  function statusOptions(cfg) {
    var f = (cfg.fields || []).filter(function (x) { return x.key === 'status'; })[0];
    return f ? f.options : [];
  }
  // Automatic emails are only about items nobody has picked up yet: the first status (or none).
  function isNotPicked(status, cfg) { var s = String(status || '').trim(); return !s || s === statusOptions(cfg)[0]; }
  // Can this user set this status on an item in this dept?
  // A DRI (Edit) may move an item to any status except back to the first, "not picked" one.
  function canSetStatus(u, dept, status, cfg) {
    if (!u || !canSeeDept(u, dept)) return false;
    if (canEditDept(u, dept)) return true;
    return u.role === 'edit' && status !== statusOptions(cfg)[0];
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
  var BUCKETS = ['overdue', 'today', 'soon', 'later', 'ongoing', 'nodate', 'done'];
  var BUCKET_LABELS = {
    overdue: 'Overdue', today: 'Due today', soon: 'Due soon',
    later: 'Later', ongoing: 'On hold', nodate: 'No date', done: 'Done'
  };
  function isDone(item, cfg) { return (item.v && item.v.status) === cfg.doneStatus; }
  // On-hold statuses (e.g. Deprioritised) never go overdue. ongoingStatus is the older single setting.
  function isQuiet(status, cfg) {
    if (!status) return false;
    return (cfg.quietStatuses || []).indexOf(status) !== -1 || (!!cfg.ongoingStatus && status === cfg.ongoingStatus);
  }
  function dueBucket(item, cfg, today) {
    if (isDone(item, cfg)) return 'done';
    if (isQuiet(item.v && item.v.status, cfg)) return 'ongoing';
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
    var seen = Object.create(null);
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

  // Finds a contact for a name as written in the sheet. "Rajas" matches "Rajas Chaudhari"
  // when exactly one contact has that first name.
  function matchPerson(name, people) {
    var k = personKey(name);
    if (!k) return null;
    var hit = people.filter(function (p) { return (p.key || personKey(p.name)) === k; })[0];
    if (hit || /\s/.test(String(name).trim())) return hit || null;
    var byFirst = people.filter(function (p) { return personKey(String(p.name).trim().split(/\s+/)[0]) === k; });
    return byFirst.length === 1 ? byFirst[0] : null;
  }

  // Central team DRI tags, set per person in Users & roles: [{name, central}]. Returns the
  // Central team DRI(s) for an item's DRI(s), joined with commas, or '' when none is tagged.
  function centralFor(dri, tags) {
    var out = [];
    splitDRIs(dri).forEach(function (n) {
      var t = matchPerson(n, tags || []);
      if (t && t.central && out.map(personKey).indexOf(personKey(t.central)) === -1) out.push(t.central);
    });
    return out.join(', ');
  }

  /* ---------- reminders ---------- */
  // Returns [{name, key, overdue, today, soon, later, ongoing, nodate, follow}] for every person with open items.
  // by = 'dri' (default) groups by DRI and adds `follow`: overdue or due-today items the person
  // follows up on as Central team DRI. by = 'central' groups by Central team DRI instead.
  function buildReminders(items, cfg, today, by) {
    var map = Object.create(null), field = by === 'central' ? 'central' : 'dri';
    function entry(name) {
      var k = personKey(name);
      return map[k] || (map[k] = { name: name, key: k, overdue: [], today: [], soon: [], later: [], ongoing: [], nodate: [], follow: [] });
    }
    items.forEach(function (it) {
      var b = dueBucket(it, cfg, today);
      if (b === 'done') return;
      var owners = splitDRIs(it.v && it.v[field]);
      owners.forEach(function (name) { entry(name)[b].push(it); });
      if (field === 'dri' && (b === 'overdue' || b === 'today')) {
        var own = owners.map(personKey);
        splitDRIs(it.v && it.v.central).forEach(function (name) {
          if (own.indexOf(personKey(name)) === -1) entry(name).follow.push(it);
        });
      }
    });
    var list = Object.keys(map).map(function (k) { return map[k]; });
    list.forEach(function (r) {
      ['overdue', 'today', 'soon', 'later', 'follow'].forEach(function (g) {
        r[g].sort(function (a, b) { return (a.v.due || '').localeCompare(b.v.due || ''); });
      });
    });
    list.sort(function (a, b) {
      return (b.overdue.length - a.overdue.length) || (b.today.length - a.today.length) ||
        (b.follow.length - a.follow.length) || a.name.localeCompare(b.name);
    });
    return list;
  }
  function openCount(r) {
    return r.overdue.length + r.today.length + r.soon.length + r.later.length + r.ongoing.length + r.nodate.length;
  }

  function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || 'there'; }

  function reminderLine(it, today, withDri) {
    var s = '• [' + it.dept + '] ' + (it.v.topic || '') + ' — ' + (it.v.status || '');
    if (withDri) s += ' · DRI ' + (it.v.dri || 'not set');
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
    if (r.follow.length) subject += ' · ' + r.follow.length + ' to follow up';
    var out = ['Hi ' + firstName(r.name) + ',', '', 'Your open action items as of ' + fmtShort(today) + ':'];
    function group(title, arr, withDri) {
      if (!arr.length) return;
      out.push('', title + ' (' + arr.length + ')');
      arr.forEach(function (it) { out.push(reminderLine(it, today, withDri)); });
    }
    group('🔴 OVERDUE', r.overdue);
    group('🟠 DUE TODAY', r.today);
    group('🟡 DUE IN NEXT ' + (cfg.soonDays == null ? 3 : cfg.soonDays) + ' DAYS', r.soon);
    if (cfg.includeLater) group('⚪ OTHER OPEN ITEMS', r.later.concat(r.nodate));
    if (cfg.includeLater) group('⏸ ON HOLD', r.ongoing);
    group('👀 TO FOLLOW UP AS CENTRAL TEAM DRI', r.follow, true);
    out.push('', 'Please update the status, or share a revised ETA for anything at risk.',
      'To add an update to one item, reply to that item\'s own email.', '',
      'Thanks,', cfg.sender || 'PMO');
    if (appUrl) out.push('', 'Open the tracker: ' + appUrl);
    return { subject: subject, body: out.join('\n') };
  }
  // "3 hours after it is added", "1 day before the ETA", "on the ETA day".
  function mailRuleText(rule) {
    var n = rule.n;
    if (rule.type === 'after') return n + (n === 1 ? ' hour' : ' hours') + ' after it is added';
    if (rule.type === 'before') return n === 0 ? 'on the ETA day' : n + (n === 1 ? ' day' : ' days') + ' before the ETA';
    return n + (n === 1 ? ' day' : ' days') + ' after the ETA, if still open';
  }

  function reminderHasContent(r, cfg) {
    return r.overdue.length + r.today.length + r.soon.length + r.follow.length +
      (cfg.includeLater ? r.later.length + r.nodate.length + r.ongoing.length : 0) > 0;
  }

  return {
    ROLES: ROLES, ROLE_LABELS: ROLE_LABELS, FIELD_TYPES: FIELD_TYPES, BUILTIN_KEYS: BUILTIN_KEYS,
    DEFAULT_CONFIG: DEFAULT_CONFIG, CITIES: CITIES, STATUSES: STATUSES, MAIL_TYPES: MAIL_TYPES, MAIL_TYPE_LABELS: MAIL_TYPE_LABELS,
    isQuiet: isQuiet, isNotPicked: isNotPicked, centralFor: centralFor, mailRuleText: mailRuleText, statusOptions: statusOptions, matchPerson: matchPerson, openCount: openCount, BUCKETS: BUCKETS, BUCKET_LABELS: BUCKET_LABELS,
    clone: clone, isAdmin: isAdmin, isAdminPlus: isAdminPlus, visibleDepts: visibleDepts,
    canSeeDept: canSeeDept, canEditDept: canEditDept, canEditAny: canEditAny, canEditNotes: canEditNotes, canSetStatus: canSetStatus,
    canUpdateStatusAtAll: canUpdateStatusAtAll, canManageReminders: canManageReminders,
    canSendReminders: canSendReminders, canConfigure: canConfigure, canManageUsers: canManageUsers,
    todayISO: todayISO, isISODate: isISODate, diffDays: diffDays, addDays: addDays,
    fmtShort: fmtShort, fmtLong: fmtLong, isDone: isDone, dueBucket: dueBucket,
    splitDRIs: splitDRIs, personKey: personKey, countWords: countWords,
    buildReminders: buildReminders, reminderText: reminderText, reminderHasContent: reminderHasContent
  };
});

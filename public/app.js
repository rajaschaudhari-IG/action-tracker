/* Action Item Tracker: the whole single-page app, plain JavaScript with no build step.
 * Login, the views (Overview, Tracker, All items, Board, By DRI, Reminders), the task editor
 * (DRI fields are a dropdown of users), filters, bulk upload (SheetJS parses Excel here), Fields & setup
 * and Users & roles. It talks to the API in src/server.js; shared/core.js gives it the same rules. */
(function () {
  'use strict';
  var C = window.Core;

  var S = {
    user: null, cfg: null, items: [], people: [], userNames: [], mailEnabled: false, today: '', lastRun: null,
    view: 'overview',
    f: blankF(),
    sort: { key: 'bucket', dir: 1 }, group: '', sel: {}, by: 'dri', open: {},
    users: null, draft: null, up: null
  };

  /* ================= helpers ================= */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function uniq(arr) { var s = Object.create(null); return arr.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }
  function fieldOf(key) { return S.cfg.fields.filter(function (f) { return f.key === key; })[0]; }
  function statusOptions() { return fieldOf('status').options; }
  // Each status has its own soft colour: Not picked light red, Picked light green, Blocked dark
  // grey, Deprioritised light grey, Finished green. A status added in Setup gets no colour.
  var ST_CLS = { notpicked: 'np', picked: 'pk', blocked: 'bl', deprioritised: 'dp', deprioritized: 'dp', finished: 'fn' };
  function stCls(s) { var k = ST_CLS[norm(s)]; return k ? 'st-' + k : ''; }
  function stDot(s) { var k = stCls(s); return k ? '<i class="sdot ' + k + '" aria-hidden="true"></i>' : ''; }
  function shownFields() { return S.cfg.fields.filter(function (f) { return !f.hidden; }); }
  function editableDepts() { return S.cfg.departments.filter(function (d) { return C.canEditDept(S.user, d); }); }
  function visibleDeptList() {
    var v = C.visibleDepts(S.user);
    return v === null ? S.cfg.departments : S.cfg.departments.filter(function (d) { return v.indexOf(d) !== -1; });
  }
  function bucketOf(it) { return C.dueBucket(it, S.cfg, S.today); }
  function itemById(id) { return S.items.filter(function (i) { return i.id === id; })[0]; }
  function fmtTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function fmtVal(f, val) {
    if (val == null || val === '') return '';
    if (f.type === 'date') return C.fmtLong(val);
    if (f.type === 'tags') return (val || []).join(', ');
    return String(val);
  }
  // Signature: a status dot plus the distance to the due date, used wherever a due date shows.
  function dueTag(it) {
    var b = bucketOf(it), txt;
    if (b === 'done') txt = 'Done';
    else if (b === 'ongoing') txt = 'On hold';
    else if (b === 'nodate') txt = 'No date';
    else {
      var d = C.diffDays(it.v.due, S.today);
      txt = d < 0 ? (-d) + 'd late' : d === 0 ? 'Today' : 'In ' + d + 'd';
    }
    return '<span class="due due-' + b + '" title="' + esc(C.BUCKET_LABELS[b]) + '"><i></i>' + txt + '</span>';
  }

  // Lucide icons (ISC licence), 24-unit paths drawn at 16px with a 1.5 stroke.
  var ICONS = {
    overview: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    items: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
    board: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/>',
    dri: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    reminders: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    setup: '<path d="M20 7h-9"/><path d="M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    users: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/>',
    up: '<path d="m18 15-6-6-6 6"/>', down: '<path d="m6 9 6 6 6-6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    cal: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    prev: '<path d="m15 18-6-6 6-6"/>', next: '<path d="m9 18 6-6-6-6"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    dark: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    system: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    tracker: '<path d="M12 3v18"/><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/>'
  };
  function icon(name) {
    return '<svg class="ico ico-' + name + '" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>';
  }
  // App mark: a green tile with a yellow tick.
  function logo() {
    return '<svg class="logo" viewBox="0 0 24 24" aria-hidden="true">' +
      '<rect x="1" y="1" width="22" height="22" rx="6" fill="#2e9264"/>' +
      '<path d="m6.5 12.5 3.5 3.5 7.5-8" fill="none" stroke="#f2cd31" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  function lastNote(it) {
    var n = (it.notes || []).filter(function (x) { return x.text; })[0];
    return n ? n.text : '';
  }
  function personFor(name) {
    var k = C.personKey(name);
    return S.people.filter(function (p) { return p.key === k; })[0] || null;
  }
  // People named in a person field ('dri' or 'central') of an item.
  function namesIn(it, key) { return C.splitDRIs(it.v[key]); }

  var toastTimer;
  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, 3500);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { toast('Copied'); }, fallback);
    }
    fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Copied'); } catch (e) { toast('Copy failed'); }
      ta.remove();
    }
  }

  // Where the API lives. config.js sets TRACKER_API to the Render address when the frontend is
  // served from GitHub Pages; empty means the same site that served this page.
  var API_BASE = String(window.TRACKER_API || '').replace(/\/+$/, '') + '/api';
  var TOKEN_KEY = 'tracker.token';
  function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* private mode */ } }
  // The address people open the tracker at, for links in messages.
  function appUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }

  function api(method, path, body) {
    var headers = { Accept: 'application/json' }, token = getToken();
    if (method !== 'GET') { headers['Content-Type'] = 'application/json'; headers['X-Requested-With'] = 'fetch'; }
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(API_BASE + path, {
      method: method, credentials: 'omit', headers: headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401 && path !== '/auth/login') { setToken(''); S.user = null; closeModal(); renderLogin(); }
        if (!r.ok) throw new Error(data.error || ('Request failed (' + r.status + ')'));
        return data;
      });
    }, function () {
      throw new Error("Can't reach the server. If it was asleep it is waking up; try again in about a minute.");
    });
  }
  function fail(e) { toast(e.message || String(e)); }

  /* ================= modal ================= */
  function openModal(html, wide) {
    $('#modal-root').innerHTML = '<div class="overlay" data-act="overlay"><div class="modal' + (wide ? ' wide' : '') +
      '" role="dialog" aria-modal="true">' + html + '</div></div>';
    var first = $('#modal-root input, #modal-root select, #modal-root textarea');
    if (first) first.focus();
  }
  // Closing plays a short exit; a modal opened meanwhile replaces the closing one at once.
  function closeModal() {
    var o = $('#modal-root .overlay:not(.closing)');
    if (!o) return;
    if (calm()) { o.remove(); return; }
    o.classList.add('closing');
    setTimeout(function () { if (o.parentNode) o.remove(); }, 160);
  }
  function modalOpen() { return !!$('#modal-root .overlay:not(.closing)'); }

  /* ================= motion ================= */
  function calm() { return !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches); }
  var lastView = null, flashId = null;

  // One highlight glides from the previous nav item to the current one.
  function placeNavMarker(from) {
    var list = $('.navlist'), on = $('.nav.on'), mark = $('.nav-mark');
    if (!list || !on || !mark) return;
    var to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
    var set = function (r) {
      mark.style.width = r.w + 'px'; mark.style.height = r.h + 'px';
      mark.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px)';
    };
    list.classList.add('marked');
    mark.classList.add('still');
    var glide = from && !calm() && (from.x !== to.x || from.y !== to.y);
    set(glide ? from : to);
    void mark.offsetWidth;
    mark.classList.remove('still');
    if (glide) set(to);
    // On phones the nav is a scrolling row: keep the current page in view.
    if (list.scrollWidth > list.clientWidth + 1) {
      var left = Math.max(0, to.x - (list.clientWidth - to.w) / 2);
      if (glide) list.scrollTo({ left: left, behavior: 'smooth' }); else list.scrollLeft = left;
    }
  }
  function navMarkerRect() {
    var m = $('.nav-mark');
    if (!m || !m.style.transform) return null;
    var xy = m.style.transform.match(/-?[\d.]+/g) || [0, 0];
    return { x: +xy[0], y: +xy[1], w: m.offsetWidth, h: m.offsetHeight };
  }
  window.addEventListener('resize', function () { placeNavMarker(null); placeSwitchMarks(null); });

  // The same idea for the small switches (DRI / Central team DRI, Light / Dark / System): the
  // highlight slides from the old choice to the new one. Groups are matched by their label.
  function switchRects() {
    var out = {};
    $$('.seg, .theme').forEach(function (g) {
      var on = $('[aria-pressed="true"]', g);
      if (on) out[g.getAttribute('aria-label')] = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
    });
    return out;
  }
  function placeSwitchMarks(prev) {
    $$('.seg, .theme').forEach(function (g) {
      var on = $('[aria-pressed="true"]', g);
      if (!on) return;
      var mark = $('.switch-mark', g);
      if (!mark) { mark = document.createElement('span'); mark.className = 'switch-mark'; mark.setAttribute('aria-hidden', 'true'); g.insertBefore(mark, g.firstChild); }
      var to = { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight };
      var from = prev && prev[g.getAttribute('aria-label')];
      var set = function (r) { mark.style.width = r.w + 'px'; mark.style.height = r.h + 'px'; mark.style.transform = 'translate(' + r.x + 'px,' + r.y + 'px)'; };
      g.classList.add('marked');
      mark.classList.add('still');
      var glide = from && !calm() && from.x !== to.x;
      set(glide ? from : to);
      void mark.offsetWidth;
      mark.classList.remove('still');
      if (glide) set(to);
    });
  }

  // Rows opened in a drill-down table slide in under their parent, a few at a time.
  function revealOpened() {
    var k = S.opening;
    S.opening = null;
    if (!k || calm() || !window.CSS || !CSS.escape) return;
    var b = $('.drillbtn[data-k="' + CSS.escape(k) + '"]');
    if (!b || b.getAttribute('aria-expanded') !== 'true') return;
    var tr = b.closest('tr'), level = function (r) { var m = /lvl(\d)/.exec(r.className); return m ? +m[1] : 0; };
    var own = level(tr), i = 0;
    for (var r = tr.nextElementSibling; r && level(r) > own; r = r.nextElementSibling) {
      r.style.animationDelay = Math.min(i++ * 24, 160) + 'ms';
      r.classList.add('reveal');
    }
  }

  /* ================= theme ================= */
  var THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']];
  function themePref() { return window.TrackerTheme ? window.TrackerTheme.get() : 'system'; }
  // Sidebar switch on wide screens; a single button that cycles the three on phones.
  function themeSwitch() {
    if (!window.TrackerTheme) return '';
    var cur = themePref();
    return '<div class="theme" role="group" aria-label="Theme">' + THEMES.map(function (t) {
      return '<button class="themebtn" type="button" data-act="theme" data-t="' + t[0] + '" aria-pressed="' + (cur === t[0]) + '"' +
        (t[0] === 'system' ? ' title="Follow this device\'s setting"' : '') + '>' + icon(t[0]) + '<span>' + t[1] + '</span></button>';
    }).join('') + '</div>';
  }
  function themeCycleBtn() {
    if (!window.TrackerTheme) return '';
    var cur = themePref(), label = THEMES.filter(function (t) { return t[0] === cur; })[0][1];
    return '<button class="iconbtn theme-cycle" type="button" data-act="themecycle" title="Theme: ' + label + '" aria-label="Theme: ' + label + '. Change theme">' + icon(cur) + '</button>';
  }
  function setTheme(p) {
    if (!window.TrackerTheme || p === themePref()) return;
    var go = function () { window.TrackerTheme.set(p); render(); };
    if (document.startViewTransition && !calm()) document.startViewTransition(go); else go();
  }

  // Overview numbers count up when the page is opened, not on every refresh.
  function countUp() {
    if (calm()) return;
    $$('.stat b').forEach(function (b) {
      var end = parseInt(b.textContent, 10);
      if (!(end > 0)) return;
      var t0 = performance.now(), dur = 520;
      (function tick(now) {
        var p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(2, -10 * p);
        b.textContent = p >= 1 ? end : Math.round(end * e);
        if (p < 1 && b.isConnected) requestAnimationFrame(tick);
      })(t0);
    });
  }
  // The row, card or list entry that just changed glows once.
  function flashUpdated() {
    if (!flashId) return;
    var id = flashId; flashId = null;
    $$('[data-id="' + id + '"]').forEach(function (el) {
      var host = el.closest('tr, .kcard, .list-row') || el;
      host.classList.remove('flash'); void host.offsetWidth; host.classList.add('flash');
    });
  }

  /* ================= data ================= */
  function loadData() {
    return api('GET', '/data').then(function (d) {
      S.user = d.user; S.cfg = d.config; S.items = d.items; S.people = d.people; S.userNames = d.userNames || []; S.centralTags = d.centralTags || [];
      S.mailEnabled = d.mailEnabled; S.today = d.today; S.lastRun = d.lastReminderRun;
      var ids = {}; S.items.forEach(function (i) { ids[i.id] = 1; });
      Object.keys(S.sel).forEach(function (id) { if (!ids[id]) delete S.sel[id]; });
    });
  }
  function refresh() { return loadData().then(render).catch(fail); }

  /* ================= boot / auth ================= */
  function boot() {
    if (!getToken()) return renderLogin();
    api('GET', '/auth/me').then(function (d) {
      S.user = d.user;
      if (S.user.mustChangePassword) return renderChangePassword(true);
      return refresh();
    }).catch(function (e) {
      if (!S.user) renderLogin(e.message.indexOf("Can't reach") === 0 ? e.message : '');
    });
  }

  // A password box with a button that shows or hides what was typed.
  function pwField(label, name, auto, extra) {
    return '<label class="f"><span>' + label + '</span><span class="pwbox">' +
      '<input type="password" name="' + name + '" autocomplete="' + auto + '"' + (extra || '') + ' required>' +
      '<button class="iconbtn eye" type="button" data-act="showpw" aria-label="Show password" aria-pressed="false" title="Show password">' + icon('eye') + '</button>' +
      '</span></label>';
  }

  function renderLogin(msg) {
    $('#app').innerHTML =
      '<form class="card login" data-form="login">' +
      '<div class="brand">' + logo() + 'Action Item Tracker</div>' +
      '<h1>Log in</h1><p class="muted">Action items from every department meeting, with a DRI and a date</p>' +
      '<label class="f"><span>Email</span><input type="email" name="email" autocomplete="username" required></label>' +
      pwField('Password', 'password', 'current-password') +
      '<div class="err" role="alert">' + esc(msg || '') + '</div>' +
      '<button class="btn primary" type="submit">Log in</button>' +
      '<p class="muted small">Forgot your password? Ask an Admin plus to reset it.</p></form>';
    var e = $('input[name=email]'); if (e) e.focus();
  }

  function renderChangePassword(forced) {
    var html = '<form class="card login" data-form="password">' +
      '<h1>' + (forced ? 'Set your password' : 'Change password') + '</h1>' +
      (forced ? '<p class="muted">You are using a temporary password. Choose your own to continue.</p>' : '') +
      pwField('Current password', 'current', 'current-password') +
      pwField('New password (8+ characters)', 'next', 'new-password', ' minlength="8"') +
      pwField('Repeat new password', 'again', 'new-password', ' minlength="8"') +
      '<div class="err" role="alert"></div><div class="row"><button class="btn primary" type="submit">Save password</button>' +
      (forced ? '<button class="btn" type="button" data-act="logout">Log out</button>' : '<button class="btn" type="button" data-act="close">Cancel</button>') +
      '</div></form>';
    if (forced) $('#app').innerHTML = html;
    else openModal(html.replace('card login', ''));
  }

  var FORMS = {
    login: function (form) {
      var err = $('.err', form), btn = $('button[type=submit]', form);
      if (btn.disabled) return;
      err.textContent = '';
      btn.disabled = true; btn.textContent = 'Logging in…';
      // The free server sleeps when idle and can take up to a minute to wake: say so instead of looking stuck.
      var slow = setTimeout(function () { btn.textContent = 'Waking the server, up to a minute…'; }, 4000);
      var done = function () { clearTimeout(slow); btn.disabled = false; btn.textContent = 'Log in'; };
      api('POST', '/auth/login', { email: form.email.value, password: form.password.value }).then(function (d) {
        clearTimeout(slow);
        setToken(d.token);
        S.user = d.user;
        if (S.user.mustChangePassword) return renderChangePassword(true);
        return refresh();
      }).catch(function (e) { done(); err.textContent = e.message; });
    },
    password: function (form) {
      var err = $('.err', form);
      if (form.next.value !== form.again.value) { err.textContent = 'The new passwords do not match'; return; }
      api('POST', '/auth/password', { current: form.current.value, next: form.next.value }).then(function () {
        toast('Password saved');
        closeModal();
        S.user.mustChangePassword = false;
        return refresh();
      }).catch(function (e) { err.textContent = e.message; });
    },
    item: saveItemForm,
    status: saveStatusForm,
    adduser: saveNewUser,
    notes: saveNotesForm,
    contact: saveContactForm
  };

  /* ================= shell ================= */
  function views() {
    var u = S.user, v = [['overview', 'Overview'], ['tracker', 'Tracker'], ['items', 'All items'], ['board', 'Board'], ['dri', 'By DRI']];
    if (C.canManageReminders(u)) v.push(['reminders', 'Reminders']);
    if (C.canEditAny(u)) v.push(['upload', 'Bulk upload']);
    if (C.canConfigure(u)) v.push(['setup', 'Fields & setup']);
    if (C.canManageUsers(u)) v.push(['users', 'Users & roles']);
    return v;
  }

  function render() {
    if (!S.user) return renderLogin();
    if (S.user.mustChangePassword) return renderChangePassword(true);
    var vs = views();
    if (!vs.some(function (x) { return x[0] === S.view; })) S.view = 'overview';
    var active = document.activeElement, focusId = active && active.id, caret = null;
    try { caret = active && active.selectionStart; } catch (e) { caret = null; }

    var body = ({ overview: viewOverview, tracker: viewTracker, items: viewItems, board: viewBoard, dri: viewDRI, reminders: viewReminders,
      upload: viewUpload, setup: viewSetup, users: viewUsers })[S.view]();
    var entering = S.view !== lastView, from = navMarkerRect(), switches = switchRects(), scrollY = window.scrollY, navLeft = ($('.navlist') || {}).scrollLeft || 0;
    lastView = S.view;

    $('#app').innerHTML =
      '<div class="shell"><nav class="side" aria-label="Main"><div class="brand">' + logo() + 'Action Item Tracker</div>' +
      '<div class="navlist"><span class="nav-mark" aria-hidden="true"></span>' + vs.map(function (x) {
        return '<button class="nav' + (x[0] === S.view ? ' on' : '') + '" data-act="nav" data-v="' + x[0] + '"' +
          (x[0] === S.view ? ' aria-current="page"' : '') + '>' + icon(x[0]) + '<span>' + esc(x[1]) + '</span></button>';
      }).join('') + '</div>' +
      themeSwitch() +
      '<div class="me"><div class="who"><b>' + esc(S.user.name) + '</b><span>' + esc(C.ROLE_LABELS[S.user.role]) + '</span></div>' +
      themeCycleBtn() +
      '<button class="iconbtn" data-act="chpw" title="Change password" aria-label="Change password">' + icon('key') + '</button>' +
      '<button class="iconbtn" data-act="logout" title="Log out" aria-label="Log out">' + icon('logout') + '</button></div></nav>' +
      '<main class="main' + (entering ? ' enter' : '') + '">' + body + '</main></div>';

    if (navLeft) $('.navlist').scrollLeft = navLeft;
    placeNavMarker(entering ? from : null);
    placeSwitchMarks(switches);
    revealOpened();
    if (entering) { window.scrollTo(0, 0); if (S.view === 'overview') countUp(); }
    else if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    // Bars grow from zero when the page is opened; later refreshes draw them at once.
    var bars = $$('[data-w]'), setW = function () { bars.forEach(function (el) { el.style.width = Math.max(0, Math.min(100, +el.getAttribute('data-w'))) + '%'; }); };
    if (entering && !calm()) requestAnimationFrame(function () { requestAnimationFrame(setW); }); else setW();
    flashUpdated();
    if (DP) { var nb = document.getElementById(DP.btn.id); if (nb) { DP.btn = nb; nb.setAttribute('aria-expanded', 'true'); placePicker(); } else closePicker(false); }
    if (focusId) {
      var el = document.getElementById(focusId);
      if (el) { el.focus(); if (caret != null && el.setSelectionRange) try { el.setSelectionRange(caret, caret); } catch (e) { /* ignore */ } }
    }
    if (S.view === 'users' && !S.users) loadUsers();
  }

  /* ================= overview ================= */
  // Counts per person (by 'dri' or 'central') and status. Items with several people count once for each.
  function tally(items, by) {
    var rows = Object.create(null), tot = { n: Object.create(null), overdue: 0, total: 0, open: 0 };
    items.forEach(function (it) {
      var late = bucketOf(it) === 'overdue', open = it.v.status !== S.cfg.doneStatus;
      var names = by ? C.splitDRIs(it.v[by]) : [];
      if (by && !names.length) names = [''];
      names.forEach(function (n) {
        var k = C.personKey(n);
        var r = rows[k] || (rows[k] = { name: n, n: Object.create(null), overdue: 0, total: 0, open: 0, items: [] });
        r.n[it.v.status] = (r.n[it.v.status] || 0) + 1;
        r.total++; r.items.push(it);
        if (open) r.open++;
        if (late) r.overdue++;
      });
      tot.n[it.v.status] = (tot.n[it.v.status] || 0) + 1;
      tot.total++;
      if (open) tot.open++;
      if (late) tot.overdue++;
    });
    var list = Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) {
      if (!a.name !== !b.name) return a.name ? -1 : 1;
      return (b.overdue - a.overdue) || (b.open - a.open) || a.name.localeCompare(b.name);
    });
    return { list: list, tot: tot };
  }
  // One count cell. Selecting it opens All items narrowed to that slice.
  function countCell(n, hot, attrs, label) {
    if (!n) return '<td class="num zero">0</td>';
    return '<td class="num' + (hot ? ' hot' : '') + '"><button class="cellbtn" data-act="gocell" ' + attrs + ' aria-label="' + esc(label) + '">' + n + '</button></td>';
  }
  function countCells(r, attrs, who) {
    var sts = statusOptions();
    function a(s) { return attrs + ' data-s="' + esc(s) + '"'; }
    return sts.map(function (s, i) { return countCell(r.n[s] || 0, i === 0, a(s), who + ': ' + (r.n[s] || 0) + ' ' + s); }).join('') +
      countCell(r.overdue, true, a('_overdue'), who + ': ' + r.overdue + ' overdue') +
      countCell(r.total, false, a('_all'), who + ': ' + r.total + ' items');
  }

  // The dashboard's main table: departments, then people inside a department, then that
  // person's items grouped by status. Each level opens with a click.
  function drillDown(items) {
    var by = S.by === 'central' ? 'central' : 'dri', sts = statusOptions(), cols = sts.length + 3;
    var depts = visibleDeptList().filter(function (d) { return items.some(function (it) { return it.dept === d; }); });
    function seg(val, label) {
      return '<button class="' + (by === val ? 'on' : '') + '" data-act="setby" data-by="' + val + '" aria-pressed="' + (by === val) + '">' + label + '</button>';
    }
    function chev(open) { return '<span class="chev' + (open ? ' open' : '') + '">' + icon('down') + '</span>'; }
    var allOpen = depts.length && depts.every(function (d) { return S.open['d:' + d]; });
    var html = '<section class="card drill"><div class="card-h"><h2>Status by department</h2><span class="sp"></span>' +
      '<div class="seg" role="group" aria-label="People by">' + seg('dri', 'DRI') + seg('central', 'Central team DRI') + '</div>' +
      '<button class="btn sm" data-act="togall">' + (allOpen ? 'Collapse all' : 'Expand all') + '</button></div>';
    if (!depts.length) return html + '<p class="muted">No items match these filters</p></section>';
    html += '<div class="tablewrap"><table class="matrix drilltable"><thead><tr><th>Department / ' + (by === 'central' ? 'Central team DRI' : 'DRI') + '</th>' +
      sts.map(function (s) { return '<th class="num">' + stDot(s) + esc(s) + '</th>'; }).join('') + '<th class="num">Overdue</th><th class="num">Total</th></tr></thead><tbody>';
    depts.forEach(function (d) {
      var dItems = items.filter(function (it) { return it.dept === d; }), t = tally(dItems, by), dk = 'd:' + d, dOpen = !!S.open[dk];
      html += '<tr class="lvl1"><td><button class="drillbtn" data-act="tog" data-k="' + esc(dk) + '" aria-expanded="' + dOpen + '">' + chev(dOpen) + esc(d) + '</button></td>' +
        countCells(t.tot, 'data-dept="' + esc(d) + '"', d) + '</tr>';
      if (!dOpen) return;
      t.list.forEach(function (r) {
        var pk = 'p:' + d + '|' + C.personKey(r.name), pOpen = !!S.open[pk];
        var attrs = 'data-dept="' + esc(d) + '" data-name="' + esc(r.name) + '" data-by="' + by + '"';
        html += '<tr class="lvl2"><td>' + (r.name
          ? '<button class="drillbtn" data-act="tog" data-k="' + esc(pk) + '" aria-expanded="' + pOpen + '">' + chev(pOpen) + esc(r.name) + '</button>'
          : '<span class="muted drillpad">Not set</span>') + '</td>' +
          (r.name ? countCells(r, attrs, r.name + ' in ' + d) : sts.map(function (s) { return '<td class="num">' + (r.n[s] || 0) + '</td>'; }).join('') +
            '<td class="num">' + r.overdue + '</td><td class="num">' + r.total + '</td>') + '</tr>';
        if (!pOpen) return;
        html += '<tr class="lvl3"><td colspan="' + cols + '">' + sts.map(function (s) {
          var its = r.items.filter(function (it) { return it.v.status === s; })
            .sort(function (a, b) { return (a.v.due || '9999').localeCompare(b.v.due || '9999'); });
          if (!its.length) return '';
          return '<div class="sgroup"><h4>' + esc(s) + ' <span class="meta">' + its.length + '</span></h4>' + its.map(function (it) {
            var other = by === 'central' ? it.v.dri : it.v.central;
            return '<button class="list-row" data-act="open" data-id="' + it.id + '">' + dueTag(it) + '<span class="t">' + esc(it.v.topic) + '</span>' +
              '<span class="who">' + esc(other ? (by === 'central' ? 'DRI ' : 'Central ') + other : '') + '</span>' +
              '<span class="dep">' + esc(it.v.due ? 'ETA ' + C.fmtShort(it.v.due) : 'No ETA') + '</span></button>';
          }).join('') + '</div>';
        }).join('') + '</td></tr>';
      });
    });
    var all = tally(items, '');
    html += '</tbody><tfoot><tr><td>Total</td>' + countCells(all.tot, '', 'All departments') + '</tr></tfoot></table></div></section>';
    return html;
  }

  function viewOverview() {
    var counts = { overdue: 0, today: 0, soon: 0, open: 0, closed7: 0, notPicked: 0 };
    var first = statusOptions()[0];
    var weekAgo = C.addDays(S.today, -7);
    var byDept = Object.create(null), byDri = Object.create(null), attention = [], items = filtered();
    visibleDeptList().forEach(function (d) { if (!S.f.dept || fv(S.f.dept).indexOf(d) !== -1) byDept[d] = { total: 0, done: 0, overdue: 0 }; });
    items.forEach(function (it) {
      var b = bucketOf(it);
      var d = byDept[it.dept] || (byDept[it.dept] = { total: 0, done: 0, overdue: 0 });
      d.total++;
      if (b === 'done') {
        d.done++;
        if (it.doneAt && it.doneAt.slice(0, 10) >= weekAgo) counts.closed7++;
        return;
      }
      counts.open++;
      if (it.v.status === first) counts.notPicked++;
      if (b === 'overdue') {
        counts.overdue++; d.overdue++;
        C.splitDRIs(it.v.dri).forEach(function (n) { var k = C.personKey(n); (byDri[k] = byDri[k] || { name: n, n: 0 }).n++; });
      }
      if (b === 'today') counts.today++;
      if (b === 'soon') counts.soon++;
      if (b === 'overdue' || b === 'today') attention.push(it);
    });
    attention.sort(function (a, b) { return (a.v.due || '').localeCompare(b.v.due || ''); });
    var topDri = Object.keys(byDri).map(function (k) { return byDri[k]; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 8);

    function stat(n, label, bucket) {
      return '<button class="stat" data-act="gobucket" data-b="' + bucket + '"><span class="lbl">' +
        (bucket && bucket !== 'open' ? '<i class="dot dot-' + bucket + '"></i>' : '') + label + '</span><b>' + n + '</b></button>';
    }
    var maxDri = topDri.length ? topDri[0].n : 1;
    return '<div class="head"><h1>Overview</h1><span class="meta">' + esc(C.fmtLong(S.today)) + '</span></div>' +
      filterBar('') +
      '<div class="stats">' + stat(counts.open, 'Open', 'open') +
      '<button class="stat" data-act="gostatus" data-s="' + esc(first) + '"><span class="lbl"><i class="dot dot-notpicked"></i>Not picked up</span><b>' + counts.notPicked + '</b></button>' +
      stat(counts.overdue, 'Overdue', 'overdue') +
      stat(counts.today, 'Due today', 'today') + stat(counts.soon, 'Due soon', 'soon') +
      stat(counts.closed7, 'Closed in the last 7 days', 'done') + '</div>' +
      drillDown(items) +
      '<div class="ov-grid"><section class="card chart"><div class="card-h"><h2>Progress by department</h2>' +
      '<div class="legend"><span><i class="k-done"></i>Done</span><span><i class="k-open"></i>Open</span><span><i class="k-late"></i>Overdue</span></div></div>' +
      Object.keys(byDept).map(function (d) {
        var x = byDept[d], t = x.total || 1;
        var open = x.total - x.done - x.overdue;
        return '<div class="drow"><span class="dname">' + esc(d) + '</span><div class="stack" role="img" aria-label="' +
          esc(d + ': ' + x.done + ' done, ' + open + ' open, ' + x.overdue + ' overdue') + '">' +
          '<i class="s-done" data-w="' + (100 * x.done / t) + '"></i><i class="s-open" data-w="' + (100 * open / t) + '"></i>' +
          '<i class="s-late" data-w="' + (100 * x.overdue / t) + '"></i></div>' +
          '<span class="dnum">' + x.done + '/' + x.total + '</span></div>';
      }).join('') + '</section>' +
      '<section class="card"><div class="card-h"><h2>Overdue by DRI</h2></div>' +
      (topDri.length ? topDri.map(function (x) {
        return '<button class="rank" data-act="godri" data-name="' + esc(x.name) + '"><span class="rname">' + esc(x.name) + '</span>' +
          '<span class="rbar"><i data-w="' + (100 * x.n / maxDri) + '"></i></span><span class="rnum">' + x.n + '</span></button>';
      }).join('') : '<p class="muted">No DRI has an overdue item</p>') + '</section></div>' +
      '<section class="card"><div class="card-h"><h2>Needs attention</h2><span class="meta">' + attention.length + '</span></div>' +
      (attention.length ? attention.slice(0, 25).map(function (it) {
        return '<button class="list-row" data-act="open" data-id="' + it.id + '">' + dueTag(it) +
          '<span class="t">' + esc(it.v.topic) + '</span><span class="who">' + esc(it.v.dri || 'No DRI') + '</span>' +
          '<span class="dep">' + esc(it.dept) + '</span></button>';
      }).join('') : '<p class="muted">Nothing is overdue or due today</p>') + '</section>';
  }

  /* ================= tracker ================= */
  // The sheet's "Tracker" tab: how many items each person has in each status.
  // By DRI it is split per department (like the Sales / HQ blocks); by Central team DRI it is one table.
  function viewTracker() {
    var by = S.by === 'central' ? 'central' : 'dri', sts = statusOptions();
    var groups = by === 'central' ? [''] : visibleDeptList();
    function seg(val, label) {
      return '<button class="' + (by === val ? 'on' : '') + '" data-act="setby" data-by="' + val + '"' + (by === val ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' + label + '</button>';
    }
    var html = '<div class="head"><h1>Tracker</h1><span class="muted">Items per person and status</span><span class="sp"></span>' +
      '<div class="seg" role="group" aria-label="Count by">' + seg('dri', 'DRI') + seg('central', 'Central team DRI') + '</div></div>' +
      filterBar('');
    var any = false;
    groups.forEach(function (g) {
      var rows = Object.create(null), items = filtered().filter(function (it) { return !g || it.dept === g; });
      if (!items.length) return;
      any = true;
      var tot = { n: Object.create(null), overdue: 0, total: 0 };
      items.forEach(function (it) {
        var names = namesIn(it, by);
        if (!names.length) names = [''];
        var late = bucketOf(it) === 'overdue';
        names.forEach(function (n) {
          var k = C.personKey(n);
          var r = rows[k] || (rows[k] = { name: n, n: Object.create(null), overdue: 0, total: 0, open: 0 });
          r.n[it.v.status] = (r.n[it.v.status] || 0) + 1;
          r.total++;
          if (it.v.status !== S.cfg.doneStatus) r.open++;
          if (late) r.overdue++;
        });
        tot.n[it.v.status] = (tot.n[it.v.status] || 0) + 1;
        tot.total++;
        if (late) tot.overdue++;
      });
      var list = Object.keys(rows).map(function (k) { return rows[k]; }).sort(function (a, b) {
        if (!a.name !== !b.name) return a.name ? -1 : 1;
        return (b.open - a.open) || a.name.localeCompare(b.name);
      });
      function cell(r, s, n, hot) {
        if (!n) return '<td class="num zero">0</td>';
        var cls = 'num' + (hot ? ' hot' : '');
        if (!r || !r.name) return '<td class="' + cls + '">' + n + '</td>';
        return '<td class="' + cls + '"><button class="cellbtn" data-act="gocell" data-name="' + esc(r.name) + '" data-s="' + esc(s) + '" data-dept="' + esc(g) + '" aria-label="' +
          esc(r.name + ': ' + n + ' ' + (s === '_overdue' ? 'overdue' : s === '_all' ? 'items' : s)) + '">' + n + '</button></td>';
      }
      html += '<section class="card track"><div class="card-h"><h2>' + esc(g || 'All departments') + '</h2><span class="meta">' + items.length + ' items</span></div>' +
        '<div class="tablewrap"><table class="matrix"><thead><tr><th>' + (by === 'central' ? 'Central team DRI' : 'DRI') + '</th>' +
        sts.map(function (s) { return '<th class="num">' + stDot(s) + esc(s) + '</th>'; }).join('') + '<th class="num">Overdue</th><th class="num">Total</th></tr></thead><tbody>' +
        list.map(function (r) {
          return '<tr><td>' + (r.name ? esc(r.name) : '<span class="muted">Not set</span>') + '</td>' +
            sts.map(function (s, i) { return cell(r, s, r.n[s] || 0, i === 0); }).join('') +
            cell(r, '_overdue', r.overdue, true) + cell(r, '_all', r.total, false) + '</tr>';
        }).join('') + '</tbody><tfoot><tr><td>Total</td>' +
        sts.map(function (s) { return '<td class="num">' + (tot.n[s] || 0) + '</td>'; }).join('') +
        '<td class="num">' + tot.overdue + '</td><td class="num">' + tot.total + '</td></tr></tfoot></table></div></section>';
    });
    return html + (any ? '<p class="muted small table-note">Highlighted: items nobody has picked up yet, and overdue items. Select a number to see those items.</p>' : '<div class="card empty">No action items yet.</div>');
  }

  /* ================= filters ================= */
  // from / to: review date range. dueFrom / dueTo: ETA range. fx: dropdown fields (City, Business).
  function blankF(over) {
    var f = { q: '', status: '', dri: '', central: '', bucket: '', dept: '', from: '', to: '', dueFrom: '', dueTo: '', fx: {} };
    Object.keys(over || {}).forEach(function (k) { f[k] = over[k]; });
    return f;
  }
  // Keeps the filters already chosen, so drilling in from the Overview stays inside the same slice.
  function narrow(over) {
    var f = blankF({ dept: S.f.dept, from: S.f.from, to: S.f.to, dueFrom: S.f.dueFrom, dueTo: S.f.dueTo,
      dri: S.f.dri, central: S.f.central, status: S.f.status, fx: C.clone(S.f.fx) });
    Object.keys(over).forEach(function (k) { if (k !== 'dept' || over.dept) f[k] = over[k]; });
    return f;
  }
  // Dropdown filters for select fields (Business) and short text fields with few values (City).
  function facetValues(f) {
    if (f.type === 'select') return f.options;
    return uniq(S.items.map(function (it) { return String(it.v[f.key] || '').trim(); }).filter(Boolean)).sort();
  }
  function facetFields() {
    return S.cfg.fields.filter(function (f) {
      if (f.hidden || f.key === 'status') return false;
      if (f.type === 'select') return true;
      if (f.type !== 'text' || f.key === 'topic') return false;
      var n = facetValues(f).length;
      return n > 1 && n <= 40;
    });
  }
  function anyFilter() {
    var f = S.f;
    return !!(f.q || f.status || f.dri || f.central || f.bucket || f.dept || f.from || f.to || f.dueFrom || f.dueTo ||
      Object.keys(f.fx).some(function (k) { return f.fx[k]; }));
  }
  // A filter holds '' (any), one value, or a list of values when several are picked.
  function fv(x) { return Array.isArray(x) ? x : x ? [x] : []; }
  function fpack(list) { return !list.length ? '' : list.length === 1 ? list[0] : list; }
  function fkey(g, k) { return g === 'fx' ? S.f.fx[k] : S.f[k]; }
  function fset(g, k, val) { if (g === 'fx') S.f.fx[k] = val; else S.f[k] = val; }
  function optTag(val, label, cur) { return '<option value="' + esc(val) + '"' + (val === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; }
  // Everyone named in a person field, for the DRI and Central team DRI filters.
  function namesFor(key) {
    var seen = Object.create(null), out = [];
    S.items.forEach(function (it) {
      C.splitDRIs(it.v[key]).forEach(function (n) { var k = C.personKey(n); if (k && !seen[k]) { seen[k] = 1; out.push(n); } });
    });
    return out.sort(function (a, b) { return a.localeCompare(b); });
  }
  // A filter button that opens a list where several values can be ticked (see mfOpen).
  // opts: [[value, label]]. The options are kept in MF_OPTS so the open list can be redrawn.
  var MF_OPTS = Object.create(null);
  function mfButton(g, k, label, allLabel, opts) {
    var cur = fv(fkey(g, k)), id = g + ':' + k;
    MF_OPTS[id] = { label: label, all: allLabel, opts: opts };
    var names = cur.map(function (v) { var o = opts.filter(function (x) { return x[0] === v; })[0]; return o ? o[1] : v; });
    var text = !names.length ? allLabel : names.length === 1 ? names[0] : names[0] + ' +' + (names.length - 1);
    return '<button type="button" class="mf' + (names.length ? ' on' : '') + (SB && SB.mf === id ? ' open' : '') + '" data-act="mf" data-mf="' + esc(id) + '"' +
      ' aria-haspopup="listbox" aria-label="' + esc(label) + ': ' + esc(names.length ? names.join(', ') : allLabel) + '"' +
      (names.length > 1 ? ' title="' + esc(names.join(', ')) + '"' : '') + '><span>' + esc(text) + '</span></button>';
  }
  function personFilter(key) {
    var f = fieldOf(key);
    if (!f || f.hidden) return '';
    var names = namesFor(key), cur = fv(S.f[key]);
    cur.forEach(function (c) { if (!names.some(function (n) { return C.personKey(n) === c; })) names.push(c); });
    return mfButton('f', key, f.label, 'All ' + f.label, names.map(function (n) { return [C.personKey(n), n]; }));
  }
  function dateRange(key, fromK, toK) {
    var f = fieldOf(key);
    if (!f || f.hidden) return '';
    var a = S.f[fromK], b = S.f[toK], on = !!(a || b);
    return '<span class="drange' + (on ? ' on' : '') + '">' +
      '<button type="button" class="drange-btn" id="dr_' + fromK + '" data-act="dpick" data-label="' + esc(f.label) + '" data-from="' + fromK + '" data-to="' + toK + '"' +
      ' aria-haspopup="dialog" aria-expanded="false">' + icon('cal') + '<span class="drange-k">' + esc(f.label) + '</span>' +
      '<span class="drange-v">' + esc(rangeText(a, b)) + '</span></button>' +
      (on ? '<button type="button" class="drange-x" data-act="dclear" data-from="' + fromK + '" data-to="' + toK + '" aria-label="Clear ' + esc(f.label) + '" title="Clear">' + icon('close') + '</button>' : '') +
      '</span>';
  }
  function rangeText(a, b) {
    var year = String(S.today || C.todayISO()).slice(0, 4);
    var d = function (iso) { return iso.slice(0, 4) === year ? C.fmtShort(iso) : C.fmtLong(iso); };
    if (a && b) return a === b ? d(a) : d(a) + ' – ' + d(b);
    if (a) return 'From ' + d(a);
    if (b) return 'Until ' + d(b);
    return 'Any';
  }

  /* ================= date range picker =================
   * One calendar per filter. Press on a day and drag across to pick a range, or click the first
   * day and then the last. Clicking a day twice picks just that day. Arrow keys move between days,
   * Enter picks, Escape closes. The chosen range goes into S.f[from] / S.f[to] like before. */
  var DP = null; // {el, btn, from, to, month, anchor, hover, drag}
  var WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function dpToday() { return S.today || C.todayISO(); }
  function monthOf(iso) { return iso.slice(0, 7) + '-01'; }
  function shiftMonth(first, n) {
    var y = +first.slice(0, 4), m = +first.slice(5, 7) - 1 + n;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + String(m + 1).padStart(2, '0') + '-01';
  }
  function openPicker(btn) {
    if (DP && DP.btn === btn) return closePicker(true);
    closePicker(false);
    var from = btn.getAttribute('data-from'), to = btn.getAttribute('data-to');
    var a = S.f[from] || '', b = S.f[to] || '';
    var el = document.createElement('div');
    el.className = 'dp';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', btn.getAttribute('data-label') + ': pick a date range');
    document.body.appendChild(el);
    DP = { el: el, btn: btn, from: from, to: to, a: a, b: b, month: monthOf(a || b || dpToday()), anchor: '', hover: '', drag: false, label: btn.getAttribute('data-label') };
    btn.setAttribute('aria-expanded', 'true');
    drawPicker();
    placePicker();
    var focus = $('.dp-day[data-d="' + (a || dpToday()) + '"]', el) || $('.dp-day:not(.out)', el);
    if (focus) focus.focus({ preventScroll: true });
    el.addEventListener('pointerdown', dpDown);
    el.addEventListener('pointermove', dpMove);
    el.addEventListener('pointerup', dpUp);
    el.addEventListener('pointercancel', dpUp);
    el.addEventListener('click', dpClick);
    el.addEventListener('keydown', dpKey);
  }
  function closePicker(returnFocus) {
    if (!DP) return;
    var d = DP; DP = null;
    d.btn.setAttribute('aria-expanded', 'false');
    if (returnFocus && d.btn.isConnected) d.btn.focus();
    if (calm()) { d.el.remove(); return; }
    d.el.classList.add('closing');
    setTimeout(function () { d.el.remove(); }, 120);
  }
  function placePicker() {
    if (!DP) return;
    var r = DP.btn.getBoundingClientRect(), el = DP.el, w = el.offsetWidth, h = el.offsetHeight;
    var left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    var below = r.bottom + 6, above = r.top - h - 6;
    // Below the button if it fits, else above, else as low as the window allows.
    var top = below + h <= window.innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, window.innerHeight - h - 8);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.classList.toggle('up', top < r.top);
  }
  // The range shown: the one being picked (anchor to hover) or the one already set.
  function shownRange() {
    if (DP.anchor) {
      var h = DP.hover || DP.anchor;
      return DP.anchor <= h ? [DP.anchor, h] : [h, DP.anchor];
    }
    return [DP.a || DP.b, DP.b || DP.a];
  }
  function drawPicker() {
    var first = DP.month, today = dpToday();
    var dow = (new Date(first + 'T00:00:00Z').getUTCDay() + 6) % 7;
    var start = C.addDays(first, -dow), html = '';
    html += '<div class="dp-head"><button type="button" class="iconbtn" data-dp="prev" aria-label="Previous month">' + icon('prev') + '</button>' +
      '<b aria-live="polite">' + MONTH_NAMES[+first.slice(5, 7) - 1] + ' ' + first.slice(0, 4) + '</b>' +
      '<button type="button" class="iconbtn" data-dp="next" aria-label="Next month">' + icon('next') + '</button></div>' +
      '<div class="dp-grid" role="grid">' + WEEK.map(function (w) { return '<span class="dp-wd">' + w + '</span>'; }).join('');
    for (var i = 0; i < 42; i++) {
      var d = C.addDays(start, i);
      html += '<button type="button" class="dp-day' + (d.slice(0, 7) !== first.slice(0, 7) ? ' out' : '') + (d === today ? ' today' : '') +
        '" data-d="' + d + '" tabindex="-1" aria-label="' + C.fmtLong(d) + '"><span>' + (+d.slice(8, 10)) + '</span></button>';
    }
    html += '</div><div class="dp-foot">' +
      [['week', 'This week'], ['7', 'Last 7 days'], ['month', 'This month'], ['next7', 'Next 7 days']].map(function (p) {
        return '<button type="button" class="chip" data-dp="' + p[0] + '">' + p[1] + '</button>';
      }).join('') + '</div><p class="dp-hint">Drag across days, or click the first and last day.</p>';
    DP.el.innerHTML = html;
    paintPicker();
  }
  // Only classes change while dragging, so the grid never re-renders under the pointer.
  function paintPicker() {
    var r = shownRange(), a = r[0], b = r[1], picking = !!DP.anchor;
    $$('.dp-day', DP.el).forEach(function (el) {
      var d = el.getAttribute('data-d'), inside = a && b && d >= a && d <= b;
      el.classList.toggle('in', !!inside);
      el.classList.toggle('start', d === a);
      el.classList.toggle('end', d === b);
      el.classList.toggle('picking', picking);
      el.setAttribute('aria-selected', inside ? 'true' : 'false');
    });
    var dw = $('.dp-day:not(.out)', DP.el);
    $$('.dp-day', DP.el).forEach(function (el) { el.tabIndex = -1; });
    var f = $('.dp-day[data-d="' + (DP.hover || a || dpToday()) + '"]', DP.el) || dw;
    if (f) f.tabIndex = 0;
  }
  function dayAt(e) {
    var t = document.elementFromPoint(e.clientX, e.clientY);
    return t && t.closest && t.closest('.dp-day');
  }
  // Press: the first day starts a pick, or a pick already waiting for its last day ends here.
  function dpDown(e) {
    var day = e.target.closest('.dp-day');
    if (!day || e.button > 0) return;
    e.preventDefault(); // no text selection while dragging
    var d = day.getAttribute('data-d');
    if (DP.anchor && !DP.drag) return commitPicker(DP.anchor, d); // click-click: this is the last day
    DP.anchor = d; DP.hover = d; DP.drag = true; DP.moved = false;
    try { DP.el.setPointerCapture(e.pointerId); } catch (x) { /* older browsers */ }
    paintPicker();
  }
  function dpMove(e) {
    if (!DP || !DP.anchor) return;
    var day = DP.drag ? dayAt(e) : e.target.closest('.dp-day');
    if (!day || !DP.el.contains(day)) return;
    var d = day.getAttribute('data-d');
    if (d === DP.hover) return;
    DP.hover = d;
    if (DP.drag && d !== DP.anchor) DP.moved = true;
    paintPicker();
  }
  // Release: after a drag the range is done; after a plain click wait for the last day.
  function dpUp() {
    if (!DP || !DP.drag) return;
    DP.drag = false;
    if (DP.moved) return commitPicker(DP.anchor, DP.hover);
    if (DP.anchor.slice(0, 7) !== DP.month.slice(0, 7)) { DP.month = monthOf(DP.anchor); drawPicker(); }
  }
  function dpClick(e) {
    var b = DP && e.target.closest('[data-dp]');
    if (b) dpAction(b.getAttribute('data-dp'));
  }
  function dpAction(what) {
    var t = dpToday(), dow = (new Date(t + 'T00:00:00Z').getUTCDay() + 6) % 7;
    if (what === 'prev' || what === 'next') { DP.month = shiftMonth(DP.month, what === 'prev' ? -1 : 1); drawPicker(); return; }
    if (what === 'week') return commitPicker(C.addDays(t, -dow), C.addDays(t, 6 - dow));
    if (what === '7') return commitPicker(C.addDays(t, -6), t);
    if (what === 'next7') return commitPicker(t, C.addDays(t, 6));
    if (what === 'month') { var f = monthOf(t); return commitPicker(f, C.addDays(shiftMonth(f, 1), -1)); }
  }
  function dpKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); return closePicker(true); }
    var day = e.target.closest && e.target.closest('.dp-day');
    var step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (day && step) {
      e.preventDefault();
      var d = C.addDays(day.getAttribute('data-d'), step);
      if (d.slice(0, 7) !== DP.month.slice(0, 7)) { DP.month = monthOf(d); drawPicker(); }
      if (DP.anchor) { DP.hover = d; paintPicker(); }
      var next = $('.dp-day[data-d="' + d + '"]', DP.el);
      if (next) { $$('.dp-day', DP.el).forEach(function (x) { x.tabIndex = -1; }); next.tabIndex = 0; next.focus(); }
    } else if (day && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      var dd = day.getAttribute('data-d');
      if (!DP.anchor) { DP.anchor = dd; DP.hover = dd; paintPicker(); } else commitPicker(DP.anchor, dd);
    }
  }
  function commitPicker(x, y) {
    var a = x <= y ? x : y, b = x <= y ? y : x;
    S.f[DP.from] = a; S.f[DP.to] = b;
    var id = DP.btn.id;
    closePicker(false);
    render();
    var again = document.getElementById(id);
    if (again) again.focus();
  }
  document.addEventListener('pointerdown', function (e) {
    if (DP && !DP.el.contains(e.target) && !DP.btn.contains(e.target)) closePicker(false);
  }, true);
  document.addEventListener('keydown', function (e) { if (DP && e.key === 'Escape') closePicker(true); });
  window.addEventListener('resize', function () { placePicker(); });
  window.addEventListener('scroll', function () { placePicker(); }, true);
  // The same filters on every page: Department, City, Business, DRI, Central team DRI, Status,
  // Review date range and ETA range. `extra` adds page-specific controls in front.
  function filterBar(extra) {
    var depts = visibleDeptList();
    var html = (extra || '') +
      (depts.length > 1 ? mfButton('f', 'dept', 'Department', 'All departments', depts.map(function (d) { return [d, d]; })) : '') +
      facetFields().map(function (f) {
        return mfButton('fx', f.key, f.label, 'All ' + f.label.toLowerCase(), facetValues(f).map(function (v) { return [v, v]; }));
      }).join('') +
      personFilter('dri') + personFilter('central') +
      mfButton('f', 'status', 'Status', 'All statuses', statusOptions().map(function (s) { return [s, s]; })) +
      dateRange('created', 'from', 'to') + dateRange('due', 'dueFrom', 'dueTo');
    if (S.f.bucket && S.view !== 'items') html += '<span class="chip on">' + esc(S.f.bucket === 'open' ? 'All open' : C.BUCKET_LABELS[S.f.bucket]) + '</span>';
    if (S.f.q && S.view !== 'items') html += '<span class="chip on">Search: ' + esc(S.f.q) + '</span>';
    if (anyFilter()) html += '<button class="btn" data-act="clearf">Clear</button>';
    return '<div class="filters">' + html + '</div>';
  }

  /* ================= all items ================= */
  function filtered() {
    var f = S.f, q = f.q.trim().toLowerCase();
    return S.items.filter(function (it) {
      if (f.dept && fv(f.dept).indexOf(it.dept) === -1) return false;
      if (f.from && !(it.v.created >= f.from)) return false;
      if (f.to && !(it.v.created <= f.to)) return false;
      if (f.dueFrom && !(it.v.due >= f.dueFrom)) return false;
      if (f.dueTo && !(it.v.due <= f.dueTo)) return false;
      for (var k in f.fx) if (f.fx[k] && fv(f.fx[k]).indexOf(String(it.v[k] || '').trim()) === -1) return false;
      if (f.status && fv(f.status).indexOf(it.v.status) === -1) return false;
      if (f.bucket) {
        var b = bucketOf(it);
        if (f.bucket === 'open' ? b === 'done' : b !== f.bucket) return false;
      }
      if (f.dri && !C.splitDRIs(it.v.dri).some(function (n) { return fv(f.dri).indexOf(C.personKey(n)) !== -1; })) return false;
      if (f.central && !C.splitDRIs(it.v.central).some(function (n) { return fv(f.central).indexOf(C.personKey(n)) !== -1; })) return false;
      if (q) {
        var hay = (it.dept + ' ' + S.cfg.fields.map(function (fl) { return fmtVal(fl, it.v[fl.key]); }).join(' ') + ' ' + lastNote(it)).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }
  function sortVal(it, key) {
    if (key === 'dept') return it.dept.toLowerCase();
    if (key === 'bucket') return C.BUCKETS.indexOf(bucketOf(it));
    if (key === 'status') return statusOptions().indexOf(it.v.status);
    var v = it.v[key];
    if (Array.isArray(v)) v = v.join(', ');
    if (v == null || v === '') return null;
    return typeof v === 'number' ? v : String(v).toLowerCase();
  }
  function sorted(list) {
    var k = S.sort.key, dir = S.sort.dir;
    return list.slice().sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return ((x < y ? -1 : x > y ? 1 : 0) * dir) || (a.v.due || '9999').localeCompare(b.v.due || '9999');
    });
  }
  function groupKeys(it, g) {
    if (g === 'dept') return [it.dept];
    if (g === 'bucket') return [C.BUCKET_LABELS[bucketOf(it)]];
    var f = fieldOf(g); if (!f) return [''];
    var v = it.v[g];
    if (f.type === 'person') { var n = C.splitDRIs(v); return n.length ? n : ['(none)']; }
    if (f.type === 'tags') return v && v.length ? v : ['(none)'];
    if (f.type === 'date') return [v ? C.fmtLong(v) : '(no date)'];
    return [v || '(none)'];
  }

  function viewItems() {
    var u = S.user, list = sorted(filtered()), canBulk = C.canEditAny(u);
    var fields = shownFields();
    var selIds = Object.keys(S.sel);
    var groupable = [['', 'No grouping'], ['dept', 'Department'], ['bucket', 'Due bucket']].concat(
      S.cfg.fields.filter(function (f) { return ['select', 'person', 'tags', 'date'].indexOf(f.type) !== -1; })
        .map(function (f) { return [f.key, f.label]; }));

    function opt(val, label, cur) { return '<option value="' + esc(val) + '"' + (val === cur ? ' selected' : '') + '>' + esc(label) + '</option>'; }
    var html = '<div class="head"><h1>All items</h1><span class="muted">' + list.length + ' of ' + S.items.length + '</span><span class="sp"></span>' +
      (canBulk ? '<button class="btn primary" data-act="new">' + icon('plus') + 'Add item</button>' : '') +
      '<button class="btn" data-act="csv">' + icon('copy') + 'Copy as CSV</button></div>' +
      filterBar('<input type="search" id="q" placeholder="Search" value="' + esc(S.f.q) + '" data-on-input="filter" data-k="q">' +
        '<select data-on-change="filter" data-k="bucket" aria-label="Due">' + opt('', 'Any due state', S.f.bucket) + opt('open', 'All open', S.f.bucket) +
        C.BUCKETS.map(function (b) { return opt(b, C.BUCKET_LABELS[b], S.f.bucket); }).join('') + '</select>' +
        '<select data-on-change="group" aria-label="Group">' + groupable.map(function (g) { return opt(g[0], g[0] ? 'Group: ' + g[1] : g[1], S.group); }).join('') + '</select>');

    if (canBulk && selIds.length) {
      html += '<div class="bulkbar"><b>' + selIds.length + ' selected</b>' +
        '<select data-on-change="bulkstatus"><option value="">Set status…</option>' + statusOptions().map(function (s) { return opt(s, s, ''); }).join('') + '</select>' +
        '<select data-on-change="bulkdept"><option value="">Move to…</option>' + editableDepts().map(function (d) { return opt(d, d, ''); }).join('') + '</select>' +
        '<button class="btn sm danger" data-act="bulkdel">Delete</button><button class="btn sm" data-act="selnone">Clear selection</button></div>';
    }

    if (!list.length) return html + '<div class="card empty">' + (S.items.length ? 'No items match these filters.' : 'No action items yet.' + (canBulk ? ' Add one, or use Bulk upload.' : '')) + '</div>';

    var cols = (canBulk ? 1 : 0) + 3 + fields.length;
    function th(key, label) {
      var arrow = S.sort.key === key ? icon(S.sort.dir > 0 ? 'up' : 'down') : '';
      return '<th data-act="sort" data-k="' + esc(key) + '">' + '<span class="th">' + esc(label) + arrow + '</span>' + '</th>';
    }
    html += '<div class="tablewrap"><table><thead><tr>' +
      (canBulk ? '<th><input type="checkbox" data-on-change="selall"' + (list.every(function (i) { return S.sel[i.id]; }) ? ' checked' : '') + ' aria-label="Select all"></th>' : '') +
      th('bucket', 'Due') + th('dept', 'Department') + fields.map(function (f) { return th(f.key, f.label); }).join('') +
      '<th>Latest note</th></tr></thead><tbody>';

    function row(it) {
      var cells = fields.map(function (f) {
        var val = it.v[f.key];
        if (f.key === 'topic') return '<td class="topic"><span class="lnk" data-act="open" data-id="' + it.id + '">' + esc(val) + '</span></td>';
        if (f.key === 'status') {
          return '<td>' + (C.canUpdateStatusAtAll(S.user) ? '<button class="spill ' + stCls(val) + '" data-act="status" data-id="' + it.id + '" title="Change status">' + esc(val) + '</button>' : '<span class="spill ' + stCls(val) + '">' + esc(val) + '</span>') + '</td>';
        }
        return '<td>' + esc(fmtVal(f, val)) + '</td>';
      }).join('');
      return '<tr>' + (canBulk ? '<td>' + (C.canEditDept(u, it.dept) ? '<input type="checkbox" data-on-change="sel" data-id="' + it.id + '"' + (S.sel[it.id] ? ' checked' : '') + '>' : '') + '</td>' : '') +
        '<td>' + dueTag(it) + '</td><td>' + esc(it.dept) + '</td>' + cells + '<td><div class="note">' + esc(lastNote(it).slice(0, 140)) + '</div></td></tr>';
    }

    if (S.group) {
      var groups = Object.create(null), order = [];
      list.forEach(function (it) {
        groupKeys(it, S.group).forEach(function (k) {
          if (!groups[k]) { groups[k] = []; order.push(k); }
          groups[k].push(it);
        });
      });
      if (S.group === 'bucket') order.sort(function (a, b) {
        return C.BUCKETS.map(function (x) { return C.BUCKET_LABELS[x]; }).indexOf(a) - C.BUCKETS.map(function (x) { return C.BUCKET_LABELS[x]; }).indexOf(b);
      });
      else if (fieldOf(S.group) && fieldOf(S.group).type === 'select') order.sort(function (a, b) { return fieldOf(S.group).options.indexOf(a) - fieldOf(S.group).options.indexOf(b); });
      else order.sort();
      order.forEach(function (k) {
        html += '<tr class="grp"><td colspan="' + cols + '">' + esc(k) + ' <span class="muted">(' + groups[k].length + ')</span></td></tr>' + groups[k].map(row).join('');
      });
    } else {
      html += list.map(row).join('');
    }
    return html + '</tbody></table></div>';
  }

  function csvFor(list) {
    var fields = S.cfg.fields;
    // A cell starting with = + - @ would run as a formula in Excel, so it gets a leading quote.
    function q(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v) && isNaN(v)) v = "'" + v; return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var lines = [['Department'].concat(fields.map(function (f) { return f.label; }), ['Due bucket', 'Latest note']).map(q).join(',')];
    list.forEach(function (it) {
      lines.push([it.dept].concat(fields.map(function (f) {
        var v = it.v[f.key]; return Array.isArray(v) ? v.join(', ') : (v == null ? '' : v);
      }), [C.BUCKET_LABELS[bucketOf(it)], lastNote(it)]).map(q).join(','));
    });
    return lines.join('\n');
  }

  /* ================= board ================= */
  function viewBoard() {
    var list = filtered();
    var html = '<div class="head"><h1>Board</h1><span class="muted">Drag a card to change its status</span><span class="sp"></span>' +
      (C.canEditAny(S.user) ? '<button class="btn primary" data-act="new">' + icon('plus') + 'Add item</button>' : '') + '</div>' + filterBar('') + '<div class="board">';
    statusOptions().forEach(function (s) {
      var col = list.filter(function (it) { return it.v.status === s; })
        .sort(function (a, b) { return (a.v.due || '9999').localeCompare(b.v.due || '9999'); });
      html += '<div class="col ' + stCls(s) + '" data-drop="' + esc(s) + '"><h3><span>' + stDot(s) + esc(s) + '</span><span class="muted">' + col.length + '</span></h3>' +
        col.map(function (it) {
          var drag = C.canEditDept(S.user, it.dept) || S.user.role === 'edit';
          return '<div class="kcard" data-act="open" data-id="' + it.id + '"' + (drag ? ' draggable="true"' : '') + '>' + esc(it.v.topic) +
            '<div class="meta"><span>' + esc(it.dept) + '</span>' + (it.v.f_business ? '<span class="kbiz">' + esc(it.v.f_business) + '</span>' : '') +
            '<span>' + esc(it.v.dri || 'No DRI') + '</span>' +
            (it.v.due ? dueTag(it) + '<span>' + esc(C.fmtShort(it.v.due)) + '</span>' : '') + '</div></div>';
        }).join('') + '</div>';
    });
    return html + '</div>';
  }

  /* ================= by DRI ================= */
  function viewDRI() {
    var by = S.by === 'central' ? 'central' : 'dri';
    var list = C.buildReminders(filtered(), S.cfg, S.today, by).filter(function (r) { return C.openCount(r); });
    function seg(val, label) {
      return '<button class="' + (by === val ? 'on' : '') + '" data-act="setby" data-by="' + val + '" aria-pressed="' + (by === val) + '">' + label + '</button>';
    }
    var html = '<div class="head"><h1>By DRI</h1><span class="muted">' + list.length + ' people with open items</span><span class="sp"></span>' +
      '<div class="seg" role="group" aria-label="Group by">' + seg('dri', 'DRI') + seg('central', 'Central team DRI') + '</div></div>' + filterBar('');
    if (!list.length) return html + '<div class="card empty">No open items.</div>';
    return html + '<div class="cards">' + list.map(function (r) {
      var all = r.overdue.concat(r.today, r.soon, r.later, r.nodate, r.ongoing);
      return '<div class="card"><div class="row"><h3>' + esc(r.name) + '</h3><span class="sp"></span>' +
        (r.overdue.length ? '<span class="due due-overdue"><i></i>' + r.overdue.length + ' overdue</span>' : '') +
        '<span class="meta">' + all.length + ' open</span></div>' +
        all.map(function (it) {
          return '<div class="list-row" data-act="open" data-id="' + it.id + '">' + dueTag(it) + '<span class="t">' + esc(it.v.topic) +
            ' <span class="muted small">· ' + esc(it.dept) + (by === 'central' && it.v.dri ? ' · ' + esc(it.v.dri) : '') + '</span></span><span class="small muted">' + esc(C.fmtShort(it.v.due)) + '</span></div>';
        }).join('') + '</div>';
    }).join('') + '</div>';
  }

  /* ================= item editor ================= */
  // DRI and Central team DRI: pick people from the user list. Several are allowed; each shows
  // as a chip. A name typed earlier ("Vaibhav") becomes the full user name when it matches one.
  function personPicker(f, v) {
    var pool = (S.userNames || []).map(function (n) { return { name: n }; });
    var seen = Object.create(null), chosen = [];
    C.splitDRIs(v).forEach(function (n) {
      var m = C.matchPerson(n, pool), k;
      n = m ? m.name : n;
      k = C.personKey(n);
      if (!seen[k]) { seen[k] = 1; chosen.push(n); }
    });
    return '<div class="pick" data-pick="' + esc(f.key) + '">' + pickInner(f, chosen) + '</div>';
  }
  function pickInner(f, chosen) {
    var keys = chosen.map(C.personKey);
    var left = (S.userNames || []).filter(function (n) { return keys.indexOf(C.personKey(n)) === -1; });
    return '<input type="hidden" name="v_' + esc(f.key) + '" value="' + esc(chosen.join(', ')) + '">' +
      chosen.map(function (n) {
        return '<span class="pchip">' + esc(n) + '<button type="button" class="pchip-x" data-act="pickdel" data-name="' + esc(n) +
          '" aria-label="Remove ' + esc(n) + '">×</button></span>';
      }).join('') +
      (left.length || !chosen.length ? '<select data-on-change="pickadd" aria-label="' + esc(f.label) + '"' + (f.required && !chosen.length ? ' required' : '') + '>' +
        '<option value="">' + (chosen.length ? 'Add another…' : left.length ? 'Choose a person…' : 'Nobody added yet') + '</option>' +
        left.map(function (n) { return '<option>' + esc(n) + '</option>'; }).join('') + '</select>' : '');
  }
  function redrawPick(box, chosen, focus) {
    var f = S.cfg.fields.filter(function (x) { return x.key === box.getAttribute('data-pick'); })[0];
    if (!f) return;
    box.innerHTML = pickInner(f, chosen);
    var sel = $('select', box);
    if (focus && sel) sel.focus();
  }
  function pickValues(box) { return C.splitDRIs($('input[type=hidden]', box).value); }

  function fieldInput(f, val) {
    var name = 'v_' + f.key, v = val == null ? '' : val, req = f.required ? ' required' : '';
    switch (f.type) {
      case 'longtext': return '<textarea name="' + name + '" rows="3"' + req + '>' + esc(v) + '</textarea>';
      case 'date': return '<input type="date" name="' + name + '" value="' + esc(v) + '"' + req + '>';
      case 'number': return '<input type="number" step="any" name="' + name + '" value="' + esc(v) + '"' + req + '>';
      case 'select':
        // Keep a value whose option was since removed, so editing doesn't silently drop it.
        var opts = f.options.slice();
        if (v && opts.indexOf(v) === -1 && f.key !== 'status') opts.unshift(v);
        return '<select name="' + name + '"' + req + '>' + (f.key === 'status' ? '' : '<option value="">' + (f.required ? 'Choose…' : '') + '</option>') +
          opts.map(function (o) { return '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select>';
      case 'tags': return '<input type="text" name="' + name + '" value="' + esc(Array.isArray(v) ? v.join(', ') : v) + '" placeholder="comma, separated" list="dl_' + f.key + '"' + req + '>' +
        '<datalist id="dl_' + f.key + '">' + uniq([].concat.apply([], S.items.map(function (i) { return i.v[f.key] || []; }))).map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>';
      case 'person': return personPicker(f, v);
      default: return '<input type="text" name="' + name + '" value="' + esc(v) + '"' + (f.key === 'topic' ? ' required maxlength="1000"' : ' maxlength="500"' + req) + '>';
    }
  }
  function history(it) {
    if (!it || !(it.notes || []).length) return '';
    return '<h3>Updates</h3><div class="hist">' + it.notes.map(function (n) {
      return '<div><b>' + esc(n.byName || 'Someone') + '</b> <span class="muted small">' + esc(fmtTime(n.at)) + (n.via === 'email' ? ' · email reply' : '') + '</span>' +
        (n.status ? ' → <span class="badge">' + esc(n.status) + '</span>' : '') + (n.text ? '<br>' + esc(n.text) : '') + '</div>';
    }).join('') + '</div>';
  }
  function noteBox(required) {
    return '<label class="f"><span>Status note' + (required ? '' : ' (optional)') + ' · <span data-wc>0</span>/500 words</span>' +
      '<textarea name="note" rows="3" data-on-input="wc"></textarea></label>';
  }

  // Edit users change the Notes field from the item view, without the full editor.
  function openNotes(id) {
    var it = itemById(id), f = fieldOf('f_notes');
    if (!it || !f) return;
    openModal('<form data-form="notes" data-id="' + esc(it.id) + '"><h2>' + esc(f.label) + '</h2><p class="muted small">' + esc(it.v.topic) + '</p>' +
      '<label class="f"><span>' + esc(f.label) + '</span><textarea name="text" rows="6" maxlength="5000">' + esc(it.v.f_notes || '') + '</textarea></label>' +
      '<div class="err"></div><div class="foot"><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
    var ta = $('#modal-root textarea[name="text"]');
    if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
  }
  function saveNotesForm(form) {
    if (form.busy) return;
    form.busy = true;
    api('PATCH', '/items/' + encodeURIComponent(form.getAttribute('data-id')) + '/notes', { text: form.text.value })
      .then(function () { closeModal(); toast('Notes saved'); return refresh(); })
      .catch(function (e) { form.busy = false; $('.err', form).textContent = e.message; });
  }

  function openItem(id) {
    var it = itemById(id);
    if (!it) return;
    if (C.canEditDept(S.user, it.dept)) return openEditor(it);
    // read-only view
    openModal('<h2>' + esc(it.v.topic) + '</h2><p><span class="badge">' + esc(it.dept) + '</span> ' + dueTag(it) + '</p>' +
      '<table>' + shownFields().map(function (f) {
        return '<tr><th>' + esc(f.label) + '</th><td>' + esc(fmtVal(f, it.v[f.key])) + '</td></tr>';
      }).join('') + '</table>' + history(it) +
      '<div class="foot">' + (C.canEditNotes(S.user, it.dept) && fieldOf('f_notes') ? '<button class="btn" data-act="editnotes" data-id="' + it.id + '">' + icon('edit') + 'Edit notes</button>' : '') +
      (C.canUpdateStatusAtAll(S.user) ? '<button class="btn primary" data-act="status" data-id="' + it.id + '">Update status</button>' : '') +
      '<button class="btn" data-act="close">Close</button></div>');
  }

  // The last new item's fields, all but the topic, so the next new item starts from them: in a
  // meeting each task usually shares the department, DRI, dates and so on. Kept for this tab only.
  var LAST_NEW = 'tracker.lastNew';
  function lastNew() {
    try { var x = JSON.parse(sessionStorage.getItem(LAST_NEW) || 'null'); return x && x.v ? x : null; } catch (e) { return null; }
  }
  function rememberNew(dept, v) {
    var keep = {};
    Object.keys(v).forEach(function (k) { if (k !== 'topic' && k !== 'f_assigned') keep[k] = v[k]; });
    try { sessionStorage.setItem(LAST_NEW, JSON.stringify({ dept: dept, v: keep })); } catch (e) { /* storage off: no pre-fill */ }
  }
  function forgetNew() { try { sessionStorage.removeItem(LAST_NEW); } catch (e) { /* nothing to forget */ } }

  function openEditor(it) {
    var depts = editableDepts();
    if (!depts.length) return toast('You have no departments you can edit');
    var etaDays = S.cfg.defaultEtaDays == null ? 7 : S.cfg.defaultEtaDays;
    var last = it ? null : lastNew();
    // A new task starts from the last one added, or else with today's review date and an ETA
    // a week out (Setup → Default ETA).
    var v = it ? it.v : last ? Object.assign({}, last.v, { topic: '' })
      : { created: S.today, status: statusOptions()[0], due: etaDays > 0 ? C.addDays(S.today, etaDays) : '' };
    var dept = it ? it.dept : last && depts.indexOf(last.dept) !== -1 ? last.dept
      : (fv(S.f.dept).length === 1 && depts.indexOf(fv(S.f.dept)[0]) !== -1 ? fv(S.f.dept)[0] : depts[0]);
    var fields = S.cfg.fields.filter(function (f) { return !f.hidden || f.key === 'topic'; });
    function label(f) { return esc(f.label) + (f.required ? ' <i class="req" aria-hidden="true">*</i>' : ''); }
    openModal('<form data-form="item" data-id="' + (it ? it.id : '') + '"><h2>' + (it ? 'Edit item' : 'New action item') + '</h2>' +
      (last ? '<p class="prefill">' + icon('copy') + '<span>Filled in from your last item. Only the topic is new.</span>' +
        '<button type="button" class="linkbtn" data-act="freshnew">Start blank</button></p>' : '') +
      '<div class="fgrid"><label class="f"><span>Department <i class="req" aria-hidden="true">*</i></span><select name="dept">' + depts.map(function (d) {
        return '<option' + (d === dept ? ' selected' : '') + '>' + esc(d) + '</option>';
      }).join('') + '</select></label>' +
      fields.map(function (f) {
        var cls = 'f' + (f.key === 'topic' ? ' full first' : f.type === 'longtext' ? ' full' : '');
        // Assigned by is set by the server: whoever adds the task.
        if (f.key === 'f_assigned') {
          return '<div class="' + cls + '"><span>' + esc(f.label) + '</span><div class="fixed">' + esc(it ? (v.f_assigned || 'Not recorded') : S.user.name) + '</div></div>';
        }
        // A person picker holds buttons, so it can't sit inside a <label> (a click would hit the first button).
        if (f.type === 'person') return '<div class="' + cls + '"><span>' + label(f) + '</span>' + fieldInput(f, v[f.key]) + '</div>';
        return '<label class="' + cls + '"><span>' + label(f) + '</span>' + fieldInput(f, v[f.key]) + '</label>';
      }).join('') + '</div>' +
      noteBox(false) + '<div class="err"></div>' + history(it) +
      '<div class="foot">' + (it ? '<button class="btn danger" type="button" data-act="delitem" data-id="' + it.id + '">Delete</button><span class="sp"></span>' : '') +
      '<button class="btn" type="button" data-act="close">Cancel</button>' +
      // For a new item, "Save and add another" comes first, so Enter in a field saves and opens the next one.
      (it ? '' : '<button class="btn" type="submit" data-again>' + icon('plus') + 'Save and add another</button>') +
      '<button class="btn primary" type="submit">Save</button></div></form>', true);
    // The topic is the one field that changes between tasks, so start there.
    var topic = $('#modal-root [name="v_topic"]');
    if (topic && !it) topic.focus();
  }

  function readFormValues(form) {
    var v = {};
    S.cfg.fields.forEach(function (f) {
      var el = form.elements['v_' + f.key];
      if (!el) return;
      var val = el.value.trim();
      if (f.type === 'tags') v[f.key] = val ? val.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];
      else if (f.type === 'number') v[f.key] = val === '' ? '' : Number(val);
      else v[f.key] = val;
    });
    return v;
  }

  function saveItemForm(form, e) {
    var err = $('.err', form), id = form.getAttribute('data-id');
    // Enter in a field counts as the first submit button, as browsers do.
    var by = (e && e.submitter) || $('button[type=submit]', form);
    var again = !id && !!(by && by.hasAttribute('data-again'));
    var note = form.note.value.trim();
    if (C.countWords(note) > 500) { err.textContent = 'Notes are limited to 500 words'; return; }
    if (form.busy) return; // a double press must not add the task twice
    form.busy = true;
    var body = { dept: form.dept.value, v: readFormValues(form), note: note };
    var p = id ? api('PUT', '/items/' + id, body) : api('POST', '/items', body);
    p.then(function (d) {
      flashId = id || (d && d.item && d.item.id);
      if (!id) rememberNew(body.dept, body.v);
      if (again) { openEditor(null); toast('Item added. Next one is ready.'); }
      else { closeModal(); toast(id ? 'Saved' : 'Item added'); }
      return refresh();
    }).catch(function (x) { form.busy = false; err.textContent = x.message; });
  }

  function openStatus(id, preset) {
    var it = itemById(id);
    if (!it) return;
    var opts = statusOptions().filter(function (s) { return C.canSetStatus(S.user, it.dept, s, S.cfg); });
    if (!opts.length) return toast('You cannot change the status of this item');
    var cur = preset || it.v.status;
    var mustNote = S.user.role === 'edit';
    openModal('<form data-form="status" data-id="' + it.id + '"><h2>Update status</h2><p>' + esc(it.v.topic) +
      ' <span class="muted small">· ' + esc(it.dept) + '</span></p>' +
      '<label class="f"><span>Status</span><select name="status">' + opts.map(function (s) {
        return '<option' + (s === cur ? ' selected' : '') + '>' + esc(s) + '</option>';
      }).join('') + '</select></label>' +
      noteBox(false) + (mustNote ? '<p class="muted small">A note is required when marking an item ' + esc(S.cfg.doneStatus) + '.</p>' : '') +
      '<div class="err"></div>' + history(it) +
      '<div class="foot"><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
  }

  function saveStatusForm(form) {
    var err = $('.err', form), status = form.status.value, note = form.note.value.trim();
    if (C.countWords(note) > 500) { err.textContent = 'Notes are limited to 500 words'; return; }
    if (S.user.role === 'edit' && status === S.cfg.doneStatus && !note) { err.textContent = 'Add a note when marking an item ' + S.cfg.doneStatus; return; }
    api('PATCH', '/items/' + form.getAttribute('data-id') + '/status', { status: status, note: note })
      .then(function () { flashId = form.getAttribute('data-id'); closeModal(); toast('Status updated'); return refresh(); })
      .catch(function (e) { err.textContent = e.message; });
  }

  /* ================= reminders ================= */
  // The current schedule in words, from Setup.
  function reminderSummary() {
    var c = S.cfg, rules = c.taskMails || [], dg = c.digest || { on: false, days: [] };
    var hour = hourLabel(c.mailHour == null ? 9 : c.mailHour);
    var digest = dg.on && dg.days.length
      ? 'Every ' + dg.days.map(function (d) { return DAY_NAMES[d]; }).join(', ') + ' at ' + hour + ', each DRI gets one email per Not picked item. Picked, Blocked, Deprioritised and Finished items get no emails.'
      : 'The daily digest is off.';
    var task = rules.length
      ? 'Each task also emails its DRI ' + rules.map(C.mailRuleText).join('; ') + ' (ETA emails from ' + hour + ').'
      : 'Tasks send no emails of their own.';
    return '<p class="muted small">' + esc(digest + ' ' + task + ' Replies to task emails become status notes.') +
      (C.canConfigure(S.user) ? ' <button type="button" class="linkbtn" data-act="nav" data-v="setup">Change the schedule</button>' : '') + '</p>';
  }
  function viewReminders() {
    // Same as the automatic emails: only items nobody has picked up, one email per item.
    var list = C.buildReminders(S.items.filter(function (it) { return C.isNotPicked(it.v.status, S.cfg); }), S.cfg, S.today).filter(function (r) { return C.reminderHasContent(r, S.cfg) && C.openCount(r); });
    var canSend = C.canSendReminders(S.user) && S.mailEnabled;
    var lr = S.lastRun;
    var html = '<div class="head"><h1>Reminders</h1><span class="muted">' +
      (lr ? 'Last automatic run: ' + esc(C.fmtLong(lr.date)) + ' · ' + lr.sent + ' sent · ' + lr.skipped + ' without email or failed' : 'No automatic run yet') +
      '</span><span class="sp"></span>' +
      (canSend ? '<button class="btn primary" data-act="sendall">' + icon('send') + 'Email all now</button>' : '') + '</div>' +
      reminderSummary() +
      (S.mailEnabled ? '' : '<div class="card section"><b>Email is not set up.</b> <span class="muted">Add SMTP_USER and SMTP_PASS on Render to send emails. You can still use the Email, WhatsApp and Copy buttons.</span></div>');
    html += list.length ? '<div class="cards">' + list.map(function (r) {
      var p = C.matchPerson(r.name, S.people), msg = C.reminderText(r, S.cfg, S.today, appUrl());
      var email = p && p.email, phone = p && p.phone ? p.phone.replace(/[^\d]/g, '') : '';
      if (phone.length === 10) phone = '91' + phone;
      return '<div class="card"><div class="row"><h3>' + esc(r.name) + '</h3><span class="sp"></span>' +
        (r.overdue.length ? '<span class="due due-overdue"><i></i>' + r.overdue.length + ' overdue</span>' : '') +
        (r.today.length ? '<span class="due due-today"><i></i>' + r.today.length + ' today</span>' : '') +
        (r.follow.length ? '<span class="meta">' + r.follow.length + ' to follow up</span>' : '') + '</div>' +
        '<div class="small muted">' + (email ? esc(email) : 'No email in contacts') + (p && p.phone ? ' · ' + esc(p.phone) : '') +
        ' · <a href="#" data-act="editcontact" data-name="' + esc(r.name) + '">edit contact</a></div>' +
        '<pre class="msg">' + esc(msg.subject + '\n\n' + msg.body) + '</pre><div class="row">' +
        '<a class="btn sm" href="mailto:' + esc(email && /^[^\s@?&#%"<>,;:()]+@[^\s@?&#%"<>,;:()]+$/.test(email) ? email : '') + '?subject=' + encodeURIComponent(msg.subject) + '&body=' + encodeURIComponent(msg.body) + '">' + icon('mail') + 'Email</a>' +
        '<a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/' + esc(phone) + '?text=' + encodeURIComponent(msg.body) + '">' + icon('chat') + 'WhatsApp</a>' +
        '<button class="btn sm" data-act="copymsg" data-name="' + esc(r.name) + '">' + icon('copy') + 'Copy</button>' +
        (canSend ? '<button class="btn sm" data-act="sendone" data-name="' + esc(r.name) + '">' + icon('send') + 'Send now</button>' : '') + '</div></div>';
    }).join('') + '</div>' : '<div class="card empty">No DRI has open items that need a reminder.</div>';

    // Admin plus manages these under Users & roles; Admin, who can't open that page, keeps them here.
    html += C.canManageUsers(S.user)
      ? '<div class="head sub"><h2>Who gets the emails</h2></div><div class="card row"><span class="muted">' + S.people.filter(function (p) { return p.email; }).length +
        ' email-only people, plus every login user. Add or change them under Users & roles.</span><span class="sp"></span>' +
        '<button class="btn" data-act="nav" data-v="users">' + icon('users') + 'Users & roles</button></div>'
      : peopleSection();
    return html;
  }

  function openContact(name) {
    var p = name ? (personFor(name) || { name: name, email: '', phone: '' }) : { name: '', email: '', phone: '' };
    openModal('<form data-form="contact"><h2>' + (name ? 'Edit person' : 'Add email-only person') + '</h2><p class="muted small">No login needed. They get the automatic emails for tasks where they are DRI or Central team DRI.</p>' +
      '<div class="grid2"><label class="f"><span>Name</span><input type="text" name="name" required maxlength="200" autocomplete="off" value="' + esc(p.name) + '"' + (name ? ' readonly title="To rename, remove this person and add them again"' : '') + '></label>' +
      '<label class="f"><span>Email</span><input type="email" name="email" required autocomplete="off" value="' + esc(p.email) + '"></label></div>' +
      '<label class="f"><span>Phone / WhatsApp (optional, with country code, e.g. 919812345678)</span><input type="text" name="phone" value="' + esc(p.phone) + '"></label>' +
      '<div class="err"></div><div class="foot"><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit">Save</button></div></form>');
  }
  function saveContactForm(form) {
    api('PUT', '/people', { name: form.name.value, email: form.email.value, phone: form.phone.value })
      .then(function () { closeModal(); toast('Saved. They can now be picked as DRI'); return refresh(); })
      .catch(function (e) { $('.err', form).textContent = e.message; });
  }
  function sendReminders(names) {
    var label = names ? names[0] : 'everyone';
    if (!confirm('Send reminder email to ' + label + ' now?')) return;
    toast('Sending…');
    api('POST', '/reminders/send', names ? { names: names } : {}).then(function (r) {
      var failed = r.detail.filter(function (d) { return d.status !== 'sent'; }).map(function (d) { return d.name + ' (' + (d.status === 'no_email' ? 'no email' : 'failed') + ')'; });
      toast(r.sent + ' sent' + (failed.length ? ' · not sent: ' + failed.join(', ') : ''));
    }).catch(fail);
  }

  /* ================= bulk upload ================= */
  var SYN = {
    dept: ['department', 'dept', 'team', 'function', 'vertical', 'bu', 'businessunit'],
    topic: ['actionitemtopic', 'actionitem', 'actionitems', 'action', 'task', 'tasks', 'topic', 'item', 'description', 'actionpoint', 'actionpoints', 'ap', 'todo'],
    created: ['reviewdate', 'reviewedon', 'creationdate', 'created', 'createdon', 'date', 'meetingdate', 'raisedon', 'startdate'],
    dri: ['dri', 'owner', 'assignee', 'assignedto', 'responsible', 'poc', 'spoc'],
    central: ['centralteamdri', 'centraldri', 'centralteam', 'pmodri', 'followupby'],
    due: ['etaclosuredate', 'completiondate', 'duedate', 'due', 'deadline', 'targetdate', 'eta', 'tat', 'closuredate', 'enddate'],
    status: ['status', 'state', 'progress', 'currentstatus'],
    _note: ['statuscommentsdri', 'statuscomments', 'statuscomment', 'statusnote', 'comments', 'remarks', 'latestupdate', 'update', 'updates'],
    _email: ['email', 'driemail', 'owneremail', 'emailid', 'mail'],
    _phone: ['phone', 'whatsapp', 'mobile', 'phonenumber', 'contactnumber', 'driphone', 'ownerphone']
  };
  // Other spellings of the City dropdown's options.
  var CITY_ALIAS = { bengaluru: 'Bangalore', blr: 'Bangalore', bombay: 'Mumbai', bom: 'Mumbai', newdelhi: 'Delhi',
    ncr: 'Delhi', delhincr: 'Delhi', gurgaon: 'Delhi', gurugram: 'Delhi', noida: 'Delhi', calcutta: 'Kolkata',
    madras: 'Chennai', hyd: 'Hyderabad', pan: 'Global', panindia: 'Global', allindia: 'Global', india: 'Global' };
  var SERIAL = ['srno', 'sno', 'sr', 'slno', 'serialno', 'serialnumber', 'no', 'id', 'sn', ''];
  var MONTH_IDX = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function mkDate(y, m, d) {
    if (y < 100) y += 2000;
    var iso = y + '-' + pad(m) + '-' + pad(d);
    return C.isISODate(iso) ? iso : null;
  }
  function parseDate(val) {
    if (val == null || val === '') return null;
    if (typeof val === 'number') {
      if (val > 20000 && val < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(val) * 86400000).toISOString().slice(0, 10);
      return null;
    }
    var s = String(val).trim(), m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return mkDate(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/))) {
      var d = +m[1], mo = +m[2];
      if (mo > 12 && d <= 12) { var t = d; d = mo; mo = t; }
      return mkDate(+m[3], mo, d);
    }
    if (/^\d{5}$/.test(s)) return parseDate(+s);
    var year = +S.today.slice(0, 4);
    if ((m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([a-z]{3,})\.?,?[\s\-]*(\d{2,4})?$/i))) {
      var mi = MONTH_IDX[m[2].slice(0, 3).toLowerCase()];
      return mi ? mkDate(m[3] ? +m[3] : year, mi, +m[1]) : null;
    }
    if ((m = s.match(/^([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{2,4})?$/i))) {
      var mj = MONTH_IDX[m[1].slice(0, 3).toLowerCase()];
      return mj ? mkDate(m[3] ? +m[3] : year, mj, +m[2]) : null;
    }
    return null;
  }

  function matchStatus(raw, newStatuses) {
    var opts = statusOptions(), n = norm(raw);
    function has(s) { return opts.filter(function (o) { return norm(o) === norm(s); })[0]; }
    var exact = opts.filter(function (o) { return norm(o) === n; })[0];
    if (exact) return exact;
    if (['done', 'completed', 'complete', 'closed', 'resolved', 'finished'].indexOf(n) !== -1) return S.cfg.doneStatus;
    // The sheet's old statuses and common words, mapped onto the tracker's.
    if (['wip', 'inprogress', 'ongoing', 'started', 'continuoustaskpicked'].indexOf(n) !== -1) {
      if (has('In Progress')) return has('In Progress');
      if (has('Picked')) return has('Picked');
    }
    if (['picked', 'assigned', 'acknowledged'].indexOf(n) !== -1 && has('Picked')) return has('Picked');
    if (['blocked', 'stuck', 'atrisk', 'delayed'].indexOf(n) !== -1 && has('Blocked')) return has('Blocked');
    if (['deprioritised', 'deprioritized', 'onhold', 'hold', 'parked', 'paused', 'later'].indexOf(n) !== -1 && has('Deprioritised')) return has('Deprioritised');
    if (!n || ['open', 'pending', 'todo', 'new', 'yettostart', 'notstarted', 'notpicked', 'continuoustasknotpicked'].indexOf(n) !== -1) return opts[0];
    if (C.isAdminPlus(S.user) && newStatuses) {
      var label = String(raw).trim().slice(0, 60);
      var ex = newStatuses.filter(function (s) { return norm(s) === n; })[0];
      if (!ex) newStatuses.push(label);
      return ex || label;
    }
    return opts[0];
  }

  function matchDept(raw) {
    if (raw == null) return null;
    var n = norm(raw), depts = S.cfg.departments;
    if (!n) return null;
    var hit = depts.filter(function (d) { return norm(d) === n; })[0];
    if (hit) return hit;
    hit = depts.filter(function (d) { return String(d).toLowerCase().split(/[^a-z0-9]+/).indexOf(n) !== -1; })[0];
    if (hit) return hit;
    if (n.length >= 3) {
      // Longest match wins, so a "Central Team Adhoc Task" tab goes to "Central Team Adhoc", not "Central Team".
      hit = depts.filter(function (d) { var dn = norm(d); return dn && (dn.indexOf(n) !== -1 || n.indexOf(dn) !== -1); })
        .sort(function (a, b) { return norm(b).length - norm(a).length; })[0];
      if (hit) return hit;
    }
    var kw = [[/nbfc|bank|partner|lend|loan/, 'lender'], [/talent|recruit|hiring|people|hr/, 'hr'], [/sale|revenue|bd/, 'sales'], [/product|tech|engineering/, 'product']];
    for (var i = 0; i < kw.length; i++) {
      if (kw[i][0].test(n)) {
        hit = depts.filter(function (d) { return norm(d).indexOf(kw[i][1]) !== -1; })[0];
        if (hit) return hit;
      }
    }
    return null;
  }

  function guessTarget(header, used) {
    var n = norm(header);
    if (SERIAL.indexOf(n) !== -1) return 'ignore';
    var byLabel = S.cfg.fields.filter(function (f) { return norm(f.label) === n; })[0];
    if (byLabel && !used[byLabel.key]) return byLabel.key;
    for (var k in SYN) {
      if (SYN[k].indexOf(n) !== -1 && !used[k]) return k;
    }
    return C.isAdminPlus(S.user) ? 'new' : 'ignore';
  }

  function guessType(values) {
    var vals = values.filter(function (v) { return v !== '' && v != null; });
    if (!vals.length) return 'text';
    // Excel date cells are already turned into YYYY-MM-DD strings by readFile.
    if (vals.every(function (v) { return typeof v === 'string' && parseDate(v); })) return 'date';
    if (vals.every(function (v) { return typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v).trim()); })) return 'number';
    var strs = vals.map(String);
    var avg = strs.reduce(function (a, s) { return a + s.length; }, 0) / strs.length;
    if (avg > 120) return 'longtext';
    if (strs.filter(function (s) { return s.indexOf(',') !== -1; }).length > strs.length / 2 && avg < 80) return 'tags';
    var distinct = uniq(strs.map(function (s) { return s.trim(); }));
    if (vals.length >= 5 && distinct.length <= 10 && avg < 30) return 'select';
    return 'text';
  }

  function parseWorkbook(sheets) {
    // sheets: [{name, rows: [[...]]}]
    // Each sheet is read as action items (it has a topic column), as contacts (a name and an
    // email column, like the "Email Mapping" tab), or skipped (like the "Tracker" summary tab).
    var records = [], headers = [], contacts = [], skipped = [];
    sheets.forEach(function (sh) {
      var rows = sh.rows, hi = -1;
      for (var i = 0; i < Math.min(rows.length, 10); i++) {
        if (rows[i].filter(function (c) { return String(c).trim() !== ''; }).length >= 2) { hi = i; break; }
      }
      if (hi === -1) { if (sh.name) skipped.push(sh.name); return; }
      var hdr = rows[hi].map(function (h) { return String(h).replace(/\s+/g, ' ').trim(); });
      // A single sheet or a paste is always read as items, so odd headers can still be mapped by hand.
      var isTopic = sheets.length < 2 || hdr.some(function (h) { return h && guessTarget(h, {}) === 'topic'; });
      if (!isTopic) {
        var nh = hdr.map(norm), ni = nh.indexOf('name'), ei = -1;
        nh.forEach(function (h, j) { if (ei === -1 && SYN._email.indexOf(h) !== -1) ei = j; });
        if (ni !== -1 && ei !== -1) {
          rows.slice(hi + 1).forEach(function (row) {
            var name = String(row[ni] || '').trim(), email = String(row[ei] || '').trim();
            if (name && /@/.test(email)) contacts.push({ name: name, email: email, phone: '' });
          });
        } else if (sh.name) skipped.push(sh.name);
        return;
      }
      hdr.forEach(function (h) { if (h && headers.indexOf(h) === -1) headers.push(h); });
      for (var r = hi + 1; r < rows.length; r++) {
        var row = rows[r];
        if (!row.some(function (c) { return String(c).trim() !== ''; })) continue;
        var rec = { _sheet: sh.name };
        hdr.forEach(function (h, ci) { if (h) rec[h] = row[ci] == null ? '' : row[ci]; });
        records.push(rec);
      }
    });
    var used = Object.create(null), map = Object.create(null);
    headers.forEach(function (h) {
      var t = guessTarget(h, used);
      if (t !== 'ignore' && t !== 'new') used[t] = 1;
      map[h] = t;
    });
    S.up = { records: records, headers: headers, map: map, fallback: editableDepts()[0] || '', multiSheet: sheets.length > 1,
      contacts: contacts, skipped: skipped, result: null };
    render();
  }

  function readFile(file) {
    if (!window.XLSX) return toast('The spreadsheet reader did not load. Check your connection and reload.');
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var wb = window.XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        // Turn date-formatted number cells into ISO strings so they aren't read as plain numbers.
        wb.SheetNames.forEach(function (n) {
          var ws = wb.Sheets[n];
          Object.keys(ws).forEach(function (addr) {
            var c = ws[addr];
            if (addr[0] === '!' || !c || c.t !== 'n' || !c.z || !window.XLSX.SSF.is_date(c.z)) return;
            var iso = parseDate(c.v);
            if (iso) { c.t = 's'; c.v = iso; }
          });
        });
        parseWorkbook(wb.SheetNames.map(function (n) {
          return { name: n, rows: window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }) };
        }));
      } catch (e) { toast('Could not read that file: ' + e.message); }
    };
    reader.readAsArrayBuffer(file);
  }

  function slugKey(label, taken) {
    var base = 'f_' + (label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 36) || 'field');
    var k = base, i = 2;
    while (taken[k]) k = base + '_' + (i++);
    taken[k] = 1;
    return k;
  }

  // Turn the mapped records into items, without sending anything.
  function buildUpload() {
    var up = S.up, map = up.map, ed = editableDepts();
    var newStatuses = [], newFields = [], taken = {};
    S.cfg.fields.forEach(function (f) { taken[f.key] = 1; });
    var colField = Object.create(null);
    up.headers.forEach(function (h) {
      var t = map[h];
      if (t === 'new') {
        var vals = up.records.map(function (r) { return r[h]; });
        var type = guessType(vals);
        var nf = { key: slugKey(h, taken), label: h.slice(0, 60), type: type };
        if (type === 'select') nf.options = uniq(vals.filter(function (v) { return v !== ''; }).map(function (v) { return String(v).trim(); })).slice(0, 100);
        newFields.push(nf);
        colField[h] = nf;
      } else if (t !== 'ignore' && t !== 'dept' && t !== '_email' && t !== '_phone' && t !== '_note') {
        colField[h] = fieldOf(t);
      }
    });
    var noteCol = up.headers.filter(function (h) { return map[h] === '_note'; })[0];
    var deptCol = up.headers.filter(function (h) { return map[h] === 'dept'; })[0];
    var emailCol = up.headers.filter(function (h) { return map[h] === '_email'; })[0];
    var phoneCol = up.headers.filter(function (h) { return map[h] === '_phone'; })[0];
    var hasTopic = up.headers.some(function (h) { return map[h] === 'topic'; });

    var seen = Object.create(null);
    S.items.forEach(function (it) { seen[it.dept + '|' + String(it.v.topic || '').trim().toLowerCase() + '|' + C.personKey(it.v.dri)] = 1; });
    var items = [], people = (up.contacts || []).slice(), dup = 0, outside = 0, noTopic = 0, badDates = 0, future = 0;
    up.records.forEach(function (rec) {
      var dept = (deptCol && matchDept(rec[deptCol])) || (up.multiSheet && matchDept(rec._sheet)) || up.fallback;
      var v = {};
      Object.keys(colField).forEach(function (h) {
        var f = colField[h], raw = rec[h];
        if (!f || raw === '' || raw == null) return;
        if (f.type === 'date') { var d = parseDate(raw); if (d) v[f.key] = d; else badDates++; }
        else if (f.type === 'number') { var n = Number(raw); if (isFinite(n)) v[f.key] = n; }
        else if (f.type === 'tags') v[f.key] = String(raw).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        else if (f.key === 'status') v.status = matchStatus(raw, newStatuses);
        else if (f.type === 'select') {
          var want = CITY_ALIAS[norm(raw)] || raw;
          var o = (f.options || []).filter(function (x) { return norm(x) === norm(want); })[0];
          if (o) v[f.key] = o;
        } else v[f.key] = String(raw).trim();
      });
      if (!v.topic) { noTopic++; return; }
      if (!v.status) v.status = statusOptions()[0];
      if (!v.created) v.created = S.today;
      if (v.dri && (emailCol || phoneCol)) {
        var names = C.splitDRIs(v.dri);
        if (names.length === 1) people.push({ name: names[0], email: emailCol ? String(rec[emailCol]).trim() : '', phone: phoneCol ? String(rec[phoneCol]).trim() : '' });
      }
      if (!dept || ed.indexOf(dept) === -1) { outside++; return; }
      var key = dept + '|' + String(v.topic).trim().toLowerCase() + '|' + C.personKey(v.dri);
      if (seen[key]) { dup++; return; }
      seen[key] = 1;
      if (v.created > S.today) future++;
      var item = { dept: dept, v: v };
      var note = noteCol ? String(rec[noteCol] == null ? '' : rec[noteCol]).trim() : '';
      if (note) item.note = note;
      items.push(item);
    });
    return { items: items, people: people, dup: dup, outside: outside, noTopic: noTopic, badDates: badDates, future: future,
      notes: items.filter(function (i) { return i.note; }).length, newStatuses: newStatuses, newFields: newFields, hasTopic: hasTopic };
  }

  var TEMPLATE = ['Department', 'Review date', 'City', 'Business', 'Topic', 'DRI', 'Central team DRI', 'ETA (Closure date)', 'Status', 'Status Comments (DRI)', 'Notes'].join('\t') + '\n' +
    ['Sales', '05-11-2026', 'Pune', 'DIY', 'Share the weekly visit plan', 'Priya Sharma', 'Rahul Mehta', '16-11-2026', 'Picked', 'Draft shared with the team', ''].join('\t');

  // ---------- paste grid: a sheet with the template's fixed headers ----------
  var GRID_COLS = TEMPLATE.split('\n')[0].split('\t');
  var GRID_WIDE = { 'Topic': 1, 'Notes': 1, 'Status Comments (DRI)': 1 };
  var GRID_MIN = 100;
  var GRID_DATE = { 'Review date': 1, 'ETA (Closure date)': 1 };
  // Dates in the grid are written DD-MM-YYYY, whatever form they were pasted in.
  function ddmmyyyy(iso) { return iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4); }
  function gridVal(c, v) { v = String(v == null ? '' : v).trim(); if (!GRID_DATE[GRID_COLS[c]] || !v) return v; var d = parseDate(v); return d ? ddmmyyyy(d) : v; }
  function badDate(c, v) { return !!GRID_DATE[GRID_COLS[c]] && !!String(v || '').trim() && !parseDate(String(v).trim()); }
  function gridRows() { if (!S.grid) S.grid = []; return S.grid; }
  function rowFilled(r) { return !!r && r.some(function (v) { return String(v || '').trim(); }); }
  function gridFilled() { return gridRows().filter(rowFilled); }
  function gridKey(h) {
    var n = norm(h);
    var f = S.cfg.fields.filter(function (x) { return norm(x.label) === n; })[0];
    if (f) return f.key;
    for (var k in SYN) if (SYN[k].indexOf(n) !== -1) return k;
    return n;
  }
  // Tab-separated text as Excel and Sheets copy it; a quoted cell may hold tabs, line breaks and "".
  function parseTSV(text) {
    var s = String(text).replace(/\r\n?/g, '\n').replace(/\n$/, ''), rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"' && cell === '') q = true;
      else if (ch === '\t') { row.push(cell); cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    row.push(cell); rows.push(row);
    return rows;
  }
  function gridCell(r, c, v) {
    var bad = badDate(c, v), cls = (GRID_WIDE[GRID_COLS[c]] ? 'wide' : '') + (bad ? ' bad' : '');
    cls = cls.trim() ? ' class="' + cls.trim() + '"' : '';
    var shown = String(v == null ? '' : v);
    return '<td' + cls + '><input type="text" data-r="' + r + '" data-c="' + c + '" value="' + esc(shown.replace(/\n/g, ' ')) + '"' +
      (bad ? ' title="Not a date. Use DD-MM-YYYY, e.g. 05-12-2026" aria-invalid="true"' : shown.indexOf('\n') !== -1 || shown.length > 40 ? ' title="' + esc(shown) + '"' : '') + ' aria-label="Row ' + (r + 1) + ', ' + esc(GRID_COLS[c]) + '"></td>';
  }
  function gridBody() {
    var g = gridRows(), last = -1;
    g.forEach(function (r, i) { if (rowFilled(r)) last = i; });
    var n = Math.max(GRID_MIN, last + 4), out = '';
    for (var r = 0; r < n; r++) {
      var row = g[r] || [];
      out += '<tr' + (rowFilled(row) ? ' class="filled"' : '') + '><th class="xl-n" scope="row">' + (r + 1) + '</th>';
      for (var c = 0; c < GRID_COLS.length; c++) out += gridCell(r, c, row[c]);
      out += '</tr>';
    }
    return out;
  }
  function gridCount() {
    var n = gridFilled().length;
    return n ? n + (n === 1 ? ' row' : ' rows') + ' ready' : 'Empty';
  }
  function gridHtml() {
    return '<div class="card"><div class="xl-head"><div><h3>Or paste rows</h3><p class="muted">Copy rows from Excel or Google Sheets, click a cell and paste. ' +
      'Columns are fixed; if you copy the header row too, columns are matched by name. Write dates as DD-MM-YYYY (e.g. 05-12-2026). You can also type or fix cells here.</p></div></div>' +
      '<div class="xl-wrap"><table class="xl"><thead><tr><th class="xl-n" scope="col"></th>' +
      GRID_COLS.map(function (h) { return '<th scope="col"' + (GRID_WIDE[h] ? ' class="wide"' : '') + '>' + esc(h) + (GRID_DATE[h] ? '<span class="xl-fmt">DD-MM-YYYY</span>' : '') + '</th>'; }).join('') +
      '</tr></thead><tbody id="xl-body">' + gridBody() + '</tbody></table></div>' +
      '<div class="row xl-foot"><button class="btn primary" data-act="readpaste">' + icon('upload') + 'Read rows</button>' +
      '<button class="btn" data-act="gridclear">Clear</button><span class="sp"></span><span class="muted" id="xl-count">' + gridCount() + '</span></div></div>';
  }
  function gridRefresh(focus) {
    var body = $('#xl-body');
    if (!body) return;
    body.innerHTML = gridBody();
    var cnt = $('#xl-count');
    if (cnt) cnt.textContent = gridCount();
    if (focus) { var el = $('.xl input[data-r="' + focus[0] + '"][data-c="' + focus[1] + '"]'); if (el) el.focus(); }
  }
  function gridSet(r, c, v) {
    var g = gridRows();
    while (g.length <= r) g.push([]);
    g[r][c] = v;
  }
  function gridPaste(input, text) {
    var rows = parseTSV(text), r0 = +input.getAttribute('data-r'), c0 = +input.getAttribute('data-c');
    var cols = null, skipped = [];
    // A copied header row: place each column under the matching header instead of by position.
    var known = GRID_COLS.map(gridKey);
    var head = rows[0].map(gridKey), hits = head.filter(function (k) { return k && known.indexOf(k) !== -1; }).length;
    if (hits >= 2 && hits >= rows[0].filter(function (h) { return String(h).trim(); }).length / 2) {
      cols = head.map(function (k, j) { var i = known.indexOf(k); if (i === -1 && String(rows[0][j]).trim()) skipped.push(rows[0][j]); return i; });
      rows.shift();
      c0 = 0;
    }
    rows.forEach(function (row, i) {
      row.forEach(function (v, j) {
        var c = cols ? cols[j] : c0 + j;
        if (c == null || c < 0 || c >= GRID_COLS.length) return;
        gridSet(r0 + i, c, gridVal(c, v));
      });
    });
    var over = !cols && rows.some(function (row) { return c0 + row.length > GRID_COLS.length && row.slice(GRID_COLS.length - c0).some(function (v) { return String(v).trim(); }); });
    gridRefresh([r0 + Math.max(rows.length - 1, 0), cols ? 0 : c0]);
    var msg = rows.length + (rows.length === 1 ? ' row' : ' rows') + ' pasted';
    if (skipped.length) msg += '. Not matched: ' + skipped.join(', ');
    else if (over) msg += '. Extra columns on the right were left out';
    toast(msg);
  }
  function gridMove(input, dr, dc) {
    var r = +input.getAttribute('data-r') + dr, c = +input.getAttribute('data-c') + dc;
    var el = $('.xl input[data-r="' + r + '"][data-c="' + c + '"]');
    if (el) { el.focus(); el.select(); }
  }

  function viewUpload() {
    var html = '<div class="head"><h1>Bulk upload</h1><span class="sp"></span><button class="btn" data-act="template">Copy template</button></div>';
    if (!S.up) {
      return html + '<div class="card"><h3>Upload a file</h3><p class="muted">.xlsx, .xls, .csv or .tsv. To move the Action Items sheet over, download it from Google Sheets as .xlsx: each tab becomes a department, a tab with Name and Email columns fills DRI contacts, and summary tabs are skipped. Write Review date and ETA as DD-MM-YYYY (e.g. 05-12-2026).</p>' +
        '<input type="file" accept=".xlsx,.xls,.csv,.tsv" data-on-change="file"></div>' +
        gridHtml();
    }
    var up = S.up, b = buildUpload(), isAP = C.isAdminPlus(S.user);
    var targets = [['ignore', 'Ignore'], ['dept', 'Department']].concat(S.cfg.fields.map(function (f) { return [f.key, f.label]; }),
      [['_note', 'Status note'], ['_email', 'DRI email'], ['_phone', 'DRI phone']], isAP ? [['new', 'New field']] : []);
    html += '<div class="card section"><div class="row"><h3>' + up.records.length + ' rows found</h3><span class="sp"></span><button class="btn" data-act="upreset">Start over</button></div>' +
      '<p class="muted">Check how each column is used.' + (isAP ? ' Unmatched columns can become new fields.' : ' Unmatched columns are ignored.') + '</p><div class="mapgrid">' +
      '<b class="small">Column</b><b class="small">Use as</b><b class="small">Examples</b>' +
      up.headers.map(function (h, i) {
        var ex = up.records.slice(0, 3).map(function (r) { return r[h]; }).filter(function (v) { return v !== ''; }).join(' · ');
        return '<span>' + esc(h) + '</span><select data-on-change="map" data-i="' + i + '">' + targets.map(function (t) {
          return '<option value="' + esc(t[0]) + '"' + (up.map[h] === t[0] ? ' selected' : '') + '>' + esc(t[1]) + '</option>';
        }).join('') + '</select><span class="ex">' + esc(ex) + '</span>';
      }).join('') + '</div>' +
      '<label class="f"><span>Department for rows without one</span><select data-on-change="fallback">' +
      '<option value="">Skip those rows</option>' + editableDepts().map(function (d) { return '<option' + (d === up.fallback ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('') + '</select></label></div>';

    html += '<div class="card section"><h3>Summary</h3><ul>' +
      '<li><b>' + b.items.length + '</b> items ready to add</li>' +
      (b.dup ? '<li>' + b.dup + ' duplicates will be skipped (same department, topic and DRI)</li>' : '') +
      (b.outside ? '<li>' + b.outside + ' rows outside your departments, or with no department, will be skipped</li>' : '') +
      (b.noTopic ? '<li>' + b.noTopic + ' rows without a topic will be skipped</li>' : '') +
      (b.badDates ? '<li>' + b.badDates + ' dates could not be read (like "Closed" or "-") and will be left blank</li>' : '') +
      (b.future ? '<li>' + b.future + ' items have a review date in the future, probably a typo in the year. Fix them after the upload.</li>' : '') +
      (b.notes ? '<li>' + b.notes + ' status comments will be saved as each item\'s first status note</li>' : '') +
      (up.skipped && up.skipped.length ? '<li>Tabs skipped (no topic column): ' + esc(up.skipped.join(', ')) + '</li>' : '') +
      (b.newStatuses.length ? '<li>New statuses to add: ' + esc(b.newStatuses.join(', ')) + '</li>' : '') +
      (b.newFields.length ? '<li>New fields to add: ' + esc(b.newFields.map(function (f) { return f.label + ' (' + f.type + ')'; }).join(', ')) + '</li>' : '') +
      (b.people.length ? '<li>' + uniq(b.people.map(function (p) { return C.personKey(p.name); })).length + ' DRI contacts will be saved (only empty email or phone is filled in)</li>' : '') +
      '</ul>' + (b.hasTopic ? '' : '<p class="err">Map one column to ' + esc(fieldOf('topic').label) + '.</p>') +
      '<label class="check"><input type="checkbox" data-on-change="notify"' + (up.notify ? ' checked' : '') + '> Email each DRI about these as new tasks (3 hours from now). Leave off when moving existing items over from the sheet.</label>' +
      '<div class="row"><button class="btn primary" data-act="doupload"' + (b.items.length ? '' : ' disabled') + '>Upload ' + b.items.length + ' items</button></div></div>';

    if (b.items.length) {
      var fs = shownFields();
      html += '<h3>Preview (first 20)</h3><div class="tablewrap"><table><thead><tr><th>Department</th>' + fs.map(function (f) { return '<th>' + esc(f.label) + '</th>'; }).join('') +
        '</tr></thead><tbody>' + b.items.slice(0, 20).map(function (it) {
          return '<tr><td>' + esc(it.dept) + '</td>' + fs.map(function (f) { var x = it.v[f.key]; return '<td>' + esc(f.type === 'date' && x ? ddmmyyyy(x) : fmtVal(f, x)) + '</td>'; }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (up.result) html += '<div class="card section"><h3>Last upload</h3><pre class="msg">' + esc(up.result) + '</pre></div>';
    return html;
  }

  function doUpload() {
    var b = buildUpload(), chain = Promise.resolve(), notify = !!S.up.notify;
    if (b.newFields.length || b.newStatuses.length) {
      var cfg = C.clone(S.cfg);
      var st = cfg.fields.filter(function (f) { return f.key === 'status'; })[0];
      b.newStatuses.forEach(function (s) {
        if (st.options.indexOf(s) === -1) {
          var di = st.options.indexOf(cfg.doneStatus);
          st.options.splice(di === -1 ? st.options.length : di, 0, s);
        }
      });
      cfg.fields = cfg.fields.concat(b.newFields);
      chain = chain.then(function () { return api('PUT', '/config', { config: cfg }); }).then(function (r) { S.cfg = r.config; });
    }
    var total = { inserted: 0, duplicates: 0, rejected: [] };
    var btn = $('[data-act=doupload]'); if (btn) { btn.disabled = true; btn.textContent = 'Uploading…'; }
    for (var i = 0; i < b.items.length; i += 3000) {
      (function (chunk, offset) {
        chain = chain.then(function () { return api('POST', '/items/bulk', { items: chunk, notify: notify }); }).then(function (r) {
          total.inserted += r.inserted; total.duplicates += r.duplicates;
          r.rejected.forEach(function (x) { total.rejected.push({ row: x.row + offset, error: x.error }); });
        });
      })(b.items.slice(i, i + 3000), i);
    }
    if (b.people.length) chain = chain.then(function () { return api('POST', '/people/bulk', { people: b.people }); });
    chain.then(function () {
      var msg = total.inserted + ' items added';
      if (total.duplicates) msg += ', ' + total.duplicates + ' duplicates skipped';
      if (total.rejected.length) msg += ', ' + total.rejected.length + ' rejected';
      toast(msg);
      var detail = msg + (total.rejected.length ? '\n\n' + total.rejected.slice(0, 100).map(function (x) { return 'Row ' + x.row + ': ' + x.error; }).join('\n') : '');
      var keep = S.up;
      return loadData().then(function () {
        if (total.rejected.length) { keep.result = detail; S.up = keep; }
        else { S.up = null; S.grid = null; S.view = 'items'; }
        render();
      });
    }).catch(function (e) { fail(e); render(); });
  }

  /* ================= setup ================= */
  function makeDraft() {
    var c = C.clone(S.cfg);
    S.draft = {
      depts: c.departments.map(function (d) { return { orig: d, name: d }; }),
      statuses: fieldOf('status').options.map(function (s) { return { orig: s, name: s }; }),
      fields: c.fields.filter(function (f) { return f.key !== 'status'; }).concat([]),
      statusField: c.fields.filter(function (f) { return f.key === 'status'; })[0],
      order: c.fields.map(function (f) { return f.key; }),
      doneStatus: c.doneStatus, soonDays: c.soonDays, sender: c.sender, includeLater: c.includeLater,
      quiet: (c.quietStatuses || []).concat(c.ongoingStatus ? [c.ongoingStatus] : []),
      defaultEtaDays: c.defaultEtaDays == null ? 7 : c.defaultEtaDays,
      mailHour: c.mailHour == null ? 9 : c.mailHour,
      digest: c.digest || { on: true, days: [1, 2, 3, 4, 5, 6] },
      taskMails: (c.taskMails || []).map(function (r) { return { type: r.type, n: r.n }; })
    };
    S.draft.allFields = c.fields; // keeps order, including status
  }
  function viewSetup() {
    if (!S.draft) makeDraft();
    var d = S.draft;
    function list(kind, arr) {
      return '<div class="setlist">' + arr.map(function (x, i) {
        return '<div><input type="text" value="' + esc(x.name) + '" data-on-input="setname" data-kind="' + kind + '" data-i="' + i + '" maxlength="60">' +
          '<button class="btn sm" data-act="setmove" data-kind="' + kind + '" data-i="' + i + '" data-d="-1" title="Move up" aria-label="Move up">' + icon('up') + '</button>' +
          '<button class="btn sm" data-act="setmove" data-kind="' + kind + '" data-i="' + i + '" data-d="1" title="Move down" aria-label="Move down">' + icon('down') + '</button>' +
          '<button class="btn sm danger" data-act="setdel" data-kind="' + kind + '" data-i="' + i + '">Remove</button></div>';
      }).join('') + '</div><div class="row"><input type="text" id="add_' + kind + '" placeholder="New name" maxlength="60"><button class="btn" data-act="setadd" data-kind="' + kind + '">Add</button></div>';
    }
    var fieldsHtml = d.allFields.map(function (f, i) {
      if (f.key === 'status') return '<tr><td><b>' + esc(f.label) + '</b></td><td>select</td><td colspan="3" class="muted small">Options are edited under Statuses</td><td></td></tr>';
      return '<tr><td><input type="text" value="' + esc(f.label) + '" data-on-input="flabel" data-i="' + i + '" maxlength="60"></td>' +
        '<td>' + (f.builtin ? esc(f.type) : '<select data-on-change="ftype" data-i="' + i + '">' + C.FIELD_TYPES.map(function (t) {
          return '<option' + (t === f.type ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select>') + '</td>' +
        '<td>' + (f.type === 'select' ? '<input type="text" value="' + esc((f.options || []).join(', ')) + '" data-on-input="fopts" data-i="' + i + '" placeholder="Option 1, Option 2">' : '') + '</td>' +
        '<td class="row">' + (f.key === 'topic' ? '<span class="muted small">Always required</span>' :
          (f.key === 'f_assigned' ? '<span class="muted small">Filled in automatically</span>' :
            '<label class="check inline small"><input type="checkbox" data-on-change="freq" data-i="' + i + '"' + (f.required ? ' checked' : '') + '> Required</label>') +
          '<label class="check inline small"><input type="checkbox" data-on-change="fhide" data-i="' + i + '"' + (f.hidden ? ' checked' : '') + '> Hidden</label>') + '</td>' +
        '<td class="row"><button class="btn sm" data-act="fmove" data-i="' + i + '" data-d="-1" aria-label="Move up">' + icon('up') + '</button><button class="btn sm" data-act="fmove" data-i="' + i + '" data-d="1" aria-label="Move down">' + icon('down') + '</button></td>' +
        '<td>' + (f.builtin ? '<span class="muted small">built-in</span>' : '<button class="btn sm danger" data-act="fdel" data-i="' + i + '">Delete</button>') + '</td></tr>';
    }).join('');
    return '<div class="head"><h1>Fields & setup</h1><span class="sp"></span><button class="btn" data-act="setreset">Discard changes</button><button class="btn primary" data-act="setsave">Save changes</button></div>' +
      '<div class="two"><div class="card section"><h3>Departments</h3><p class="muted small">Renaming updates every task and user. A department with tasks can\'t be removed.</p>' + list('depts', d.depts) + '</div>' +
      '<div class="card section"><h3>Statuses</h3>' + list('statuses', d.statuses) +
      '<label class="f"><span>Done status</span><select data-on-change="donestatus">' + d.statuses.map(function (s) {
        return '<option' + (s.name === d.doneStatus || s.orig === d.doneStatus ? ' selected' : '') + ' value="' + esc(s.orig || s.name) + '">' + esc(s.name) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="f"><span>On hold: never overdue, no ETA emails</span><div>' + d.statuses.map(function (s) {
        var key = s.orig || s.name, on = d.quiet.indexOf(key) !== -1;
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-act="quiet" data-s="' + esc(key) + '" aria-pressed="' + on + '">' + esc(s.name) + '</button>';
      }).join('') + '</div></div>' +
      '<p class="muted small">The first status means "not picked up yet". A DRI can move an item to any other status.</p></div></div>' +
      '<div class="card section"><h3>Fields</h3><div class="tablewrap"><table><thead><tr><th>Label</th><th>Type</th><th>Options</th><th></th><th>Order</th><th></th></tr></thead><tbody>' +
      fieldsHtml + '</tbody></table></div><div class="row"><input type="text" id="nf_label" placeholder="New field label" maxlength="60">' +
      '<select id="nf_type">' + C.FIELD_TYPES.map(function (t) { return '<option>' + t + '</option>'; }).join('') + '</select>' +
      '<button class="btn" data-act="fadd">Add field</button></div></div>' +
      setupReminders(d) +
      '<div class="card section"><h3>Danger zone</h3><div class="row"><button class="btn danger" data-act="deldone">Delete all done items</button>' +
      '<button class="btn danger" data-act="delall">Delete everything</button></div></div>';
  }
  var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function hourLabel(h) { return (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); }
  // The reminder schedule: each task's own emails, the daily digest, and the default ETA.
  function setupReminders(d) {
    var rules = d.taskMails.map(function (r, i) {
      return '<div class="rule"><span>Email the DRI</span>' +
        '<input type="number" min="' + (r.type === 'before' ? 0 : 1) + '" max="' + (r.type === 'after' ? 168 : 60) + '" value="' + esc(r.n) + '" data-on-input="rulen" data-i="' + i + '" aria-label="Number">' +
        '<select data-on-change="ruletype" data-i="' + i + '" aria-label="When">' + C.MAIL_TYPES.map(function (t) {
          return '<option value="' + t + '"' + (t === r.type ? ' selected' : '') + '>' + esc(C.MAIL_TYPE_LABELS[t]) + '</option>';
        }).join('') + '</select>' +
        '<button class="btn sm danger" data-act="ruledel" data-i="' + i + '">Remove</button></div>';
    }).join('');
    var hours = []; for (var h = 0; h < 24; h++) hours.push(h);
    return '<div class="card section"><h3>Reminders</h3>' +
      '<h4>Each task\'s own emails</h4>' +
      (rules || '<p class="muted small">No task emails. Add one below.</p>') +
      '<div class="row"><button class="btn" data-act="ruleadd">' + icon('plus') + 'Add an email</button></div>' +
      '<p class="muted small">ETA emails skip finished and on-hold tasks. Replies to these emails are added to the task as status notes.</p>' +
      '<h4>Daily digest</h4>' +
      '<label class="check"><input type="checkbox" data-on-change="digeston"' + (d.digest.on ? ' checked' : '') + '> Send each DRI one email with all their open items</label>' +
      '<div class="f"><span>On these days</span><div>' + DAY_NAMES.map(function (n, i) {
        var on = d.digest.days.indexOf(i) !== -1;
        return '<button type="button" class="chip' + (on ? ' on' : '') + '" data-act="digestday" data-d="' + i + '" aria-pressed="' + on + '">' + n + '</button>';
      }).join('') + '</div></div>' +
      '<div class="grid2"><label class="f"><span>Send emails from (IST)</span><select data-on-change="mailhour">' + hours.map(function (h) {
        return '<option value="' + h + '"' + (h === d.mailHour ? ' selected' : '') + '>' + hourLabel(h) + '</option>';
      }).join('') + '</select></label>' +
      '<label class="f"><span>"Due soon" means within this many days</span><input type="number" min="0" max="30" value="' + esc(d.soonDays) + '" data-on-input="soondays"></label>' +
      '<label class="f"><span>Default ETA for a new task (days from today, 0 = none)</span><input type="number" min="0" max="365" value="' + esc(d.defaultEtaDays) + '" data-on-input="etadays"></label>' +
      '<label class="f"><span>Signed as</span><input type="text" value="' + esc(d.sender) + '" data-on-input="sender" maxlength="80"></label></div>' +
      '<label class="check"><input type="checkbox" data-on-change="inclater"' + (d.includeLater ? ' checked' : '') + '> Include items not yet urgent in the digest</label></div>';
  }
  function saveSetup() {
    var d = S.draft, renames = {}, statusRenames = {};
    d.depts.forEach(function (x) { x.name = x.name.trim(); if (x.orig && x.name && x.orig !== x.name) renames[x.orig] = x.name; });
    d.statuses.forEach(function (x) { x.name = x.name.trim(); if (x.orig && x.name && x.orig !== x.name) statusRenames[x.orig] = x.name; });
    var opts = d.statuses.map(function (x) { return x.name; }).filter(Boolean);
    var doneEntry = d.statuses.filter(function (x) { return (x.orig || x.name) === d.doneStatus; })[0];
    var quiet = d.statuses.filter(function (x) { return d.quiet.indexOf(x.orig || x.name) !== -1; }).map(function (x) { return x.name; });
    var fields = d.allFields.map(function (f) {
      var c = C.clone(f);
      if (c.key === 'status') c.options = opts;
      return c;
    });
    var cfg = {
      departments: d.depts.map(function (x) { return x.name; }).filter(Boolean),
      fields: fields,
      doneStatus: doneEntry ? doneEntry.name : opts[opts.length - 1],
      quietStatuses: quiet,
      soonDays: d.soonDays, sender: d.sender, includeLater: d.includeLater,
      version: S.cfg.version, defaultEtaDays: d.defaultEtaDays, mailHour: d.mailHour,
      digest: d.digest, taskMails: d.taskMails
    };
    api('PUT', '/config', { config: cfg, renames: renames, statusRenames: statusRenames }).then(function () {
      toast('Setup saved'); S.draft = null; S.f.dept = ''; S.f.status = '';
      return refresh();
    }).catch(fail);
  }

  /* ================= users ================= */
  function loadUsers() {
    api('GET', '/users').then(function (r) { S.users = r.users; if (S.view === 'users') render(); }).catch(fail);
  }
  function deptChips(selected, attrs) {
    // "All" is on when no department is picked: that user sees every department.
    return '<button type="button" class="chip' + (selected.length ? '' : ' on') + '" ' + attrs + ' data-dept="*">All</button>' +
      S.cfg.departments.map(function (d) {
      return '<button type="button" class="chip' + (selected.indexOf(d) !== -1 ? ' on' : '') + '" ' + attrs + ' data-dept="' + esc(d) + '">' + esc(d) + '</button>';
    }).join('');
  }
  // Who is this person's Central team DRI? Items where they are DRI get that person automatically.
  function centralSelect(name) {
    var k = C.personKey(name);
    var cur = ((S.centralTags || []).filter(function (t) { return C.personKey(t.name) === k; })[0] || {}).central || '';
    var opts = (S.userNames || []).filter(function (n) { return C.personKey(n) !== k; });
    if (cur && opts.map(C.personKey).indexOf(C.personKey(cur)) === -1) opts.unshift(cur);
    return '<select class="csel" data-on-change="ucentral" data-name="' + esc(name) + '" aria-label="Central team DRI for ' + esc(name) + '">' +
      '<option value="">None</option>' + opts.map(function (n) {
        return '<option' + (C.personKey(n) === C.personKey(cur) ? ' selected' : '') + '>' + esc(n) + '</option>';
      }).join('') + '</select>';
  }
  function viewUsers() {
    var html = '<div class="head"><h1>Users & roles</h1><span class="sp"></span><button class="btn primary" data-act="adduser">' + icon('plus') + 'Add login user</button></div>' +
      '<p class="muted small">Logins are only for people who use the tracker. Anyone who just needs the emails goes under Email-only people below. <b>Admin plus</b> does everything and manages users. <b>Admin</b> adds, edits and deletes action items in every department. <b>Edit</b> sees their departments and can change status, add status notes and edit Notes. <b>View</b> only sees their departments. Pick <b>All</b> to give Edit or View every department. Give a person a <b>Central team DRI</b> and it is filled in on every item where they are DRI.</p>';
    if (!S.users) return html + '<div class="card empty">Loading…</div>';
    return html + '<div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Departments</th><th>Central team DRI</th><th>Last login</th><th></th></tr></thead><tbody>' +
      S.users.map(function (u) {
        var admin = u.role === 'admin_plus' || u.role === 'admin';
        return '<tr' + (u.active ? '' : ' class="muted"') + '><td>' + esc(u.name) + (u.active ? '' : ' <span class="badge">inactive</span>') +
          (u.mustChangePassword ? ' <span class="badge">temp password</span>' : '') + '</td><td>' + esc(u.email) + '</td>' +
          '<td><select data-on-change="urole" data-id="' + u.id + '">' + C.ROLES.map(function (r) {
            return '<option value="' + r + '"' + (r === u.role ? ' selected' : '') + '>' + esc(C.ROLE_LABELS[r]) + '</option>';
          }).join('') + '</select></td><td>' + (admin ? '<span class="muted small">All</span>' : deptChips(u.departments, 'data-act="udept" data-id="' + u.id + '"')) + '</td>' +
          '<td>' + centralSelect(u.name) + '</td><td class="small muted">' + esc(u.lastLoginAt ? fmtTime(u.lastLoginAt) : 'Never') + '</td>' +
          '<td class="row"><button class="btn sm" data-act="ureset" data-id="' + u.id + '">Reset password</button>' +
          '<button class="btn sm' + (u.active ? ' danger' : '') + '" data-act="uactive" data-id="' + u.id + '">' + (u.active ? 'Deactivate' : 'Activate') + '</button></td></tr>';
      }).join('') + '</tbody></table></div>' + peopleSection();
  }
  // People who only get emails: no login, no password. They can be picked as DRI or Central
  // team DRI, and every automatic email for their tasks goes to the address saved here.
  function peopleSection() {
    var html = '<div class="head sub"><h2>Email-only people</h2><span class="sp"></span>' +
      '<button class="btn" data-act="editcontact" data-name="">' + icon('plus') + 'Add person</button></div>' +
      '<p class="muted small">No login needed. Add a name and email and they can be picked as DRI; reminders, overdue alerts and new-task emails reach them automatically, and they can reply by email to update a task.</p>';
    return html + (S.people.length ? '<div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Central team DRI</th><th></th></tr></thead><tbody>' +
      S.people.map(function (p) {
        return '<tr><td>' + esc(p.name) + '</td><td>' + (p.email ? esc(p.email) : '<span class="badge">no email</span>') + '</td><td>' + esc(p.phone) + '</td><td>' + centralSelect(p.name) + '</td><td class="row">' +
          '<button class="btn sm" data-act="editcontact" data-name="' + esc(p.name) + '">Edit</button>' +
          (C.isAdmin(S.user) ? '<button class="btn sm danger" data-act="delcontact" data-key="' + esc(p.key) + '">Remove</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="card empty">Nobody yet. Add people here, or include DRI Email columns in a bulk upload.</div>');
  }
  function updateUser(id, patch) {
    return api('PUT', '/users/' + id, patch).then(function (r) {
      S.users = S.users.map(function (u) { return u.id === r.user.id ? r.user : u; });
      render(); toast('Saved');
    }).catch(function (e) { fail(e); render(); });
  }
  function userById(id) { return (S.users || []).filter(function (u) { return u.id === +id; })[0]; }
  function showLogin(email, pw, title) {
    var text = 'Action Item Tracker\n' + appUrl() + '\nEmail: ' + email + '\nTemporary password: ' + pw + '\nYou will be asked to set your own password at first login.';
    openModal('<h2>' + esc(title) + '</h2><p>Share these details privately. The password will not be shown again.</p><pre class="msg">' + esc(text) + '</pre>' +
      '<div class="foot"><button class="btn" data-act="copylogin">Copy</button><button class="btn primary" data-act="close">Done</button></div>');
    S._login = text;
  }
  function openAddUser() {
    openModal('<form data-form="adduser"><h2>Add user</h2><div class="grid2">' +
      '<label class="f"><span>Name (match the DRI name for reminder emails)</span><input type="text" name="name" required maxlength="200"></label>' +
      '<label class="f"><span>Email</span><input type="email" name="email" required></label></div>' +
      '<label class="f"><span>Role</span><select name="role">' + C.ROLES.map(function (r) {
        return '<option value="' + r + '"' + (r === 'edit' ? ' selected' : '') + '>' + esc(C.ROLE_LABELS[r]) + '</option>';
      }).join('') + '</select></label><div class="f"><span class="small muted">Departments</span><div>' + deptChips([], 'data-act="chip"') + '</div></div>' +
      '<div class="err"></div><div class="foot"><button class="btn" type="button" data-act="close">Cancel</button><button class="btn primary" type="submit">Create user</button></div></form>');
  }
  function saveNewUser(form) {
    var depts = $$('.chip.on', form).map(function (c) { return c.getAttribute('data-dept'); }).filter(function (d) { return d !== '*'; });
    var body = { name: form.name.value, email: form.email.value, role: form.role.value, departments: depts };
    api('POST', '/users', body).then(function (r) {
      showLogin(body.email.trim().toLowerCase(), r.tempPassword, 'User created');
      S.users = null; loadUsers();
    }).catch(function (e) { $('.err', form).textContent = e.message; });
  }

  /* ================= events ================= */
  var ACT = {
    overlay: function (el, e) { if (e.target === el) closeModal(); },
    close: closeModal,
    pickdel: function (el) {
      var box = el.closest('.pick'), k = C.personKey(el.getAttribute('data-name'));
      redrawPick(box, pickValues(box).filter(function (n) { return C.personKey(n) !== k; }), true);
    },
    theme: function (el) { setTheme(el.getAttribute('data-t')); },
    themecycle: function () {
      var order = THEMES.map(function (t) { return t[0]; }), next = order[(order.indexOf(themePref()) + 1) % order.length];
      setTheme(next);
      toast('Theme: ' + THEMES[order.indexOf(next)][1]);
    },
    logout: function () { api('POST', '/auth/logout').catch(function () {}).then(function () { setToken(''); S.user = null; S.users = null; S.draft = null; forgetNew(); renderLogin(); }); },
    chpw: function () { renderChangePassword(false); },
    showpw: function (el) {
      var input = el.parentNode.querySelector('input'), show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      el.setAttribute('aria-pressed', String(show));
      el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      el.title = show ? 'Hide password' : 'Show password';
      el.innerHTML = icon(show ? 'eyeoff' : 'eye');
      input.focus();
    },
    nav: function (el) { S.view = el.getAttribute('data-v'); S.sel = {}; render(); window.scrollTo(0, 0); },
    gobucket: function (el) { S.f = narrow({ bucket: el.getAttribute('data-b') || 'open' }); S.view = 'items'; render(); },
    godri: function (el) { S.f = narrow({ dri: C.personKey(el.getAttribute('data-name')), bucket: 'open' }); S.view = 'items'; render(); },
    gostatus: function (el) { S.f = narrow({ status: el.getAttribute('data-s') }); S.view = 'items'; render(); },
    // A Tracker cell: that person's items in that department, with that status (or overdue).
    gocell: function (el) {
      var name = el.getAttribute('data-name'), s = el.getAttribute('data-s');
      S.f = narrow({ status: s === '_overdue' || s === '_all' ? '' : s, bucket: s === '_overdue' ? 'overdue' : '', dept: el.getAttribute('data-dept') || '' });
      if (name) S.f[(el.getAttribute('data-by') || S.by) === 'central' ? 'central' : 'dri'] = C.personKey(name);
      S.view = 'items'; render();
    },
    setby: function (el) { S.by = el.getAttribute('data-by'); render(); },
    dpick: function (el) { openPicker(el); },
    dclear: function (el) { S.f[el.getAttribute('data-from')] = ''; S.f[el.getAttribute('data-to')] = ''; render(); var b = document.getElementById('dr_' + el.getAttribute('data-from')); if (b) b.focus(); },
    tog: function (el) { var k = el.getAttribute('data-k'); if (S.open[k]) delete S.open[k]; else { S.open[k] = 1; S.opening = k; } render(); },
    togall: function () {
      var ds = visibleDeptList(), all = ds.every(function (d) { return S.open['d:' + d]; });
      S.open = {}; if (!all) ds.forEach(function (d) { S.open['d:' + d] = 1; }); render();
    },
    open: function (el) { openItem(el.getAttribute('data-id')); },
    new: function () { openEditor(null); },
    freshnew: function () { forgetNew(); openEditor(null); },
    status: function (el) { openStatus(el.getAttribute('data-id')); },
    sort: function (el) {
      var k = el.getAttribute('data-k');
      S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : 1 };
      render();
    },
    clearf: function () { S.f = blankF(); render(); },
    mf: function (el) {
      var id = el.getAttribute('data-mf');
      if (mfSkip === id) { mfSkip = null; return; }
      mfSkip = null;
      mfOpen(el);
    },
    csv: function () {
      var ids = Object.keys(S.sel);
      var list = ids.length ? sorted(filtered()).filter(function (i) { return S.sel[i.id]; }) : sorted(filtered());
      copyText(csvFor(list));
    },
    selnone: function () { S.sel = {}; render(); },
    bulkdel: function () {
      var ids = Object.keys(S.sel);
      if (!confirm('Delete ' + ids.length + ' item(s)? This cannot be undone.')) return;
      api('POST', '/items/bulk-delete', { ids: ids }).then(function (r) { S.sel = {}; toast(r.deleted + ' deleted'); return refresh(); }).catch(fail);
    },
    delitem: function (el) {
      if (!confirm('Delete this item? This cannot be undone.')) return;
      api('DELETE', '/items/' + el.getAttribute('data-id')).then(function () { closeModal(); toast('Deleted'); return refresh(); }).catch(fail);
    },
    sendall: function () { sendReminders(null); },
    sendone: function (el) { sendReminders([el.getAttribute('data-name')]); },
    copymsg: function (el) {
      var r = C.buildReminders(S.items, S.cfg, S.today).filter(function (x) { return x.name === el.getAttribute('data-name'); })[0];
      if (r) { var m = C.reminderText(r, S.cfg, S.today, appUrl()); copyText(m.subject + '\n\n' + m.body); }
    },
    editcontact: function (el, e) { e.preventDefault(); openContact(el.getAttribute('data-name')); },
    delcontact: function (el) {
      if (!confirm('Remove this contact?')) return;
      api('DELETE', '/people/' + encodeURIComponent(el.getAttribute('data-key'))).then(refresh).catch(fail);
    },
    template: function () { copyText(TEMPLATE); },
    readpaste: function () {
      var rows = gridFilled();
      if (!rows.length) return toast('Paste or type some rows first');
      parseWorkbook([{ name: '', rows: [GRID_COLS].concat(rows.map(function (r) { return GRID_COLS.map(function (h, i) { return r[i] == null ? '' : r[i]; }); })) }]);
    },
    gridclear: function () { S.grid = []; gridRefresh([0, 0]); },
    upreset: function () { S.up = null; render(); },
    doupload: doUpload,
    setreset: function () { S.draft = null; render(); },
    setsave: saveSetup,
    setadd: function (el) {
      var kind = el.getAttribute('data-kind'), inp = $('#add_' + kind), v = inp.value.trim();
      if (!v) return;
      S.draft[kind].push({ orig: null, name: v });
      render();
    },
    setdel: function (el) {
      var kind = el.getAttribute('data-kind'), i = +el.getAttribute('data-i');
      var x = S.draft[kind][i];
      if (kind === 'depts' && x.orig && S.items.some(function (it) { return it.dept === x.orig; })) {
        return toast('"' + x.orig + '" still has tasks. Move or delete them first.');
      }
      if (kind === 'statuses' && S.draft.statuses.length === 1) return toast('Keep at least one status');
      if (kind === 'statuses' && x.orig && !confirm('Items with status "' + x.orig + '" will move to the first status. Continue?')) return;
      S.draft[kind].splice(i, 1);
      render();
    },
    setmove: function (el) {
      var arr = S.draft[el.getAttribute('data-kind')], i = +el.getAttribute('data-i'), j = i + (+el.getAttribute('data-d'));
      if (j < 0 || j >= arr.length) return;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t; render();
    },
    fmove: function (el) {
      var arr = S.draft.allFields, i = +el.getAttribute('data-i'), j = i + (+el.getAttribute('data-d'));
      if (j < 0 || j >= arr.length) return;
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t; render();
    },
    fdel: function (el) {
      var f = S.draft.allFields[+el.getAttribute('data-i')];
      if (!confirm('Delete the field "' + f.label + '"? Its values will no longer be shown or saved.')) return;
      S.draft.allFields.splice(+el.getAttribute('data-i'), 1); render();
    },
    fadd: function () {
      var label = $('#nf_label').value.trim(), type = $('#nf_type').value;
      if (!label) return toast('Enter a label');
      if (S.draft.allFields.length >= 40) return toast('At most 40 fields');
      var taken = Object.create(null); S.draft.allFields.forEach(function (f) { taken[f.key] = 1; });
      var f = { key: slugKey(label, taken), label: label, type: type };
      if (type === 'select') f.options = [];
      S.draft.allFields.push(f); render();
    },
    deldone: function () {
      if (!confirm('Delete every item marked "' + S.cfg.doneStatus + '"? This cannot be undone.')) return;
      api('POST', '/items/delete-done').then(function (r) { toast(r.deleted + ' deleted'); return refresh(); }).catch(fail);
    },
    delall: function () {
      var t = prompt('This deletes ALL action items and cannot be undone. Type DELETE to confirm.');
      if (t !== 'DELETE') return;
      api('POST', '/items/delete-all', { confirm: 'DELETE' }).then(function (r) { toast(r.deleted + ' deleted'); return refresh(); }).catch(fail);
    },
    quiet: function (el) {
      var s = el.getAttribute('data-s'), q = S.draft.quiet, i = q.indexOf(s);
      if (i === -1) q.push(s); else q.splice(i, 1);
      render();
    },
    ruleadd: function () {
      if (S.draft.taskMails.length >= 12) return toast('At most 12 task emails');
      S.draft.taskMails.push({ type: 'before', n: 2 }); render();
    },
    ruledel: function (el) { S.draft.taskMails.splice(+el.getAttribute('data-i'), 1); render(); },
    digestday: function (el) {
      var day = +el.getAttribute('data-d'), days = S.draft.digest.days, i = days.indexOf(day);
      if (i === -1) days.push(day); else days.splice(i, 1);
      days.sort(); render();
    },
    adduser: openAddUser,
    editnotes: function (el) { openNotes(el.getAttribute('data-id')); },
    chip: function (el) {
      var box = el.parentNode, all = $('[data-dept="*"]', box);
      if (el === all) $$('.chip', box).forEach(function (c) { c.classList.toggle('on', c === all); });
      else { el.classList.toggle('on'); all.classList.toggle('on', !$('.chip.on:not([data-dept="*"])', box)); }
    },
    udept: function (el) {
      var u = userById(el.getAttribute('data-id')), d = el.getAttribute('data-dept');
      var depts = d === '*' ? [] : u.departments.indexOf(d) !== -1 ? u.departments.filter(function (x) { return x !== d; }) : u.departments.concat([d]);
      updateUser(u.id, { departments: depts });
    },
    ureset: function (el) {
      var u = userById(el.getAttribute('data-id'));
      if (!confirm('Reset the password for ' + u.name + '? They will be logged out.')) return;
      api('POST', '/users/' + u.id + '/reset-password').then(function (r) { showLogin(u.email, r.tempPassword, 'Password reset'); loadUsers(); }).catch(fail);
    },
    uactive: function (el) {
      var u = userById(el.getAttribute('data-id'));
      if (u.active && !confirm('Deactivate ' + u.name + '? They will be logged out and cannot log in.')) return;
      updateUser(u.id, { active: !u.active });
    },
    copylogin: function () { copyText(S._login || ''); }
  };

  var ON = {
    pickadd: function (el) {
      var box = el.closest('.pick');
      if (!el.value) return;
      redrawPick(box, pickValues(box).concat(el.value), true);
      // Picking a DRI fills in their tagged Central team DRI, if none is chosen yet.
      var cbox = box.getAttribute('data-pick') === 'dri' && $('[data-pick="central"]', box.closest('form'));
      if (cbox && !pickValues(cbox).length) {
        var c = C.centralFor(pickValues(box).join(', '), S.centralTags);
        if (c) redrawPick(cbox, C.splitDRIs(c), false);
      }
    },
    filter: function (el) { S.f[el.getAttribute('data-k')] = el.value; render(); },
    facet: function (el) { S.f.fx[el.getAttribute('data-k')] = el.value; render(); },
    group: function (el) { S.group = el.value; render(); },
    sel: function (el) { if (el.checked) S.sel[el.getAttribute('data-id')] = 1; else delete S.sel[el.getAttribute('data-id')]; render(); },
    selall: function (el) {
      filtered().forEach(function (it) {
        if (!C.canEditDept(S.user, it.dept)) return;
        if (el.checked) S.sel[it.id] = 1; else delete S.sel[it.id];
      });
      render();
    },
    bulkstatus: function (el) {
      if (!el.value) return;
      api('POST', '/items/bulk-update', { ids: Object.keys(S.sel), status: el.value })
        .then(function (r) { toast(r.updated + ' updated'); return refresh(); }).catch(fail);
    },
    bulkdept: function (el) {
      if (!el.value) return;
      api('POST', '/items/bulk-update', { ids: Object.keys(S.sel), dept: el.value })
        .then(function (r) { toast(r.updated + ' moved'); S.sel = {}; return refresh(); }).catch(fail);
    },
    wc: function (el) {
      var n = C.countWords(el.value), out = $('[data-wc]', el.closest('form'));
      if (out) { out.textContent = n; out.parentNode.classList.toggle('err', n > 500); }
    },
    file: function (el) { if (el.files[0]) readFile(el.files[0]); },
    map: function (el) { var h = S.up.headers[+el.getAttribute('data-i')]; S.up.map[h] = el.value; render(); },
    fallback: function (el) { S.up.fallback = el.value; render(); },
    notify: function (el) { S.up.notify = el.checked; },
    setname: function (el) { S.draft[el.getAttribute('data-kind')][+el.getAttribute('data-i')].name = el.value; },
    donestatus: function (el) { S.draft.doneStatus = el.value; },
    freq: function (el) { S.draft.allFields[+el.getAttribute('data-i')].required = el.checked; },
    rulen: function (el) { S.draft.taskMails[+el.getAttribute('data-i')].n = parseInt(el.value, 10) || 0; },
    ruletype: function (el) { S.draft.taskMails[+el.getAttribute('data-i')].type = el.value; render(); },
    digeston: function (el) { S.draft.digest.on = el.checked; },
    mailhour: function (el) { S.draft.mailHour = +el.value; },
    etadays: function (el) { S.draft.defaultEtaDays = Math.max(0, parseInt(el.value, 10) || 0); },
    flabel: function (el) { S.draft.allFields[+el.getAttribute('data-i')].label = el.value; },
    ftype: function (el) {
      var f = S.draft.allFields[+el.getAttribute('data-i')];
      f.type = el.value;
      if (f.type === 'select' && !f.options) f.options = [];
      if (f.type !== 'select') delete f.options;
      render();
    },
    fopts: function (el) {
      S.draft.allFields[+el.getAttribute('data-i')].options = el.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    },
    fhide: function (el) { S.draft.allFields[+el.getAttribute('data-i')].hidden = el.checked; },
    soondays: function (el) { S.draft.soonDays = parseInt(el.value, 10) || 0; },
    sender: function (el) { S.draft.sender = el.value; },
    inclater: function (el) { S.draft.includeLater = el.checked; },
    ucentral: function (el) {
      var name = el.getAttribute('data-name'), central = el.value;
      el.disabled = true;
      api('PUT', '/central-tags', { name: name, central: central }).then(function (r) {
        S.centralTags = r.tags;
        toast(central ? name + ' → ' + central + (r.filled ? '. Added to ' + r.filled + (r.filled === 1 ? ' item' : ' items') + ' without one' : '') : 'Central team DRI removed for ' + name);
        return refresh();
      }).catch(function (e) { fail(e); render(); });
    },
    urole: function (el) {
      var u = userById(el.getAttribute('data-id')), role = el.value;
      var patch = { role: role };
      updateUser(u.id, patch);
    }
  };

  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || !ACT[el.getAttribute('data-act')]) return;
    if (el.tagName === 'A' && el.getAttribute('data-act') !== 'editcontact') return;
    // stat/list rows inside buttons etc.
    ACT[el.getAttribute('data-act')](el, e);
  });
  document.addEventListener('change', function (e) {
    var el = e.target.closest('[data-on-change]');
    if (el && ON[el.getAttribute('data-on-change')]) ON[el.getAttribute('data-on-change')](el, e);
  });
  document.addEventListener('input', function (e) {
    var el = e.target.closest('[data-on-input]');
    if (el && ON[el.getAttribute('data-on-input')]) ON[el.getAttribute('data-on-input')](el, e);
  });
  document.addEventListener('submit', function (e) {
    var form = e.target.closest('[data-form]');
    if (!form) return;
    e.preventDefault();
    FORMS[form.getAttribute('data-form')](form, e);
  });
  // Paste grid: a block pasted into a cell fills the grid from there; typing is kept as you go.
  document.addEventListener('paste', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('.xl input')) return;
    var text = (e.clipboardData || window.clipboardData).getData('text/plain') || '';
    if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // one value: an ordinary paste into this cell
    e.preventDefault();
    gridPaste(t, text);
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('.xl input')) return;
    gridSet(+t.getAttribute('data-r'), +t.getAttribute('data-c'), t.value);
    var tr = t.closest('tr'), cnt = $('#xl-count');
    if (tr) tr.classList.toggle('filled', rowFilled(gridRows()[+t.getAttribute('data-r')]));
    if (cnt) cnt.textContent = gridCount();
  });
  // Leaving a date cell writes the date as DD-MM-YYYY, or marks it red if it can't be read.
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('.xl input')) return;
    var r = +t.getAttribute('data-r'), c = +t.getAttribute('data-c');
    if (!GRID_DATE[GRID_COLS[c]]) return;
    var v = gridVal(c, t.value), bad = badDate(c, v);
    t.value = v; gridSet(r, c, v);
    t.parentNode.classList.toggle('bad', bad);
    if (bad) { t.title = 'Not a date. Use DD-MM-YYYY, e.g. 05-12-2026'; t.setAttribute('aria-invalid', 'true'); }
    else { t.removeAttribute('title'); t.removeAttribute('aria-invalid'); }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t.matches || !t.matches('.xl input') || e.altKey || e.ctrlKey || e.metaKey) return;
    var atStart = t.selectionStart === 0 && t.selectionEnd === 0, atEnd = t.selectionStart === t.value.length;
    var mv = e.key === 'Enter' ? [e.shiftKey ? -1 : 1, 0] : e.key === 'ArrowDown' ? [1, 0] : e.key === 'ArrowUp' ? [-1, 0] :
      e.key === 'ArrowLeft' && atStart ? [0, -1] : e.key === 'ArrowRight' && atEnd ? [0, 1] : null;
    if (!mv) return;
    e.preventDefault();
    gridMove(t, mv[0], mv[1]);
  });
  // Searchable dropdowns: any one-choice list with more than a handful of options opens as a
  // box you can type into; the list narrows to options containing what you type. Picking sets the
  // real <select> and fires its change event, so every filter and form keeps working unchanged.
  // Touch screens keep the phone's own picker.
  // The same box serves the filter buttons (mfButton), where several values can be ticked: the
  // list stays open while you tick, and the page filters at once.
  var SB = null, SB_MIN = 7, mfSkip = null;
  function sbWanted(sel) {
    return sel && sel.tagName === 'SELECT' && !sel.multiple && !sel.disabled && sel.options.length >= SB_MIN &&
      !(window.matchMedia && matchMedia('(pointer: coarse)').matches);
  }
  function sbAnchor() { return SB.mf ? document.querySelector('[data-mf="' + SB.mf + '"]') : SB.sel; }
  function sbClose(refocus) {
    if (!SB) return;
    var a = sbAnchor();
    if (a && SB.mf) a.classList.remove('open');
    SB.box.remove(); SB = null;
    if (refocus && a && document.contains(a)) a.focus();
  }
  function sbBox(label, typed, state) {
    sbClose(false);
    var box = document.createElement('div');
    box.className = 'sbox' + (state.mf ? ' multi' : '');
    box.innerHTML = '<input type="search" class="sbox-q" placeholder="Type to search…" aria-label="Search ' + esc(label || 'options') + '" autocomplete="off">' +
      '<div class="sbox-list" role="listbox"' + (state.mf ? ' aria-multiselectable="true"' : '') + '></div>';
    document.body.appendChild(box);
    SB = Object.assign(state, { box: box, input: $('.sbox-q', box), list: $('.sbox-list', box), shown: [], active: 0 });
    sbPlace();
    SB.input.value = typed || '';
    sbFilter(true);
    SB.input.focus();
  }
  function sbOpen(sel, typed) { sbBox(sel.getAttribute('aria-label'), typed, { sel: sel }); }
  function mfOpen(btn) {
    var id = btn.getAttribute('data-mf');
    if (!MF_OPTS[id]) return;
    sbBox(MF_OPTS[id].label, '', { mf: id });
    btn.classList.add('open');
  }
  // Options as [{value, label}], and whether each one is ticked.
  function sbItems() {
    if (!SB.mf) return [].filter.call(SB.sel.options, function (o) { return !o.disabled; }).map(function (o) { return { value: o.value, label: o.textContent, on: o.selected }; });
    var m = MF_OPTS[SB.mf], p = SB.mf.split(':'), cur = fv(fkey(p[0], p[1]));
    return [{ value: '', label: m.all, on: !cur.length }].concat(m.opts.map(function (o) { return { value: o[0], label: o[1], on: cur.indexOf(o[0]) !== -1 }; }));
  }
  function sbPlace() {
    var a = sbAnchor();
    if (!a) return sbClose(false);
    var r = a.getBoundingClientRect(), w = Math.max(r.width, 220), h = Math.min(360, window.innerHeight * 0.6);
    var below = window.innerHeight - r.bottom > h + 12 || r.top < h + 12;
    SB.box.style.width = w + 'px';
    SB.box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    SB.box.style.top = below ? (r.bottom + 6) + 'px' : '';
    SB.box.style.bottom = below ? '' : (window.innerHeight - r.top + 6) + 'px';
  }
  function sbFilter(first, keepActive) {
    var low = function (s) { return String(s).toLowerCase(); }, q = low(SB.input.value).trim();
    var items = sbItems();
    SB.shown = items.filter(function (o) { return !q || low(o.label).indexOf(q) !== -1; });
    // Options that start with what you typed come first.
    if (q) SB.shown.sort(function (a, b) { return (low(a.label).indexOf(q) !== 0) - (low(b.label).indexOf(q) !== 0); });
    if (!keepActive) {
      var at = first ? SB.shown.map(function (o) { return o.on; }).indexOf(true) : -1;
      SB.active = q ? 0 : Math.max(0, at);
    }
    SB.list.innerHTML = SB.shown.length ? SB.shown.map(function (o, i) {
      var t = o.label, k = q ? low(t).indexOf(q) : -1;
      var label = k === -1 ? esc(t) : esc(t.slice(0, k)) + '<mark>' + esc(t.slice(k, k + q.length)) + '</mark>' + esc(t.slice(k + q.length));
      return '<div class="sbox-o' + (o.value === '' ? ' empty' : '') + (o.on ? ' on' : '') + '" role="option" aria-selected="' + o.on + '" data-i="' + i + '">' +
        (SB.mf && o.value !== '' ? '<i class="sbox-cb" aria-hidden="true"></i>' : '') + '<span>' + label + '</span></div>';
    }).join('') : '<div class="sbox-none">No matches</div>';
    sbMark();
  }
  function sbMark() {
    [].forEach.call(SB.list.children, function (el, i) { el.classList.toggle('act', i === SB.active); });
    var a = SB.list.children[SB.active];
    // Scroll only the list itself: scrolling the page would close the box.
    var L = SB.list;
    if (a && a.offsetTop < L.scrollTop) L.scrollTop = a.offsetTop;
    else if (a && a.offsetTop + a.offsetHeight > L.scrollTop + L.clientHeight) L.scrollTop = a.offsetTop + a.offsetHeight - L.clientHeight;
  }
  function sbPick(i) {
    var o = SB.shown[i];
    if (!o) return;
    if (SB.mf) {
      // Tick or untick; "All …" clears the filter. The list stays open.
      var p = SB.mf.split(':'), cur = fv(fkey(p[0], p[1]));
      fset(p[0], p[1], o.value === '' ? '' : fpack(o.on ? cur.filter(function (v) { return v !== o.value; }) : cur.concat(o.value)));
      var top = SB.list.scrollTop;
      render();
      if (!SB) return;
      var a = sbAnchor();
      if (a) a.classList.add('open');
      sbPlace();
      sbFilter(false, true);
      SB.list.scrollTop = top;
      sbMark();
      SB.input.focus();
      return;
    }
    var sel = SB.sel;
    sbClose(true);
    if (sel.value === o.value && o.on) return;
    sel.value = o.value;
    sel.dispatchEvent(new Event('input', { bubbles: true }));
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }
  document.addEventListener('mousedown', function (e) {
    if (SB && !SB.box.contains(e.target)) {
      var a = sbAnchor(), same = a && (e.target === a || a.contains(e.target));
      if (same && SB.mf) mfSkip = SB.mf;
      sbClose(false);
      if (same) { e.preventDefault(); return; }
    }
    if (e.button !== 0 || !sbWanted(e.target)) return;
    e.preventDefault();
    e.target.focus();
    sbOpen(e.target, '');
  }, true);
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (SB && t === SB.input) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (SB.shown.length) { SB.active = (SB.active + (e.key === 'ArrowDown' ? 1 : -1) + SB.shown.length) % SB.shown.length; sbMark(); }
      } else if (e.key === 'Enter') { e.preventDefault(); sbPick(SB.active); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); sbClose(true); }
      else if (e.key === 'Tab') sbClose(false);
      return;
    }
    if (!sbWanted(t) || e.ctrlKey || e.metaKey) return;
    var printable = e.key.length === 1 && !e.altKey && e.key !== ' ';
    if (printable || e.key === 'Enter' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown')) {
      e.preventDefault();
      sbOpen(t, printable ? e.key : '');
    }
  }, true);
  document.addEventListener('input', function (e) { if (SB && e.target === SB.input) sbFilter(false); }, true);
  document.addEventListener('click', function (e) {
    var o = SB && e.target.closest && e.target.closest('.sbox-o');
    if (o) sbPick(+o.getAttribute('data-i'));
  });
  document.addEventListener('mousemove', function (e) {
    var o = SB && e.target.closest && e.target.closest('.sbox-o');
    if (o && +o.getAttribute('data-i') !== SB.active) { SB.active = +o.getAttribute('data-i'); sbMark(); }
  });
  // A filter list follows its button when the page moves; a form dropdown just closes.
  document.addEventListener('scroll', function (e) { if (SB && !SB.box.contains(e.target)) { if (SB.mf) sbPlace(); else sbClose(false); } }, true);
  window.addEventListener('resize', function () { sbClose(false); });

  // Escape closes the form, but not while a dropdown in it is open: then it only closes the list.
  function listOpen() { if (SB) return true; try { return !!document.querySelector('select:open'); } catch (x) { return false; } } // :open is new; older browsers throw
  var listWasOpen = false;
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') listWasOpen = listOpen(); }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !modalOpen() || e.defaultPrevented || listWasOpen || listOpen() || DP) return;
    closeModal();
  });

  // Board drag and drop
  var dragId = null;
  document.addEventListener('dragstart', function (e) {
    var card = e.target.closest && e.target.closest('.kcard');
    if (!card) return;
    dragId = card.getAttribute('data-id');
    requestAnimationFrame(function () { card.classList.add('dragging'); });
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', dragId); } catch (x) { /* ignore */ }
  });
  document.addEventListener('dragover', function (e) {
    var col = e.target.closest && e.target.closest('[data-drop]');
    if (!col || !dragId) return;
    e.preventDefault();
    $$('.col.drop').forEach(function (c) { if (c !== col) c.classList.remove('drop'); });
    col.classList.add('drop');
  });
  document.addEventListener('drop', function (e) {
    var col = e.target.closest && e.target.closest('[data-drop]');
    $$('.col.drop').forEach(function (c) { c.classList.remove('drop'); });
    if (!col || !dragId) return;
    e.preventDefault();
    var id = dragId, status = col.getAttribute('data-drop'), it = itemById(id);
    dragId = null;
    if (!it || it.v.status === status) return;
    if (!C.canSetStatus(S.user, it.dept, status, S.cfg)) return toast('Only an editor can move an item back to ' + statusOptions()[0]);
    if (S.user.role === 'edit') return openStatus(id, status); // Edit users add a note
    api('PATCH', '/items/' + id + '/status', { status: status, note: '' }).then(function () { flashId = id; toast('Moved to ' + status); return refresh(); }).catch(fail);
  });
  document.addEventListener('dragend', function () {
    dragId = null;
    $$('.col.drop, .kcard.dragging').forEach(function (c) { c.classList.remove('drop', 'dragging'); });
  });

  // Pick up changes from other users every 30 s when idle.
  setInterval(function () {
    if (!S.user || S.user.mustChangePassword || document.visibilityState !== 'visible' || modalOpen()) return;
    if (['upload', 'setup', 'users'].indexOf(S.view) !== -1) return;
    var a = document.activeElement;
    if (a && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) return;
    loadData().then(render).catch(function () { /* stay quiet */ });
  }, 30000);

  boot();
})();

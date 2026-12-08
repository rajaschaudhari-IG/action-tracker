/* Light / dark / system theme. Loaded in <head> without defer so the right colours are set
 * before the first paint (no white flash in dark mode). The choice is kept in this browser only. */
(function () {
  // GitHub Pages can't send a header that forbids framing, so refuse to run inside another site's
  // frame (clickjacking): the page stays hidden there, so there is nothing to trick anyone into clicking.
  try {
    if (window.top !== window.self) {
      window.__framed = true;
      document.documentElement.style.display = 'none';
      try { window.top.location = window.self.location.href; } catch (e) { /* blocked by sandbox */ }
    }
  } catch (e) { window.__framed = true; document.documentElement.style.display = 'none'; }
  var KEY = 'tracker.theme', root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  var mem = null; // used when the browser blocks storage (some private modes)
  function pref() {
    var p = mem;
    try { p = localStorage.getItem(KEY); } catch (e) { /* storage blocked */ }
    return p === 'light' || p === 'dark' ? p : 'system';
  }
  function apply() {
    var p = pref(), dark = p === 'dark' || (p === 'system' && !!(mq && mq.matches));
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    root.setAttribute('data-theme-pref', p);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0d1410' : '#2ba36b');
  }
  function set(p) {
    mem = p === 'system' ? null : p;
    try { if (p === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, p); } catch (e) { /* kept in memory only */ }
    apply();
  }

  window.TrackerTheme = { get: pref, set: set, isDark: function () { return root.getAttribute('data-theme') === 'dark'; } };
  apply();
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', apply);
    else if (mq.addListener) mq.addListener(apply);
  }
})();

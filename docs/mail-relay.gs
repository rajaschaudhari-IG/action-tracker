/**
 * Mail relay for the Action Item Tracker.
 *
 * Render's free plan blocks outgoing SMTP, so the tracker sends email through this script instead.
 * It runs in the sending Google account and sends with that account's Gmail, so emails come from
 * that address as usual.
 *
 * Setup (once, signed in as the sending account):
 *  1. Open https://script.google.com → New project. Replace the code with this file.
 *  2. Project Settings (gear) → Script Properties → Add property:
 *       RELAY_SECRET = a long random string (the same value goes in MAIL_RELAY_SECRET on Render).
 *  3. Deploy → New deployment → type "Web app". Execute as: Me. Who has access: Anyone.
 *     Deploy, allow the permissions Google asks for, and copy the Web app URL (ends in /exec).
 *  4. On Render → Environment: MAIL_RELAY_URL = that URL, MAIL_RELAY_SECRET = the same secret.
 *
 * After changing this code, use Deploy → Manage deployments → Edit → New version, so the URL stays.
 */
function doPost(e) {
  var secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'Bad request' }); }
  if (!secret || secret.length < 24 || d.secret !== secret) return out({ ok: false, error: 'Wrong secret' });
  var email = /^[^\s@?&#%"<>,;:()\[\]\\]+@[^\s@?&#%"<>,;:()\[\]\\]+\.[a-z]{2,}$/i;
  if (!email.test(String(d.to || ''))) return out({ ok: false, error: 'Bad recipient' });
  var opts = {};
  if (d.name) opts.name = String(d.name).slice(0, 80);
  if (d.replyTo && email.test(String(d.replyTo))) opts.replyTo = d.replyTo;
  try {
    GmailApp.sendEmail(d.to, String(d.subject || '').slice(0, 300), String(d.text || '').slice(0, 100000), opts);
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  }
  return out({ ok: true, left: MailApp.getRemainingDailyQuota() });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Action tracker mail relay. Render's free plan blocks outgoing email, so the tracker queues its
// emails and this script, running in the sending Google account, collects them every hour and
// sends them with this account's Gmail. It calls the tracker, so it needs no web address of its own.
// After sending it adds the Gmail label "Action tracker" to the tracker's threads. It never deletes,
// moves or archives any email.
// Setup: Project Settings > Script Properties > RELAY_SECRET = the same value as MAIL_RELAY_SECRET
// on Render. Then run setup() once from the editor and allow the permissions it asks for.
var API = 'https://action-tracker-lvwv.onrender.com';

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'relay') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('relay').timeBased().everyHours(1).create();
  relay();
}

function relay() {
  var start = Date.now();
  var total = 0;
  while (Date.now() - start < 4 * 60 * 1000) {
    var mails = call('/api/relay/claim', {}).mails || [];
    if (!mails.length) break;
    var sent = [];
    var failed = [];
    mails.forEach(function (m) {
      var opts = {};
      if (m.name) opts.name = m.name;
      if (m.replyTo) opts.replyTo = m.replyTo;
      if (m.html) opts.htmlBody = m.html; // the themed email; m.text stays as the plain-text part
      try {
        GmailApp.sendEmail(m.to, m.subject, m.text, opts);
        sent.push(m.id);
      } catch (e) {
        failed.push({ id: m.id, error: String((e && e.message) || e) });
      }
    });
    call('/api/relay/done', { sent: sent, failed: failed });
    total += sent.length;
    if (failed.length) break;
  }
  console.log('Sent ' + total + ' email(s)');
  try { labelTracker(); } catch (e) { console.log('Labelling skipped: ' + e.message); }
}

// Puts tracker emails (sent ones and the replies to them) under the "Action tracker" label.
// Only adds a label: nothing is moved, archived or deleted.
function labelTracker() {
  var label = GmailApp.getUserLabelByName('Action tracker') || GmailApp.createLabel('Action tracker');
  // Gmail search ignores "[#", so take this account's recent conversations and keep the tagged ones.
  var threads = GmailApp.search('from:me newer_than:2d', 0, 300).filter(function (t) {
    return /\[#([0-9a-f]{8}|review)\]/i.test(t.getFirstMessageSubject());
  });
  if (threads.length) label.addToThreads(threads);
  console.log('Labelled ' + threads.length + ' thread(s)');
}

// The free tracker sleeps when idle and takes up to a minute to wake, so retry a few times.
function call(path, body) {
  var secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
  if (!secret) throw new Error('Set RELAY_SECRET in Project Settings > Script Properties');
  var last;
  for (var i = 0; i < 4; i++) {
    try {
      var r = UrlFetchApp.fetch(API + path, {
        method: 'post',
        contentType: 'application/json',
        headers: { Authorization: 'Bearer ' + secret },
        payload: JSON.stringify(body),
        muteHttpExceptions: true
      });
      var code = r.getResponseCode();
      if (code === 200) return JSON.parse(r.getContentText());
      if (code === 401) throw new Error('The tracker refused the secret: RELAY_SECRET must match MAIL_RELAY_SECRET on Render');
      last = new Error(path + ' answered HTTP ' + code);
    } catch (e) {
      if (String(e.message).indexOf('refused the secret') !== -1) throw e;
      last = e;
    }
    Utilities.sleep(20000);
  }
  throw last;
}

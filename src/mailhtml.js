'use strict';
// HTML versions of the tracker's emails: neutral grey page, a dark grey header, and the brand green and yellow as accents. Every email also keeps
// its plain-text version (src/mailer.js) for clients that show text only.
// Email clients drop <style> blocks, web fonts and SVG unevenly, so this uses tables and inline
// styles only, and no emoji (Gmail's Apps Script garbles them in plain text).
const Core = require('../shared/core');

const C = {
  green: '#2e9264', greenSoft: '#e6f3ec', yellow: '#f2cd31', yellowSoft: '#fdf3d1', yellowInk: '#5b4400', head: '#212121',
  page: '#cccccc', card: '#ffffff', text: '#1a1a1a', text2: '#3d3d3d', text3: '#555555',
  line: '#e0e0e0', raised: '#f4f4f4', foot: '#3d3d3d',
  late: '#d64545', lateSoft: '#fbe9e9', today: '#c2700e', todaySoft: '#fbefe0',
  soon: '#a87a00', soonSoft: '#fbf3da', later: '#737373', laterSoft: '#eeeeee'
};
const TONES = {
  late: [C.late, C.lateSoft], today: [C.today, C.todaySoft], soon: [C.soon, C.soonSoft],
  later: [C.later, C.laterSoft], green: [C.green, C.greenSoft]
};
// Headings in Alata, text in Roboto. Clients that block web fonts (Gmail, Outlook) fall back to Arial.
const HEAD = "Alata,Roboto,Helvetica,Arial,sans-serif";
const FONT = "Roboto,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const MONO = "'Roboto Mono',Consolas,'Courier New',monospace";

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || 'there'; }
// Only http(s) links go into an href.
function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }

function dueInfo(due, today) {
  if (!Core.isISODate(due)) return { text: 'No ETA', tone: 'later' };
  const d = Core.diffDays(due, today);
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} late · was due ${Core.fmtShort(due)}`, tone: 'late' };
  if (d === 0) return { text: 'Due today', tone: 'today' };
  if (d === 1) return { text: `Due tomorrow · ${Core.fmtShort(due)}`, tone: 'soon' };
  return { text: `Due ${Core.fmtShort(due)}`, tone: d <= 3 ? 'soon' : 'later' };
}

function pill(text, tone) {
  const [fg, bg] = TONES[tone] || TONES.later;
  return `<span style="display:inline-block;padding:2px 8px;border-radius:999px;background:${bg};color:${fg};font-size:12px;line-height:18px;font-weight:600;white-space:nowrap">${esc(text)}</span>`;
}
function dot(tone) {
  const fg = (TONES[tone] || TONES.later)[0];
  return `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${fg};margin-right:8px;vertical-align:middle"></span>`;
}

// One task as a card: the topic, where it is from, its ETA.
function itemCard(it, today, opts) {
  const v = it.v || {};
  const due = dueInfo(v.due, today);
  const where = [opts.showDept === false ? null : it.dept, v.f_city, v.f_business].filter(Boolean).join(' · ');
  const extra = [];
  if (opts.withDri) extra.push(`DRI: ${v.dri || 'not set'}`);
  if (opts.central && v.central) extra.push(`${opts.centralLabel || 'Central team DRI'}: ${v.central}`);
  return `<tr><td style="padding:0 0 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:${C.card};border:1px solid ${C.line};border-radius:8px">
<tr><td style="padding:12px 14px">
<div style="font-size:15px;line-height:21px;font-weight:600;color:${C.text}">${esc(v.topic || '')}</div>
${where ? `<div style="font-size:13px;line-height:19px;color:${C.text3};margin-top:2px">${esc(where)}</div>` : ''}
${extra.length ? `<div style="font-size:13px;line-height:19px;color:${C.text3};margin-top:2px">${esc(extra.join(' · '))}</div>` : ''}
<div style="margin-top:8px">${pill(due.text, due.tone)}&nbsp;${pill(v.status || 'No status', 'green')}${opts.tag ? `&nbsp;<span style="font-family:${MONO};font-size:12px;color:${C.text3};white-space:nowrap">#${esc(String(it.id).slice(0, 8))}</span>` : ''}</div>
</td></tr></table>
</td></tr>`;
}

function section(title, tone, items, today, opts) {
  if (!items.length) return '';
  return `<tr><td style="padding:20px 0 10px;font-family:${HEAD};font-size:13px;line-height:16px;font-weight:400;letter-spacing:.04em;color:${C.text2}">${dot(tone)}${esc(title)} <span style="color:${C.text3};font-weight:600">(${items.length})</span></td></tr>
${items.map((it) => itemCard(it, today, opts)).join('')}`;
}

function detailsTable(rows) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:${C.raised};border:1px solid ${C.line};border-radius:8px">
${rows.map(([k, val], i) => `<tr><td style="padding:9px 14px;${i ? `border-top:1px solid ${C.line};` : ''}font-size:13px;color:${C.text3};width:38%;vertical-align:top">${esc(k)}</td><td style="padding:9px 14px;${i ? `border-top:1px solid ${C.line};` : ''}font-size:14px;color:${C.text};font-weight:500">${val}</td></tr>`).join('')}
</table>`;
}

function helpBox(lines, example) {
  return `<tr><td style="padding:20px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;background:${C.yellowSoft};border-radius:8px">
<tr><td style="padding:14px 16px;font-size:13px;line-height:20px;color:${C.yellowInk}">
${lines.map(esc).join('<br>')}
${example ? `<div style="margin-top:8px;padding:8px 10px;background:#ffffff;border-radius:6px;font-family:${MONO};font-size:12px;color:${C.text}">${esc(example)}</div>` : ''}
</td></tr></table>
</td></tr>`;
}

// The whole email: header band, white card, button, footer.
function page({ preheader, greeting, lead, body, appUrl, sender }) {
  const url = safeUrl(appUrl);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><link href="https://fonts.googleapis.com/css2?family=Alata&family=Roboto:wght@400;500;700&display=swap" rel="stylesheet"><title>Action Item Tracker</title></head>
<body style="margin:0;padding:0;background:${C.page};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;font-family:${FONT};color:${C.text}">
<tr><td style="background:${C.head};border-radius:12px 12px 0 0;padding:18px 24px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:28px;height:28px;background:${C.yellow};border-radius:7px;text-align:center;vertical-align:middle;font-size:17px;line-height:28px;font-weight:700;color:${C.green}">&#10003;</td>
<td style="padding-left:10px;font-family:${HEAD};font-size:17px;font-weight:400;color:#ffffff">Action Item Tracker</td>
</tr></table>
</td></tr>
<tr><td style="height:4px;background:${C.yellow};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="background:${C.card};border:1px solid ${C.line};border-top:0;border-radius:0 0 12px 12px;padding:28px 24px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font-family:${HEAD};font-size:18px;line-height:26px;color:${C.text}">${esc(greeting)}</td></tr>
<tr><td style="padding-top:8px;font-size:15px;line-height:23px;color:${C.text2}">${esc(lead)}</td></tr>
${body}
${url ? `<tr><td style="padding:24px 0 0"><a href="${esc(url)}" style="display:inline-block;background:${C.green};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;line-height:20px;padding:11px 20px;border-radius:8px">Open the tracker</a></td></tr>` : ''}
<tr><td style="padding:24px 0 0;font-size:14px;line-height:21px;color:${C.text2}">Thanks,<br><span style="color:${C.text};font-weight:600">${esc(sender || 'PMO')}</span></td></tr>
</table>
</td></tr>
<tr><td style="padding:16px 8px 0;text-align:center;font-size:12px;line-height:18px;color:${C.foot}">You get this email because you are a DRI in the Action Item Tracker.</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

// The digest / "Send now" reminder: every open item for one DRI, grouped by how urgent it is.
function reminderHtml(r, cfg, today, appUrl) {
  const soonDays = cfg.soonDays == null ? 3 : cfg.soonDays;
  const counts = [
    [r.overdue.length, 'overdue', 'late'], [r.today.length, 'due today', 'today'], [r.soon.length, `due in the next ${soonDays} days`, 'soon']
  ].filter((c) => c[0]).map((c) => pill(`${c[0]} ${c[1]}`, c[2])).join('&nbsp;');
  const centralLabel = ((cfg.fields || []).find((f) => f.key === 'central') || {}).label;
  let body = counts ? `<tr><td style="padding-top:14px">${counts}</td></tr>` : '';
  body += section('OVERDUE', 'late', r.overdue, today, {});
  body += section('DUE TODAY', 'today', r.today, today, {});
  body += section(`DUE IN THE NEXT ${soonDays} DAYS`, 'soon', r.soon, today, {});
  if (cfg.includeLater) {
    body += section('OTHER OPEN ITEMS', 'later', r.later.concat(r.nodate), today, {});
    body += section('ON HOLD', 'later', r.ongoing, today, {});
  }
  body += section(`TO FOLLOW UP AS ${String(centralLabel || 'Central team DRI').toUpperCase()}`, 'today', r.follow, today, { withDri: true });
  body += helpBox(['Please update the status, or share a revised ETA for anything at risk.',
    "To add an update to one item, reply to that item's own email."]);
  return page({
    preheader: `${r.overdue.length} overdue, ${r.today.length} due today`,
    greeting: `Hi ${firstName(r.name)},`,
    lead: `Your open action items as of ${Core.fmtLong(today)}.`,
    body, appUrl, sender: cfg.sender
  });
}

// One task: its details in a table, and how to reply.
function taskHtml({ lead, it, rows, help, example, name, cfg, today, appUrl }) {
  const due = dueInfo(it.v.due, today);
  const body = `<tr><td style="padding:18px 0 0">
<div style="font-family:${HEAD};font-size:19px;line-height:26px;font-weight:400;color:${C.text};margin-bottom:8px">${esc(it.v.topic || '')}</div>
<div style="margin-bottom:14px">${pill(due.text, due.tone)}&nbsp;${pill(it.v.status || 'No status', 'green')}</div>
${detailsTable(rows.map(([k, val]) => [k, esc(val)]))}
</td></tr>${helpBox(help, example)}`;
  return page({ preheader: lead, greeting: `Hi ${firstName(name)},`, lead, body, appUrl, sender: cfg.sender });
}

// Several tasks from one review: a card each, with the tag to use in a reply.
function groupHtml({ lead, list, showDept, footRows, help, example, name, cfg, today, appUrl }) {
  const centralLabel = ((cfg.fields || []).find((f) => f.key === 'central') || {}).label;
  let body = `<tr><td style="padding:16px 0 0"></td></tr>`;
  body += list.map((it) => itemCard(it, today, { showDept, central: true, centralLabel, tag: true })).join('');
  if (footRows.length) body += `<tr><td style="padding:6px 0 0">${detailsTable(footRows.map(([k, val]) => [k, esc(val)]))}</td></tr>`;
  body += helpBox(help, example);
  return page({ preheader: lead, greeting: `Hi ${firstName(name)},`, lead, body, appUrl, sender: cfg.sender });
}

module.exports = { reminderHtml, taskHtml, groupHtml, esc };

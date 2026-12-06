// בדיקה יומית: שולחת התראות Push לטלפונים ומייל מסכם על סיומי חוזים ואופציות.
// רץ ב-GitHub Actions (.github/workflows/notify.yml) פעם ביום בבוקר.
// נכנס לחשבון המערכת (BOT_EMAIL) וקורא מ-Firestore לפי כללי ההרשאות.
// כל התראה נרשמת ב-rentals/_notifLog, כך שהיא נשלחת פעם אחת בלבד.
import webpush from 'web-push';
import nodemailer from 'nodemailer';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../alerts-core.js');

const PROJECT = 'cash-control-f2fcf';
const API_KEY = 'AIzaSyA2SjGc2-hw_McCb5Lnprm1dMOaQ6-oEdU';           // מפתח ה-Web הציבורי של Firebase
const VAPID_PUBLIC = 'BERuj--NO4Pgz_g-vp6SAnFzfDcdvScK3cAEiHx7dgRzbWA7bRvJJiiBXBjlwGVu2RzfFc4HraO2SBykoz6ITpA';
const SITE = process.env.SITE_URL || 'https://dudu2203.github.io/rentals-dashboard/';
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const TEST = process.env.TEST === 'true', DRY = process.env.DRY_RUN === 'true';
const env = k => { const v = process.env[k]; if (!v) throw new Error(`חסר ${k}`); return v; };

// ---- Firestore REST ----
const dec = v => v == null ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue
  : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? v.timestampValue : 'nullValue' in v ? null
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(dec) : 'mapValue' in v ? decMap(v.mapValue.fields) : null;
const decMap = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, dec(v)]));
const enc = v => v == null ? { nullValue: null } : typeof v === 'string' ? { stringValue: v } : typeof v === 'boolean' ? { booleanValue: v }
  : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
  : Array.isArray(v) ? { arrayValue: { values: v.map(enc) } } : { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) } };
let token = '';
const H = () => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' });
async function list(coll) {
  const out = []; let page = '';
  do {
    const r = await fetch(`${BASE}/${coll}?pageSize=300${page ? '&pageToken=' + page : ''}`, { headers: H() });
    if (!r.ok) throw new Error(`קריאת ${coll} נכשלה: ${r.status} ${await r.text()}`);
    const j = await r.json(); (j.documents || []).forEach(d => out.push({ id: d.name.split('/').pop(), ...decMap(d.fields) })); page = j.nextPageToken || '';
  } while (page);
  return out;
}
async function patch(path, field, value) {
  if (DRY) { console.log(`[dry] ${path}.${field}`); return; }
  const r = await fetch(`${BASE}/${path}?updateMask.fieldPaths=${field}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ fields: { [field]: enc(value) } }) });
  if (!r.ok) throw new Error(`כתיבה ל-${path} נכשלה: ${r.status} ${await r.text()}`);
}

// ---- שליחה ----
async function pushAll(subs, payload) {
  const dead = [];
  let ok = 0;
  for (const [id, s] of Object.entries(subs)) {
    if (DRY) { console.log('[dry] push', s.email, payload.title); continue; }
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 86400 }); ok++; }
    catch (e) { console.warn('push נכשל', id, e.statusCode); if (e.statusCode === 404 || e.statusCode === 410) dead.push(id); }
  }
  return { ok, dead };
}
const escH = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function mail(to, subject, items, intro) {
  if (!to.length) { console.log('אין נמעני מייל'); return; }
  if (!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD) { console.log('מייל לא הוגדר (GMAIL_USER / GMAIL_APP_PASSWORD)'); return; }
  const rows = items.map(x => `<tr><td style="padding:10px 12px;border-bottom:1px solid #e4e8f1"><b style="color:#1a1d29">${escH(x.title)}</b><br><span style="color:#646b7d;font-size:13px">${escH(x.body)}</span></td></tr>`).join('');
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:620px;margin:auto;background:#f3f5fa;padding:20px">
    <div style="background:#1e2a4a;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-size:18px;font-weight:bold">שכירויות נכסים</div>
    <div style="background:#fff;padding:16px 20px;border-radius:0 0 12px 12px">
      <p style="margin:0 0 12px;color:#1a1d29">${escH(intro)}</p>
      <table style="width:100%;border-collapse:collapse">${rows}</table>
      <p style="margin:16px 0 0"><a href="${SITE}?tab=alerts" style="background:#3b5bdb;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">פתיחת המערכת</a></p>
    </div></div>`;
  if (DRY) { console.log('[dry] mail', to, subject, items.length); return; }
  const t = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD } });
  await t.sendMail({ from: `"שכירויות נכסים" <${process.env.GMAIL_USER}>`, to: to.join(', '), subject, html,
    text: intro + '\n\n' + items.map(x => `• ${x.title}\n  ${x.body}`).join('\n') + `\n\n${SITE}` });
  console.log('נשלח מייל ל-' + to.join(', '));
}

// ---- ראשי ----
const lr = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: env('BOT_EMAIL'), password: env('BOT_PASSWORD'), returnSecureToken: true }) });
if (!lr.ok) throw new Error('הכניסה לחשבון המערכת נכשלה: ' + lr.status);
token = (await lr.json()).idToken;
webpush.setVapidDetails('mailto:' + (process.env.GMAIL_USER || 'noreply@example.com'), VAPID_PUBLIC, env('VAPID_PRIVATE_KEY'));

const docs = await list('rentals');
const byId = Object.fromEntries(docs.map(d => [d.id, d]));
const settings = { warnDays: 90, alertMonths: 12, notifyEmails: [], ...(byId._settings || {}) };
const subs = byId._push?.subs || {};
const sent = byId._notifLog?.sent || {};
const firstRun = !byId._notifLog;
const props = docs.filter(d => d.id.startsWith('p'));
const t = core.todayIL();
console.log(`${props.length} נכסים · ${Object.keys(subs).length} מכשירים · ${settings.notifyEmails.length} מיילים · ${t}`);

let pushPayloads = [], mailItems = [], subject = '', intro = '';
if (TEST) {
  pushPayloads = [{ title: 'שכירויות: התראת בדיקה', body: 'אם קיבלת את זה, ההתראות לטלפון עובדות.', tag: 'test' }];
  mailItems = [{ title: 'מייל בדיקה', body: 'אם קיבלת את זה, ההתראות במייל עובדות.' }];
  subject = 'שכירויות: מייל בדיקה'; intro = 'זה מייל בדיקה ממערכת השכירויות.';
} else {
  const due = props.flatMap(p => core.notifyPoints(p, settings, t)).filter(x => !sent[x.id]);
  due.forEach(x => { sent[x.id] = t; });
  if (firstRun) {
    // הפעלה ראשונה: סיכום אחד של כל מה שפתוח עכשיו, במקום הצפה בהתראות ישנות
    const open = props.flatMap(p => core.eventsOf(p, settings, t)).filter(e => ['overdue', 'crit', 'warn'].includes(e.lvl))
      .sort((a, b) => a.days - b.days);
    if (open.length) {
      pushPayloads = [{ title: `שכירויות: ${open.length} אירועים ב-${settings.alertMonths} החודשים הקרובים`, body: open.slice(0, 3).map(e => `${e.p.branch} ${e.p.name}`).join(' · '), tag: 'summary', badge: open.length }];
      mailItems = open.map(e => ({ title: `${e.p.branch} ${e.p.name}: ${e.type} (${core.fmtDate(e.date)})`, body: e.action }));
      subject = `שכירויות: ${open.length} אירועים פתוחים`; intro = `ההתראות הופעלו. אלה האירועים שפתוחים כרגע ב-${settings.alertMonths} החודשים הקרובים:`;
    }
  } else if (due.length) {
    pushPayloads = due.length <= 3 ? due.map(x => ({ title: x.title, body: x.body, tag: x.id, badge: due.length }))
      : [{ title: `שכירויות: ${due.length} התראות חדשות`, body: due.slice(0, 3).map(x => x.title).join(' · '), tag: 'summary', badge: due.length }];
    mailItems = due.map(x => ({ title: x.title, body: x.body }));
    subject = due.length === 1 ? `שכירויות: ${due[0].title}` : `שכירויות: ${due.length} התראות חדשות`;
    intro = 'התראות חדשות על חוזי השכירות:';
  }
}

let dead = [];
for (const p of pushPayloads) { const r = await pushAll(subs, { ...p, url: SITE + '?tab=alerts' }); dead.push(...r.dead); console.log(`push "${p.title}" → ${r.ok} מכשירים`); }
if (mailItems.length) await mail(settings.notifyEmails || [], subject, mailItems, intro);
if (!pushPayloads.length && !mailItems.length) console.log('אין התראות חדשות היום');

if (!TEST) await patch('rentals/_notifLog', 'sent', sent);
dead = [...new Set(dead)];
if (dead.length) { dead.forEach(id => delete subs[id]); await patch('rentals/_push', 'subs', subs); console.log(`הוסרו ${dead.length} מכשירים שכבר לא רשומים`); }

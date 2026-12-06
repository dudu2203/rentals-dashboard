/* דשבורד שכירויות — לוגיקה ראשית */
'use strict';

// ---------- הגדרות ----------
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyA2SjGc2-hw_McCb5Lnprm1dMOaQ6-oEdU',
  authDomain: 'cash-control-f2fcf.firebaseapp.com',
  projectId: 'cash-control-f2fcf',
  storageBucket: 'cash-control-f2fcf.firebasestorage.app',
  messagingSenderId: '904413418234',
  appId: '1:904413418234:web:de6148ae918267dfdaef43',
};
const COL = 'rentals';                       // הקולקציה היחידה שהדף נוגע בה
const DEMO = new URLSearchParams(location.search).has('demo'); // מצב מקומי — בלי ענן
const CPI_CODE = 120010;                     // מדד המחירים לצרכן - כללי
const CBS = 'https://api.cbs.gov.il/index/data';
const DEFAULT_SETTINGS = { defaultBase: 'file', fileBaseYm: '2024-07', freq: 'monthly', floor: true, warnDays: 90, alertMonths: 12 };

// ---------- מצב ----------
const S = {
  props: [],
  cpi: null,          // {series:{ym:chained}, raw:{ym:[val,base]}, coefs:{base:coef}, latest, lastChecked, lastAttempt}
  settings: { ...DEFAULT_SETTINGS },
  filters: { q: '', city: '', status: '', pay: '', notice: '' },
  sort: { key: 'branch', dir: 1 },
  cpiSort: { key: 'branch', dir: 1 },
  tab: 'overview',
  charts: {},
};

// ---------- עזרים ----------
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nis = (v, d = 0) => v == null || isNaN(v) ? '—' : '₪' + Number(v).toLocaleString('he-IL', { maximumFractionDigits: d, minimumFractionDigits: d });
const numf = (v, d = 0) => v == null || isNaN(v) ? '—' : Number(v).toLocaleString('he-IL', { maximumFractionDigits: d, minimumFractionDigits: d });
const pct = (v, d = 1) => v == null || isNaN(v) ? '—' : (v > 0 ? '+' : '') + (v * 100).toFixed(d) + '%';
const pad = n => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtDate = iso => iso ? iso.split('-').reverse().join('/') : '—';
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const addMonthsISO = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); const ld = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, ld))}`; };
const ymAdd = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; y += Math.floor((m - 1) / 12); m = ((m - 1) % 12 + 12) % 12 + 1; return `${y}-${pad(m)}`; };
const ymDiff = (a, b) => { const [y1, m1] = a.split('-').map(Number); const [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };
const HE_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const ymLabel = ym => { if (!ym) return '—'; const [y, m] = ym.split('-').map(Number); return `${HE_MONTHS[m - 1]} ${y}`; };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
function toast(msg, ms = 2800) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms); }
const clone = o => JSON.parse(JSON.stringify(o));

// ---------- אחסון ----------
const Store = {
  db: null, auth: null, user: null,
  async init() {
    if (DEMO) { $('#modeTag').textContent = 'מצב הדגמה מקומי — לא נשמר בענן'; return true; }
    for (const f of ['app', 'auth', 'firestore']) await loadScript(`https://www.gstatic.com/firebasejs/10.14.1/firebase-${f}-compat.js`);
    firebase.initializeApp(FIREBASE_CONFIG);
    this.auth = firebase.auth(); this.db = firebase.firestore();
    return new Promise(res => this.auth.onAuthStateChanged(u => { this.user = u; res(!!u); if (!u) showLogin(); }));
  },
  async load() {
    if (DEMO) {
      const raw = lsGet('rentals-demo') || {};
      S.props = raw.props || []; S.cpi = raw.cpi || null; S.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
      return;
    }
    const snap = await this.db.collection(COL).get();
    S.props = []; S.cpi = null;
    snap.forEach(d => {
      if (d.id === '_cpi') S.cpi = d.data();
      else if (d.id === '_settings') S.settings = { ...DEFAULT_SETTINGS, ...d.data() };
      else if (d.id.startsWith('p')) S.props.push({ ...d.data(), id: d.id });
    });
  },
  demoSave() { lsSet('rentals-demo', { props: S.props, cpi: S.cpi, settings: S.settings }); },
  stamp(o) { return { ...o, updatedAt: new Date().toISOString(), updatedBy: this.user?.email || 'demo' }; },
  async saveProp(p) {
    const data = this.stamp(p); delete data.id;
    if (DEMO) { this.demoSave(); return; }
    await this.db.collection(COL).doc(p.id).set(data);
  },
  async saveMany(list) {
    if (DEMO) { this.demoSave(); return; }
    for (let i = 0; i < list.length; i += 400) {
      const b = this.db.batch();
      list.slice(i, i + 400).forEach(p => { const d = this.stamp(p); delete d.id; b.set(this.db.collection(COL).doc(p.id), d); });
      await b.commit();
    }
  },
  async deleteProp(id) {
    if (DEMO) { this.demoSave(); return; }
    await this.db.collection(COL).doc(id).delete();
  },
  async replaceAll(list, oldIds) {
    if (DEMO) { this.demoSave(); return; }
    const keep = new Set(list.map(p => p.id));
    const del = oldIds.filter(id => !keep.has(id));
    for (let i = 0; i < del.length; i += 400) { const b = this.db.batch(); del.slice(i, i + 400).forEach(id => b.delete(this.db.collection(COL).doc(id))); await b.commit(); }
    await this.saveMany(list);
  },
  async saveCpi() { if (DEMO) return this.demoSave(); await this.db.collection(COL).doc('_cpi').set(S.cpi); },
  async saveSettings() { if (DEMO) return this.demoSave(); await this.db.collection(COL).doc('_settings').set(S.settings); },
};
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } }
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('טעינה נכשלה: ' + src)); document.head.appendChild(s); }); }

// ---------- התחברות ----------
function showLogin() { $('#login').hidden = false; $('#app').hidden = true; }
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  try { await Store.auth.signInWithEmailAndPassword($('#loginEmail').value.trim(), $('#loginPass').value); location.reload(); }
  catch (err) { $('#loginErr').textContent = 'ההתחברות נכשלה. בדוק את המייל והסיסמה.'; }
});
$('#btnLogout').addEventListener('click', async () => { if (DEMO) { location.href = location.pathname; return; } await Store.auth.signOut(); location.reload(); });

// ---------- מדד: משיכה מהלמ"ס ----------
// בכל כניסה: אם עבר ה-15 בחודש (מועד פרסום המדד) מאז הבדיקה האחרונה — בודקים שוב.
function lastPublicationDate(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), 15, 18, 30);
  if (now < d) d.setMonth(d.getMonth() - 1);
  return d;
}
function expectedLatestYm(now = new Date()) {
  const p = lastPublicationDate(now); return ymAdd(`${p.getFullYear()}-${pad(p.getMonth() + 1)}`, -1);
}
function cpiNeedsCheck() {
  const c = S.cpi;
  if (!c || !c.lastChecked) return true;
  if (new Date(c.lastChecked) < lastPublicationDate()) return true;
  // פורסם מאוחר מהצפוי — מנסים שוב, לכל היותר פעם ביום
  if (c.latest < expectedLatestYm() && Date.now() - Date.parse(c.lastAttempt || c.lastChecked) > 864e5) return true;
  return false;
}
async function fetchCpi() {
  const now = new Date();
  const url = `${CBS}/price?id=${CPI_CODE}&format=json&download=false&startPeriod=01-2000&endPeriod=12-${now.getFullYear() + 1}&PageSize=1000&coef=true`;
  const r = await fetch(url); if (!r.ok) throw new Error('הלמ"ס לא זמין');
  const j = await r.json();
  const months = j.month[0].date.map(x => ({ ym: `${x.year}-${pad(x.month)}`, v: x.currBase.value, base: x.currBase.baseDesc, prev: x.prevBase })).sort((a, b) => a.ym < b.ym ? -1 : 1);
  if (!months.length) throw new Error('לא התקבלו נתוני מדד');
  const latest = months[months.length - 1];
  // מקדמי שרשור רשמיים של הלמ"ס: מכפלה מצטברת מהבסיס הנוכחי אחורה
  const coefs = { [latest.base]: 1 };
  let cum = 1;
  (latest.prev || []).forEach(pb => { cum *= pb.coeff; coefs[pb.baseDesc] = cum; });
  const series = {}, raw = {};
  months.forEach(mo => {
    if (coefs[mo.base] == null) return;            // בסיס ישן מאוד בלי מקדם — מדלגים
    series[mo.ym] = +(mo.v / coefs[mo.base]).toFixed(5); raw[mo.ym] = [mo.v, mo.base];
  });
  const prevLatest = S.cpi?.latest;
  S.cpi = { series, raw, coefs, latest: latest.ym, latestBase: latest.base, lastChecked: now.toISOString(), lastAttempt: now.toISOString() };
  await Store.saveCpi();
  return prevLatest !== latest.ym;
}
async function checkCpi(force) {
  if (!force && !cpiNeedsCheck()) return;
  const btn = $('#btnCpiCheck'); btn.disabled = true; btn.textContent = 'בודק…';
  try {
    const changed = await fetchCpi();
    toast(changed ? `התקבל מדד חדש: ${ymLabel(S.cpi.latest)}` : `אין מדד חדש. האחרון: ${ymLabel(S.cpi.latest)}`);
    renderAll();
  } catch (e) {
    console.error(e); toast('בדיקת המדד נכשלה: ' + e.message, 5000);
    if (S.cpi) { S.cpi.lastAttempt = new Date().toISOString(); }
  } finally { btn.disabled = false; btn.textContent = 'בדוק מדד עכשיו'; }
}

// ---------- חישובים ----------
const FREQ_STEP = { monthly: 1, quarterly: 3, yearly: 12 };
const FREQ_LABEL = { monthly: 'חודשי', quarterly: 'רבעוני', yearly: 'שנתי' };
function cpiCfg(p) { return { on: true, baseYm: '', baseRent: null, freq: '', floor: null, ...(p.cpi || {}) }; }
function baseYmOf(p) {
  const c = cpiCfg(p);
  if (c.baseYm) return { ym: c.baseYm, src: 'נקבע לנכס' };
  if (S.settings.defaultBase === 'indexDate' && p.indexDate) return { ym: RentalsParser.knownIndexMonth(p.indexDate), src: 'לפי ת. הצמדה' };
  return { ym: S.settings.fileBaseYm, src: 'ברירת מחדל' };
}
function calcCpi(p) {
  const c = cpiCfg(p);
  const baseRent = c.baseRent ?? p.rent;
  if (!c.on || p.owned || baseRent == null) return null;
  const { ym: baseYm, src } = baseYmOf(p);
  const freq = c.freq || S.settings.freq;
  const floor = c.floor ?? S.settings.floor;
  const out = { baseRent, baseYm, src, freq, floor, ok: false };
  if (!S.cpi || !baseYm) return out;
  const latest = S.cpi.latest;
  const d = ymDiff(baseYm, latest);
  const step = FREQ_STEP[freq] || 1;
  const appliedYm = d <= 0 ? baseYm : ymAdd(baseYm, Math.floor(d / step) * step);
  const bv = S.cpi.series[baseYm], av = S.cpi.series[appliedYm];
  if (bv == null || av == null) { out.err = 'אין נתון מדד לחודש ' + ymLabel(bv == null ? baseYm : appliedYm); return out; }
  let ratio = av / bv;
  const floored = floor && ratio < 1;
  if (floored) ratio = 1;
  const nextYm = ymAdd(baseYm, (Math.floor(Math.max(d, 0) / step) + 1) * step);
  return { ...out, ok: true, appliedYm, nextYm, bv, av, ratio, floored, newRent: baseRent * ratio, delta: baseRent * ratio - baseRent };
}
function currentRent(p) { const c = calcCpi(p); return c && c.ok ? c.newRent : p.rent; }

const statusOf = p => AlertsCore.statusOf(p, todayISO());
const finalEnd = AlertsCore.finalEnd;
const eventsOf = p => AlertsCore.eventsOf(p, S.settings, todayISO());

// ---------- סינון ----------
function filtered() {
  const f = S.filters, q = f.q.trim().toLowerCase();
  return S.props.filter(p => {
    if (f.city && p.city !== f.city) return false;
    if (f.status && statusOf(p).k !== f.status) return false;
    if (f.pay && (p.paymentMethod || 'לא צוין') !== f.pay) return false;
    if (f.notice && (p.optionNotice || 'לא צוין') !== f.notice) return false;
    if (q) {
      const hay = [p.branch, p.name, p.address, p.city, p.notes, p.extraNotes, ...(p.landlords || []).map(l => l.name + ' ' + l.account)].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}
function fillFilterOptions() {
  const opts = (sel, vals, first) => {
    const el = $(sel), cur = el.value;
    el.innerHTML = `<option value="">${first}</option>` + vals.map(v => `<option value="${esc(v[0])}">${esc(v[1])}</option>`).join('');
    el.value = vals.some(v => v[0] === cur) ? cur : '';
  };
  const uniq = arr => [...new Set(arr)].sort((a, b) => a.localeCompare(b, 'he'));
  opts('#fCity', uniq(S.props.map(p => p.city).filter(Boolean)).map(v => [v, v]), 'כל הערים');
  const st = {}; S.props.forEach(p => { const s = statusOf(p); st[s.k] = s.l; });
  opts('#fStatus', Object.entries(st), 'כל הסטטוסים');
  opts('#fPay', uniq(S.props.map(p => p.paymentMethod || 'לא צוין')).map(v => [v, v]), 'כל אופני התשלום');
  opts('#fNotice', uniq(S.props.map(p => p.optionNotice || 'לא צוין')).map(v => [v, v]), 'כל סוגי האופציה');
}

// ---------- רינדור ----------
function renderAll() {
  fillFilterOptions();
  renderCpiChip();
  const list = filtered();
  $('#fCount').textContent = list.length === S.props.length ? `${list.length} נכסים` : `${list.length} מתוך ${S.props.length} נכסים`;
  renderOverview(list);
  renderTable(list);
  renderAlerts(list);
  renderCpiTab(list);
}

function renderCpiChip() {
  const c = S.cpi;
  if (!c) { $('#cpiChip').innerHTML = 'מדד: עדיין לא נבדק'; return; }
  const [v, base] = c.raw[c.latest];
  $('#cpiChip').innerHTML = `מדד המחירים לצרכן<b>${v}</b>${ymLabel(c.latest)} · בסיס ${esc(base)}<br>נבדק ${new Date(c.lastChecked).toLocaleDateString('he-IL')}`;
}

// kpi(תווית, ערך, הערה, אייקון, צבע, מחלקת-הערה)
function kpi(lbl, val, note = '', icon = 'chart-bar', color = 'blue', noteCls = '') {
  return `<div class="kpi"><div class="ico c-${color}"><i class="ti ti-${icon}"></i></div><div class="lbl">${lbl}</div><div class="val">${val}</div>${note ? `<div class="note ${noteCls}">${note}</div>` : '<div></div>'}</div>`;
}

function renderOverview(list) {
  const active = list.filter(p => !p.owned && !p.ended && p.rent != null);
  const baseSum = active.reduce((s, p) => s + p.rent, 0);
  const curSum = active.reduce((s, p) => s + currentRent(p), 0);
  const mgmt = list.filter(p => !p.ended).reduce((s, p) => s + (p.mgmtFee || 0), 0);
  const withArea = active.filter(p => p.area);
  const sqm = withArea.reduce((s, p) => s + currentRent(p), 0) / (withArea.reduce((s, p) => s + p.area, 0) || 1);
  const ev = list.flatMap(eventsOf);
  const urgent = ev.filter(e => e.lvl === 'crit' || e.lvl === 'overdue').length;
  const expired = list.filter(p => statusOf(p).k === 'expired').length;
  const missing = list.filter(p => (p.issues || []).length).length;
  const inYear = ev.filter(e => ['warn', 'crit', 'overdue'].includes(e.lvl)).length;
  $('#kpis').innerHTML =
    kpi('שכירות חודשית, מעודכנת למדד', nis(curSum), `${curSum >= baseSum ? '▲' : '▼'} ${pct(baseSum ? curSum / baseSum - 1 : 0)} מול בסיס ${nis(baseSum)}`, 'cash', 'blue', curSum > baseSum ? 'up' : '') +
    kpi('עלות שנתית כוללת', nis((curSum + mgmt) * 12), `כולל דמי ניהול ${nis(mgmt)} לחודש`, 'calendar-dollar', 'violet') +
    kpi(`התראות ב-${S.settings.alertMonths || 12} חודשים`, numf(inYear), urgent ? `${urgent} דחופות · ${expired} חוזים שפגו` : `${expired} חוזים שפגו`, 'alarm', 'orange', urgent ? 'up' : '') +
    kpi('נכסים בשכירות', numf(active.length), `${list.filter(p => p.owned).length} בבעלות · ${list.length} סה"כ`, 'building', 'green') +
    kpi('ממוצע ₪ למ"ר', nis(sqm), `${withArea.length} נכסים עם שטח`, 'ruler-measure', 'pink') +
    kpi('נתונים לבדיקה', numf(missing), missing ? 'נכסים עם נתונים חסרים' : 'הכל תקין', 'alert-triangle', missing ? 'red' : 'green');
  renderTimeline(list);
  renderNextUp(ev);

  const ink = cssVar('--text-2'), grid = cssVar('--grid'), s1 = cssVar('--series-1'), s2 = cssVar('--series-2');
  Chart.defaults.font.family = 'Rubik, system-ui, sans-serif';
  Chart.defaults.color = ink;
  const tt = { rtl: true, textDirection: 'rtl' };
  const scaleX = { grid: { color: grid }, border: { display: false }, ticks: { color: ink } };
  const scaleY = { grid: { display: false }, border: { display: false }, ticks: { color: ink } };

  // עיר
  const byCity = {};
  active.forEach(p => { byCity[p.city || 'לא צוין'] = (byCity[p.city || 'לא צוין'] || 0) + currentRent(p) + (p.mgmtFee || 0); });
  const cities = Object.entries(byCity).sort((a, b) => b[1] - a[1]);
  $('#boxCity').style.height = Math.max(220, cities.length * 26 + 40) + 'px';
  drawChart('chCity', {
    type: 'bar',
    data: { labels: cities.map(c => c[0]), datasets: [{ data: cities.map(c => Math.round(c[1])), backgroundColor: s1, borderRadius: 4, barPercentage: .7, categoryPercentage: .9 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { ...tt, callbacks: { label: c => nis(c.raw) } } }, scales: { x: { ...scaleX, position: 'top', ticks: { color: ink, callback: v => '₪' + (v / 1000) + 'K' } }, y: { ...scaleY, position: 'right' } } },
  });

  // ₪ למ"ר
  const sq = withArea.map(p => ({ l: `${p.branch} ${p.name}`, v: currentRent(p) / p.area })).sort((a, b) => b.v - a.v);
  $('#boxSqm').style.height = Math.max(220, sq.length * 20 + 40) + 'px';
  drawChart('chSqm', {
    type: 'bar',
    data: { labels: sq.map(x => x.l), datasets: [{ data: sq.map(x => Math.round(x.v)), backgroundColor: s1, borderRadius: 4, barPercentage: .75, categoryPercentage: .9 }] },
    options: { indexAxis: 'y', maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { ...tt, callbacks: { label: c => nis(c.raw) + ' למ"ר' } } }, scales: { x: { ...scaleX, position: 'top', ticks: { color: ink, callback: v => '₪' + v } }, y: { ...scaleY, position: 'right', ticks: { color: ink, font: { size: 11 } } } } },
    plugins: [avgLinePlugin(sqm)],
  });

  // שנים
  const yrs = {};
  const thisY = new Date().getFullYear();
  list.filter(p => !p.owned && !p.ended).forEach(p => {
    const hasOpt = p.optionEnd && p.contractEnd && p.optionEnd > p.contractEnd;
    if (p.contractEnd) { const y = +p.contractEnd.slice(0, 4); (yrs[y] ||= [0, 0])[0]++; }
    if (p.optionEnd && (hasOpt || !p.contractEnd)) { const y = +p.optionEnd.slice(0, 4); (yrs[y] ||= [0, 0])[1]++; }
  });
  const ys = Object.keys(yrs).map(Number).filter(y => y >= thisY - 2).sort((a, b) => a - b);
  drawChart('chYears', {
    type: 'bar',
    data: { labels: ys.map(y => y < thisY ? `${y} (עבר)` : String(y)), datasets: [
      { label: 'סיום תקופת חוזה', data: ys.map(y => yrs[y][0]), backgroundColor: s1, borderRadius: 4, borderColor: cssVar('--surface'), borderWidth: { top: 2 } },
      { label: 'סיום תקופת אופציה', data: ys.map(y => yrs[y][1]), backgroundColor: s2, borderRadius: 4, borderColor: cssVar('--surface'), borderWidth: { top: 2 } },
    ] },
    options: { maintainAspectRatio: false, plugins: { legend: { position: 'top', rtl: true, labels: { boxWidth: 12, color: cssVar('--text') } }, tooltip: tt }, scales: { x: { stacked: true, grid: { display: false }, ticks: { color: ink } }, y: { stacked: true, ...scaleX, ticks: { color: ink, precision: 0 } } } },
  });

  // אופן תשלום
  const pay = {};
  list.forEach(p => { const k = p.paymentMethod || 'לא צוין'; pay[k] = (pay[k] || 0) + 1; });
  const pays = Object.entries(pay).sort((a, b) => b[1] - a[1]);
  const pal = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5'].map(cssVar);
  drawChart('chPay', {
    type: 'doughnut',
    data: { labels: pays.map(x => x[0]), datasets: [{ data: pays.map(x => x[1]), backgroundColor: pays.map((x, i) => x[0] === 'לא צוין' ? cssVar('--grid') : pal[i % 5]), borderColor: cssVar('--surface'), borderWidth: 2 }] },
    options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right', rtl: true, labels: { boxWidth: 12, color: cssVar('--text'), generateLabels: ch => ch.data.labels.map((l, i) => ({ text: `${l} — ${ch.data.datasets[0].data[i]}`, fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: 'transparent', index: i, fontColor: cssVar('--text') })) } }, tooltip: tt } },
  });

  const n = {}; list.filter(p => !p.owned).forEach(p => { const k = p.optionNotice || 'לא צוין'; n[k] = (n[k] || 0) + 1; });
  const nc = { 'שלילית': 'blue', 'חיובית': 'orange', 'אין אופציה': 'violet' };
  $('#noticeSplit').innerHTML = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<div class="pill c-${nc[k] || 'pink'}"><b>${v}</b>${esc(k)}</div>`).join('');
}

// ---------- ציר זמן (גאנט) ----------
function renderTimeline(list) {
  const t = todayISO();
  const rows = list.filter(p => !p.owned && !p.ended && (p.contractEnd || p.optionEnd));
  if (!rows.length) { $('#timeline').innerHTML = '<p class="empty">אין נכסים עם תאריכי סיום</p>'; return; }
  const sortBy = $('#tlSort').value;
  // לפי סיום קרוב: קודם מה שעוד פעיל (הסיום הקרוב ראשון), ובסוף חוזים שפגו
  const endKey = p => { const n = nextEnd(p); return n >= t ? '0' + n : '1' + (9999 - +n.slice(0, 4)) + n; };
  rows.sort(sortBy === 'branch' ? (a, b) => String(a.branch).localeCompare(String(b.branch), 'he', { numeric: true })
    : (a, b) => endKey(a) < endKey(b) ? -1 : 1);
  const y0 = +t.slice(0, 4) - 2;
  const yMaxRaw = Math.max(...rows.map(p => +(finalEnd(p) || t).slice(0, 4))) + 1;
  const y1 = Math.min(Math.max(yMaxRaw, y0 + 8), y0 + 20);
  const t0 = Date.UTC(y0, 0, 1), t1 = Date.UTC(y1, 0, 1);
  const pos = iso => Math.max(0, Math.min(100, (Date.parse(iso) - t0) / (t1 - t0) * 100));
  const years = []; for (let y = y0; y <= y1; y++) years.push(y);
  const grid = years.map(y => `<div class="tl-grid" style="right:${pos(y + '-01-01')}%"></div>`).join('');
  const today = `<div class="tl-today" style="right:${pos(t)}%"></div>`;
  const axis = years.slice(0, -1).map(y => `<span style="right:${pos(y + '-07-01')}%">${y}</span>`).join('');
  let names = '', bars = '';
  rows.forEach(p => {
    const start = p.contractDate || p.entryDate || p.indexDate || `${y0}-01-01`;
    const hasOpt = p.optionEnd && p.contractEnd && p.optionEnd > p.contractEnd;
    const st = statusOf(p);
    const x = st.k === 'expired' ? ' x' : '';
    let b = '';
    const seg = (from, to, cls, label) => {
      const r = pos(from), w = pos(to) - r;
      if (w <= 0) return '';
      return `<div class="tl-bar ${cls}${x}" style="right:${r}%;width:${w}%" data-tip="${esc(label)}"></div>`;
    };
    if (p.contractEnd) b += seg(start, p.contractEnd, 'c', `תקופת חוזה עד ${fmtDate(p.contractEnd)}`);
    if (hasOpt) b += seg(p.contractEnd, p.optionEnd, 'o', `אופציה ${fmtDate(p.contractEnd)} – ${fmtDate(p.optionEnd)}`);
    else if (!p.contractEnd && p.optionEnd) b += seg(start, p.optionEnd, 'o', `עד ${fmtDate(p.optionEnd)}`);
    eventsOf(p).forEach(e => { if (e.deadline && e.deadline >= `${y0}-01-01` && e.lvl !== 'expired') b += `<div class="tl-dot" style="right:${pos(e.deadline)}%" data-tip="${esc('מועד אחרון להודעה: ' + fmtDate(e.deadline))}"></div>`; });
    names += `<div class="tl-name" data-id="${p.id}" title="${esc(p.address || '')}"><b>${esc(p.branch)}</b>${esc(p.name)}</div>`;
    bars += `<div class="tl-row" data-id="${p.id}">${grid}${today}${b}</div>`;
  });
  $('#timeline').innerHTML = `<div class="tl"><div class="tl-head"></div><div class="tl-axis tl-head">${axis}</div><div>${names}</div><div>${bars}</div></div>`;
}
function nextEnd(p) { const t = todayISO(); return [p.contractEnd, p.optionEnd].filter(d => d && d >= t).sort()[0] || finalEnd(p); }
$('#tlSort').onchange = () => renderTimeline(filtered());
$('#timeline').addEventListener('click', e => { const r = e.target.closest('[data-id]'); if (r) openEditor(r.dataset.id); });
(() => {
  const tip = document.createElement('div'); tip.className = 'tl-tip'; tip.hidden = true; document.body.appendChild(tip);
  $('#timeline').addEventListener('mousemove', e => {
    const el = e.target.closest('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    const row = el.closest('.tl-row'), p = S.props.find(x => x.id === row?.dataset.id);
    tip.innerHTML = `<b>${esc(p ? p.branch + ' ' + p.name : '')}</b><br>${esc(el.dataset.tip)}`;
    tip.hidden = false; tip.style.left = Math.min(e.clientX + 12, innerWidth - 290) + 'px'; tip.style.top = e.clientY + 14 + 'px';
  });
  $('#timeline').addEventListener('mouseleave', () => tip.hidden = true);
})();

function renderNextUp(ev) {
  const order = { overdue: 0, crit: 1, warn: 2 };
  const top = ev.filter(e => e.lvl in order).sort((a, b) => order[a.lvl] - order[b.lvl] || a.days - b.days).slice(0, 5);
  $('#nextUp').innerHTML = top.length ? top.map(alertHtml).join('') : `<div class="empty"><i class="ti ti-circle-check"></i>אין אירועים בחלון ההתראות</div>`;
}
function avgLinePlugin(avg) {
  return { id: 'avgLine', afterDatasetsDraw(ch) {
    const x = ch.scales.x.getPixelForValue(avg), { top, bottom } = ch.chartArea, ctx = ch.ctx;
    ctx.save(); ctx.strokeStyle = cssVar('--text-2'); ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore();
  } };
}
function drawChart(id, cfg) {
  if (S.charts[id]) S.charts[id].destroy();
  S.charts[id] = new Chart(document.getElementById(id), cfg);
}

// ---------- טבלת נכסים ----------
const COLS = [
  { k: 'branch', l: 'סניף', v: p => +p.branch || p.branch, f: v => `<span class="branch-no">${esc(v)}</span>` },
  { k: 'name', l: 'שם', v: p => p.name },
  { k: 'city', l: 'עיר', v: p => p.city },
  { k: 'address', l: 'כתובת', v: p => p.address },
  { k: 'landlords', l: 'משכיר', v: p => (p.landlords || []).map(l => l.name).filter(Boolean).join(', '), f: (v, p) => esc(v) + ((p.landlords || []).length > 1 ? ` <span class="st">${p.landlords.length}</span>` : '') },
  { k: 'area', l: 'שטח מ"ר', v: p => p.area, f: (v, p) => v == null ? '—' : numf(v) + (p.gallery ? ` + ${p.gallery} גלריה` : ''), num: 1 },
  { k: 'rent', l: 'שכירות בסיס', v: p => p.rent, f: v => nis(v), num: 1, sum: 1 },
  { k: 'cur', l: 'שכירות מעודכנת', v: p => p.owned ? null : currentRent(p), f: v => nis(v), num: 1, sum: 1 },
  { k: 'mgmtFee', l: 'דמי ניהול', v: p => p.mgmtFee, f: v => nis(v), num: 1, sum: 1 },
  { k: 'sqm', l: '₪ למ"ר', v: p => p.area && p.rent ? currentRent(p) / p.area : null, f: v => nis(v), num: 1 },
  { k: 'contractEnd', l: 'סיום חוזה', v: p => p.contractEnd, f: v => fmtDate(v) },
  { k: 'optionEnd', l: 'סיום אופציה', v: p => p.optionEnd, f: v => fmtDate(v) },
  { k: 'status', l: 'סטטוס', v: p => statusOf(p).l, f: (v, p) => `<span class="st ${statusOf(p).c}">${v}</span>` },
  { k: 'optionNotice', l: 'הודעת אופציה', v: p => p.optionNotice },
  { k: 'noticeMonths', l: 'הודעה מראש', v: p => p.noticeMonths, f: v => v ? v + ' חוד׳' : '—' },
  { k: 'inc', l: 'תוספת באופציה', v: p => p.incText },
  { k: 'paymentMethod', l: 'אופן תשלום', v: p => p.paymentMethod },
  { k: 'contractDate', l: 'תאריך חוזה', v: p => p.contractDate, f: v => fmtDate(v) },
  { k: 'indexDate', l: 'ת. הצמדה', v: p => p.indexDate, f: v => fmtDate(v) },
  { k: 'notes', l: 'הערות', v: p => [p.notes, p.extraNotes].filter(Boolean).join(' · ') },
  { k: 'issues', l: 'בדיקה', v: p => (p.issues || []).length, f: v => v ? `<span class="flag" title="יש נתונים לבדיקה">⚠ ${v}</span>` : '' },
];
const DEFAULT_HIDDEN = ['address', 'contractDate', 'indexDate', 'notes', 'noticeMonths', 'inc'];
let hiddenCols = new Set(lsGet('rentals-hidden-cols') || DEFAULT_HIDDEN);
function renderColPick() {
  $('#colPick').innerHTML = COLS.map(c => `<label class="chk"><input type="checkbox" data-col="${c.k}" ${hiddenCols.has(c.k) ? '' : 'checked'}> ${c.l}</label>`).join('');
  $('#colPick').onchange = e => { const k = e.target.dataset.col; e.target.checked ? hiddenCols.delete(k) : hiddenCols.add(k); lsSet('rentals-hidden-cols', [...hiddenCols]); renderAll(); };
}
function sortList(list, cols, sort) {
  const col = cols.find(c => c.k === sort.key); if (!col) return list;
  return [...list].sort((a, b) => {
    const x = col.v(a), y = col.v(b);
    if (x == null || x === '') return 1; if (y == null || y === '') return -1;
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'he', { numeric: true })) * sort.dir;
  });
}
function renderTable(list) {
  const cols = COLS.filter(c => !hiddenCols.has(c.k));
  const rows = sortList(list, cols, S.sort);
  const th = cols.map(c => `<th data-k="${c.k}" class="${S.sort.key === c.k ? 'sorted' : ''}" data-dir="${S.sort.dir > 0 ? '▲' : '▼'}">${c.l}</th>`).join('');
  const body = rows.map(p => `<tr data-id="${p.id}">${cols.map(c => { const v = c.v(p); return `<td class="${c.num ? 'num' : ''}">${c.f ? c.f(v, p) : esc(v ?? '—') || '—'}</td>`; }).join('')}</tr>`).join('');
  const leased = rows.filter(p => !p.owned && !p.ended);
  const foot = cols.map((c, i) => c.sum ? `<td class="num">${nis(leased.reduce((s, p) => s + (c.v(p) || 0), 0))}</td>` : `<td>${i === 0 ? 'סה"כ בשכירות' : ''}</td>`).join('');
  $('#propTable').innerHTML = `<thead><tr>${th}</tr></thead><tbody>${body}</tbody><tfoot><tr>${foot}</tr></tfoot>`;
}
$('#propTable').addEventListener('click', e => {
  const th = e.target.closest('th');
  if (th) { const k = th.dataset.k; S.sort = { key: k, dir: S.sort.key === k ? -S.sort.dir : 1 }; renderTable(filtered()); return; }
  const tr = e.target.closest('tbody tr'); if (tr) openEditor(tr.dataset.id);
});

// ---------- התראות ----------
const LVL = { overdue: ['crit', 'עבר המועד להודעה'], crit: ['crit', 'דחוף'], warn: ['warn', 'מתקרב'], later: ['info', 'רחוק'], expired: ['', 'פג תוקף'] };
function alertHtml(e) {
  const [cls, lbl] = LVL[e.lvl];
  const daysTxt = e.lvl === 'expired' ? `<b>${numf(-e.daysToDate)}</b><span>ימים מאז</span>` :
    e.lvl === 'overdue' ? `<b>${numf(e.daysToDate)}</b><span>ימים לסיום</span>` : `<b>${numf(e.days)}</b><span>${e.deadline && e.deadline < e.date ? 'ימים להודעה' : 'ימים לסיום'}</span>`;
  return `<div class="al ${cls} ${e.lvl === 'expired' ? 'past' : ''}" data-id="${e.p.id}">
    <div class="days">${daysTxt}</div>
    <div class="what"><b>${esc(e.p.branch)} ${esc(e.p.name)}</b> · ${esc(e.type)} · ${fmtDate(e.date)}<div>${esc(e.lvl === 'expired' ? 'תקופת ההסכם הסתיימה. צריך לעדכן חוזה חדש או לסמן את ההסכם כהסתיים.' : e.action)}</div></div>
    <span class="st ${cls}">${lbl}</span></div>`;
}
$('#nextUp').addEventListener('click', e => { const a = e.target.closest('[data-id]'); if (a) openEditor(a.dataset.id); });
function renderAlerts(list) {
  const showAll = $('#aShowAll').checked, showExp = $('#aShowExpired').checked;
  const order = { overdue: 0, crit: 1, warn: 2, later: 3, expired: 4 };
  const ev = list.flatMap(eventsOf).filter(e => (showAll || e.lvl !== 'later') && (showExp || e.lvl !== 'expired'))
    .sort((a, b) => order[a.lvl] - order[b.lvl] || (a.lvl === 'expired' ? b.days - a.days : a.days - b.days));
  const urgent = S.props.flatMap(eventsOf).filter(e => e.lvl === 'crit' || e.lvl === 'overdue').length;
  $('#alertBadge').hidden = !urgent; $('#alertBadge').textContent = urgent;
  $('#alertsList').innerHTML = ev.length ? ev.map(alertHtml).join('') : `<div class="empty"><i class="ti ti-circle-check"></i>אין התראות לפי הסינון הנוכחי</div>`;
  const iss = list.filter(p => (p.issues || []).length);
  $('#issuesList').innerHTML = iss.length ? iss.map(p => `<div class="issue" data-id="${p.id}"><b>${esc(p.branch)} ${esc(p.name)}</b><span class="flag">${p.issues.map(esc).join(' · ')}</span></div>`).join('') : '<p class="muted">אין.</p>';
}
$('#alertsList').addEventListener('click', e => { const a = e.target.closest('[data-id]'); if (a) openEditor(a.dataset.id); });
$('#issuesList').addEventListener('click', e => { const a = e.target.closest('[data-id]'); if (a) openEditor(a.dataset.id); });
$('#aShowAll').onchange = $('#aShowExpired').onchange = () => renderAlerts(filtered());

// ---------- לשונית מדד ----------
function renderCpiTab(list) {
  const c = S.cpi;
  const rows = list.filter(p => !p.owned && !p.ended && (cpiCfg(p).baseRent ?? p.rent) != null).map(p => ({ p, r: calcCpi(p) }));
  const on = rows.filter(x => x.r && x.r.ok);
  const base = on.reduce((s, x) => s + x.r.baseRent, 0), cur = on.reduce((s, x) => s + x.r.newRent, 0);
  $('#cpiKpis').innerHTML =
    kpi('מדד אחרון', c ? c.raw[c.latest][0] : '—', c ? `${ymLabel(c.latest)} · בסיס ${esc(c.latestBase)}` : 'לא נבדק', 'chart-line', 'violet') +
    kpi('שכירות בסיס (צמודים)', nis(base), `${on.length} נכסים צמודים`, 'cash', 'blue') +
    kpi('שכירות מעודכנת', nis(cur), pct(base ? cur / base - 1 : 0) + ' מהבסיס', 'trending-up', 'orange', cur > base ? 'up' : '') +
    kpi('תוספת חודשית', nis(cur - base), 'תוספת שנתית ' + nis((cur - base) * 12), 'plus', 'red');
  $('#cpiExplain').textContent = `שכירות מעודכנת = שכירות בסיס × (מדד בתאריך העדכון ÷ מדד הבסיס). ברירת המחדל למדד הבסיס היא ${S.settings.defaultBase === 'file' ? ymLabel(S.settings.fileBaseYm) : 'המדד שהיה ידוע ב"ת. הצמדה" של כל נכס'}. בתדירות רבעונית או שנתית, העדכון נעשה רק כשמגיע מועד העדכון הבא. שינויים בטבלה נשמרים מיד.`;
  const CC = [
    { k: 'branch', l: 'סניף', v: x => +x.p.branch || x.p.branch },
    { k: 'name', l: 'שם', v: x => x.p.name },
    { k: 'on', l: 'צמוד', v: x => cpiCfg(x.p).on ? 1 : 0 },
    { k: 'baseRent', l: 'שכירות בסיס', v: x => cpiCfg(x.p).baseRent ?? x.p.rent },
    { k: 'baseYm', l: 'מדד בסיס', v: x => x.r?.baseYm },
    { k: 'bv', l: 'ערך בסיס', v: x => x.r?.bv },
    { k: 'freq', l: 'תדירות', v: x => x.r?.freq },
    { k: 'floor', l: 'רצפה', v: x => x.r?.floor ? 1 : 0 },
    { k: 'appliedYm', l: 'מדד קובע', v: x => x.r?.appliedYm },
    { k: 'ratio', l: 'שינוי', v: x => x.r?.ok ? x.r.ratio - 1 : null },
    { k: 'newRent', l: 'שכירות מעודכנת', v: x => x.r?.ok ? x.r.newRent : null },
    { k: 'delta', l: 'הפרש לחודש', v: x => x.r?.ok ? x.r.delta : null },
    { k: 'nextYm', l: 'עדכון הבא', v: x => x.r?.nextYm },
  ];
  const sorted = sortList(rows, CC, S.cpiSort);
  const th = CC.map(c => `<th data-k="${c.k}" class="${S.cpiSort.key === c.k ? 'sorted' : ''}" data-dir="${S.cpiSort.dir > 0 ? '▲' : '▼'}">${c.l}</th>`).join('');
  const body = sorted.map(({ p, r }) => {
    const cf = cpiCfg(p);
    const ok = r && r.ok;
    return `<tr data-id="${p.id}">
      <td>${esc(p.branch)}</td><td>${esc(p.name)}</td>
      <td><input type="checkbox" data-f="on" ${cf.on ? 'checked' : ''} aria-label="צמוד למדד"></td>
      <td><input type="number" data-f="baseRent" value="${cf.baseRent ?? p.rent ?? ''}" style="width:96px" aria-label="שכירות בסיס"></td>
      <td><input type="month" data-f="baseYm" value="${r?.baseYm || ''}" title="${esc(r?.src || '')}" aria-label="חודש מדד בסיס"></td>
      <td class="num">${ok ? numf(r.bv, 2) : '—'}</td>
      <td><select data-f="freq" aria-label="תדירות">${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}" ${r?.freq === k ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
      <td><input type="checkbox" data-f="floor" ${r?.floor ? 'checked' : ''} aria-label="רצפה"></td>
      <td>${ok ? ymLabel(r.appliedYm) : (r?.err ? `<span class="flag">${esc(r.err)}</span>` : cf.on ? '—' : 'לא צמוד')}</td>
      <td class="num ${ok && r.ratio > 1 ? 'pos' : ''}">${ok ? pct(r.ratio - 1, 2) + (r.floored ? ' (רצפה)' : '') : '—'}</td>
      <td class="num"><b>${ok ? nis(r.newRent) : '—'}</b></td>
      <td class="num">${ok ? nis(r.delta) : '—'}</td>
      <td>${ok ? ymLabel(r.nextYm) : '—'}</td></tr>`;
  }).join('');
  $('#cpiTable').innerHTML = `<thead><tr>${th}</tr></thead><tbody>${body}</tbody><tfoot><tr><td colspan="3">סה"כ צמודים</td><td class="num">${nis(base)}</td><td colspan="6"></td><td class="num">${nis(cur)}</td><td class="num">${nis(cur - base)}</td><td></td></tr></tfoot>`;

  if (c) {
    const yms = Object.keys(c.series).sort().slice(-36);
    drawChart('chCpi', {
      type: 'line',
      data: { labels: yms.map(ymLabel), datasets: [{ data: yms.map(y => c.series[y]), borderColor: cssVar('--series-1'), borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: .2 }] },
      options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: false }, tooltip: { rtl: true, callbacks: { label: x => `משורשר: ${x.raw.toFixed(2)} · רשמי: ${c.raw[yms[x.dataIndex]][0]} (${c.raw[yms[x.dataIndex]][1]})` } } }, scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8, color: cssVar('--text-2') } }, y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { color: cssVar('--text-2') } } } },
    });
    const hist = Object.keys(c.raw).sort().reverse().slice(0, 36);
    $('#cpiHist').innerHTML = `<thead><tr><th>חודש</th><th>מדד רשמי</th><th>בסיס</th><th>משורשר</th><th>שינוי חודשי</th></tr></thead><tbody>${hist.map((y, i) => {
      const prev = c.series[ymAdd(y, -1)];
      return `<tr><td>${ymLabel(y)}</td><td class="num">${c.raw[y][0]}</td><td>${esc(c.raw[y][1])}</td><td class="num">${c.series[y].toFixed(2)}</td><td class="num">${prev ? pct(c.series[y] / prev - 1) : '—'}</td></tr>`;
    }).join('')}</tbody>`;
    $('#cpiCheckedAt').textContent = `נבדק לאחרונה ${new Date(c.lastChecked).toLocaleString('he-IL')}. בדיקה אוטומטית אחרי ה-15 בכל חודש, כשהלמ"ס מפרסם מדד חדש.`;
  }
}
$('#cpiTable').addEventListener('click', e => {
  const th = e.target.closest('th');
  if (th) { const k = th.dataset.k; S.cpiSort = { key: k, dir: S.cpiSort.key === k ? -S.cpiSort.dir : 1 }; renderCpiTab(filtered()); }
});
$('#cpiTable').addEventListener('change', async e => {
  const el = e.target, f = el.dataset.f; if (!f) return;
  const p = S.props.find(x => x.id === el.closest('tr').dataset.id); if (!p) return;
  const cf = cpiCfg(p);
  if (f === 'on' || f === 'floor') cf[f] = el.checked;
  else if (f === 'baseRent') cf.baseRent = el.value === '' ? null : +el.value;
  else cf[f] = el.value;
  p.cpi = cf;
  await safeSave(() => Store.saveProp(p));
  renderAll();
});
async function bulkCpi(field, value) {
  const list = filtered().filter(p => !p.owned);
  if (!value || !confirm(`לעדכן את ${list.length} הנכסים המסוננים?`)) return;
  list.forEach(p => { p.cpi = { ...cpiCfg(p), [field]: value }; });
  await safeSave(() => Store.saveMany(list));
  renderAll(); toast('עודכן');
}
$('#bulkBaseApply').onclick = () => bulkCpi('baseYm', $('#bulkBase').value);
$('#bulkFreqApply').onclick = () => bulkCpi('freq', $('#bulkFreq').value);
$('#btnCpiCheck').onclick = () => checkCpi(true);

async function safeSave(fn) {
  try { await fn(); return true; }
  catch (e) { console.error(e); toast(e.code === 'permission-denied' ? 'אין הרשאת כתיבה למשתמש הזה' : 'השמירה נכשלה: ' + e.message, 5000); return false; }
}

// ---------- עורך נכס ----------
const FIELDS = [
  ['פרטי הנכס', [
    ['branch', 'מספר סניף'], ['name', 'שם הסניף'], ['address', 'כתובת'], ['city', 'עיר'],
    ['area', 'שטח עיקרי (מ"ר)', 'number'], ['gallery', 'גלריה (מ"ר)', 'number'],
    ['owned', 'נכס בבעלות', 'check'], ['ended', 'ההסכם הסתיים', 'check'],
  ]],
  ['תקופות', [
    ['contractDate', 'תאריך חוזה', 'date'], ['entryDate', 'כניסה לנכס', 'date'], ['contractEnd', 'סיום תקופת חוזה', 'date'],
    ['optionStart', 'תחילת אופציה', 'date'], ['optionEnd', 'סיום אופציה (סוף ההסכם)', 'date'],
    ['noticeMonths', 'הודעה מראש (חודשים)', 'number'], ['optionNotice', 'הודעת אופציה', 'select', ['', 'חיובית', 'שלילית', 'אין אופציה']],
    ['endNotice', 'התראה לפני סיום לפי ההסכם', 'text', null, 'wide'],
  ]],
  ['כספים', [
    ['rent', 'דמי שכירות חודשיים', 'number'], ['mgmtFee', 'דמי ניהול חודשיים', 'number'],
    ['paymentMethod', 'אופן תשלום', 'list', ['מס"ב', 'הוראת קבע', 'שיקים', 'העברה בנקאית']], ['guarantees', 'שטרות / ערבויות'],
    ['incPct', 'תוספת באופציה (%)', 'number'], ['incAmount', 'תוספת באופציה (₪)', 'number'],
    ['incRule', 'מתי חלה התוספת', 'select', [['none', '—'], ['option', 'בכל מימוש אופציה'], ['yearly', 'כל שנה'], ['yearly-option', 'כל שנה בתקופת האופציה'], ['every2', 'כל שנתיים'], ['every5', 'כל 5 שנים'], ['second', 'באופציה השנייה']]],
    ['incText', 'תוספת — כפי שכתוב בהסכם'],
  ]],
  ['הערות', [['notes', 'הערות', 'textarea', null, 'wide'], ['extraNotes', 'הערות נוספות', 'textarea', null, 'wide']]],
];
let editing = null;
function fieldHtml([k, l, type = 'text', opts, cls], p) {
  const v = p[k] ?? '';
  const id = 'ed_' + k;
  if (type === 'check') return `<label class="chk"><input type="checkbox" id="${id}" ${v ? 'checked' : ''}> ${l}</label>`;
  if (type === 'textarea') return `<label class="${cls || ''}">${l}<textarea id="${id}">${esc(v)}</textarea></label>`;
  if (type === 'select') return `<label class="${cls || ''}">${l}<select id="${id}">${opts.map(o => { const [ov, ol] = Array.isArray(o) ? o : [o, o || '—']; return `<option value="${esc(ov)}" ${String(v) === ov ? 'selected' : ''}>${esc(ol)}</option>`; }).join('')}</select></label>`;
  if (type === 'list') return `<label>${l}<input id="${id}" list="${id}_l" value="${esc(v)}"><datalist id="${id}_l">${opts.map(o => `<option value="${esc(o)}">`).join('')}</datalist></label>`;
  return `<label class="${cls || ''}">${l}<input id="${id}" type="${type}" value="${esc(v)}" ${type === 'number' ? 'step="any"' : ''}></label>`;
}
function llHtml(l, i) {
  return `<div class="ll-row" data-i="${i}">
    <label>שם משכיר<input data-l="name" value="${esc(l.name)}"></label>
    <label>מס' חשבון בהנה"ח<input data-l="account" value="${esc(l.account)}"></label>
    <label>ח.פ / ת.ז<input data-l="taxId" value="${esc(l.taxId)}"></label>
    <label>טלפון<input data-l="phone" value="${esc(l.phone)}"></label>
    <button type="button" class="btn ghost small" data-rm="${i}" aria-label="הסרת משכיר">הסר</button></div>`;
}
function openEditor(id) {
  const isNew = !id;
  editing = isNew ? { id: 'p' + Date.now().toString(36), landlords: [], issues: [], alertDays: 365 } : clone(S.props.find(p => p.id === id));
  editing._new = isNew;
  $('#edTitle').textContent = isNew ? 'נכס חדש' : `${editing.branch} · ${editing.name}`;
  $('#edDelete').hidden = isNew;
  $('#edIssues').innerHTML = (editing.issues || []).length ? `<div class="issues-box"><span>לבדיקה: ${editing.issues.map(esc).join(' · ')}</span><button type="button" class="btn small" id="edClearIssues">סמן כנבדק</button></div>` : '';
  const cf = cpiCfg(editing);
  $('#edBody').innerHTML = FIELDS.map(([title, fs]) => `<fieldset><legend>${title}</legend>${fs.map(f => fieldHtml(f, editing)).join('')}</fieldset>`).join('') +
    `<fieldset><legend>הצמדה למדד</legend>
      <label class="chk"><input type="checkbox" id="cp_on" ${cf.on ? 'checked' : ''}> צמוד למדד המחירים לצרכן</label>
      <label>ת. הצמדה (מהחוזה)<input type="date" id="ed_indexDate" value="${editing.indexDate || ''}"></label>
      <label>חודש מדד בסיס (ריק = ברירת מחדל)<input type="month" id="cp_baseYm" value="${cf.baseYm || ''}"></label>
      <label>שכירות בסיס (ריק = דמי השכירות)<input type="number" step="any" id="cp_baseRent" value="${cf.baseRent ?? ''}"></label>
      <label>תדירות עדכון<select id="cp_freq"><option value="">ברירת מחדל (${FREQ_LABEL[S.settings.freq]})</option>${Object.entries(FREQ_LABEL).map(([k, l]) => `<option value="${k}" ${cf.freq === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>רצפה<select id="cp_floor"><option value="">ברירת מחדל (${S.settings.floor ? 'כן' : 'לא'})</option><option value="1" ${cf.floor === true ? 'selected' : ''}>כן, לא יורד מתחת לבסיס</option><option value="0" ${cf.floor === false ? 'selected' : ''}>לא</option></select></label>
      <p class="sub wide" id="cp_preview"></p>
    </fieldset>
    <fieldset><legend>משכירים</legend><div id="llList" class="wide" style="display:grid;gap:8px">${(editing.landlords || []).map(llHtml).join('')}</div>
      <div class="wide"><button type="button" class="btn small" id="llAdd">+ משכיר</button></div></fieldset>`;
  updatePreview();
  $('#editor').showModal();
}
function readEditor() {
  const p = editing;
  FIELDS.flatMap(x => x[1]).forEach(([k, , type]) => {
    const el = $('#ed_' + k); if (!el) return;
    if (type === 'check') p[k] = el.checked;
    else if (type === 'number') p[k] = el.value === '' ? null : +el.value;
    else if (type === 'date') p[k] = el.value || null;
    else p[k] = el.value.trim();
  });
  p.indexDate = $('#ed_indexDate').value || null;
  p.cpi = {
    on: $('#cp_on').checked, baseYm: $('#cp_baseYm').value, baseRent: $('#cp_baseRent').value === '' ? null : +$('#cp_baseRent').value,
    freq: $('#cp_freq').value, floor: $('#cp_floor').value === '' ? null : $('#cp_floor').value === '1',
  };
  p.landlords = $$('#llList .ll-row').map(r => Object.fromEntries($$('[data-l]').filter(i => r.contains(i)).map(i => [i.dataset.l, i.value.trim()])));
  return p;
}
function updatePreview() {
  const p = readEditor(); const r = calcCpi(p);
  $('#cp_preview').innerHTML = !r ? 'לא צמוד' : r.ok ? `מדד בסיס ${ymLabel(r.baseYm)} (${r.src}) ${numf(r.bv, 2)} ← מדד קובע ${ymLabel(r.appliedYm)} ${numf(r.av, 2)}: שינוי ${pct(r.ratio - 1, 2)}, <b>שכירות מעודכנת ${nis(r.newRent)}</b>` : esc(r.err || 'אין נתוני מדד עדיין');
}
$('#edBody').addEventListener('input', () => updatePreview());
$('#edBody').addEventListener('click', e => {
  if (e.target.id === 'llAdd') { readEditor(); editing.landlords.push({ name: '', account: '', taxId: '', phone: '' }); $('#llList').insertAdjacentHTML('beforeend', llHtml(editing.landlords.at(-1), editing.landlords.length - 1)); }
  if (e.target.dataset.rm != null) { e.target.closest('.ll-row').remove(); }
});
$('#edIssues').addEventListener('click', e => { if (e.target.id === 'edClearIssues') { editing.issues = []; $('#edIssues').innerHTML = ''; } });
$('#edSave').onclick = async () => {
  const p = readEditor();
  if (!p.branch && !p.name) { toast('צריך למלא מספר סניף או שם'); return; }
  const isNew = p._new; delete p._new;
  if (await safeSave(() => Store.saveProp(p))) {
    if (isNew) S.props.push(p); else S.props[S.props.findIndex(x => x.id === p.id)] = p;
    if (DEMO) Store.demoSave();
    $('#editor').close(); renderAll(); toast('נשמר');
  }
};
$('#edDelete').onclick = async () => {
  if (!confirm(`למחוק את הנכס "${editing.branch} ${editing.name}"? אי אפשר לבטל.`)) return;
  const id = editing.id;
  S.props = S.props.filter(p => p.id !== id);
  if (await safeSave(() => Store.deleteProp(id))) { $('#editor').close(); renderAll(); toast('נמחק'); }
};
$('#btnAdd').onclick = () => openEditor(null);

// ---------- הגדרות ----------
$('#btnSettings').onclick = () => {
  const s = S.settings;
  $$('input[name=sBase]').forEach(r => r.checked = r.value === s.defaultBase);
  $('#sFileYm').value = s.fileBaseYm; $('#sFreq').value = s.freq; $('#sFloor').checked = s.floor; $('#sWarn').value = s.warnDays; $('#sMonths').value = s.alertMonths || 12; $('#sEmails').value = (s.notifyEmails || []).join(', ');
  $('#settings').showModal();
};
$('#sSave').onclick = async () => {
  S.settings = { defaultBase: $$('input[name=sBase]').find(r => r.checked)?.value || 'file', fileBaseYm: $('#sFileYm').value || DEFAULT_SETTINGS.fileBaseYm, freq: $('#sFreq').value, floor: $('#sFloor').checked, warnDays: +$('#sWarn').value || 90, alertMonths: +$('#sMonths').value || 12,
    notifyEmails: $('#sEmails').value.split(/[,;\s]+/).map(x => x.trim()).filter(x => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)) };
  if (await safeSave(() => Store.saveSettings())) { $('#settings').close(); renderAll(); toast('ההגדרות נשמרו'); }
};

// ---------- ייבוא / ייצוא ----------
let pendingImport = null;
$('#btnImport').onclick = () => $('#fileInput').click();
$('#fileInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    pendingImport = RentalsParser.parseRows(rows);
    const iss = pendingImport.filter(p => p.issues.length).length;
    $('#importBody').innerHTML = `<p>נמצאו <b>${pendingImport.length}</b> נכסים בקובץ "${esc(f.name)}". ב-${iss} מהם יש נתונים לבדיקה, והם יופיעו בלשונית ההתראות.</p>` +
      (S.props.length ? `<p class="err">הייבוא <b>יחליף</b> את כל ${S.props.length} הנכסים הקיימים, כולל עריכות והגדרות הצמדה. הגדרות כלליות והיסטוריית מדדים לא יימחקו.</p><label class="chk"><input type="checkbox" id="impConfirm"> מאשר להחליף את הנתונים הקיימים</label>` : '');
    $('#importDlg').showModal();
  } catch (err) { console.error(err); toast('לא הצלחתי לקרוא את הקובץ'); }
};
$('#importGo').onclick = async () => {
  if (S.props.length && !$('#impConfirm')?.checked) { toast('צריך לסמן אישור החלפה'); return; }
  const old = S.props.map(p => p.id);
  const btn = $('#importGo'); btn.disabled = true;
  S.props = pendingImport;
  const ok = await safeSave(() => Store.replaceAll(pendingImport, old));
  btn.disabled = false;
  if (ok) { $('#importDlg').close(); renderAll(); toast(`יובאו ${pendingImport.length} נכסים`); }
};
$('#btnExport').onclick = () => {
  const list = sortList(filtered(), COLS, { key: 'branch', dir: 1 });
  const rows = list.map(p => {
    const r = calcCpi(p);
    return {
      'סניף': p.branch, 'שם': p.name, 'כתובת': p.address, 'עיר': p.city, 'שטח': p.area, 'גלריה': p.gallery,
      'משכירים': (p.landlords || []).map(l => l.name).join(', '), 'מס\' חשבון': (p.landlords || []).map(l => l.account).filter(Boolean).join(', '),
      'ח.פ/ת.ז': (p.landlords || []).map(l => l.taxId).filter(Boolean).join(', '), 'טלפון': (p.landlords || []).map(l => l.phone).filter(Boolean).join(', '),
      'תאריך חוזה': p.contractDate, 'כניסה לנכס': p.entryDate, 'סיום חוזה': p.contractEnd, 'תחילת אופציה': p.optionStart, 'סיום אופציה': p.optionEnd,
      'הודעה מראש (חודשים)': p.noticeMonths, 'הודעת אופציה': p.optionNotice, 'ת. הצמדה': p.indexDate, 'אופן תשלום': p.paymentMethod,
      'דמי שכירות': p.rent, 'דמי ניהול': p.mgmtFee, 'תוספת באופציה': p.incText,
      'מדד בסיס': r?.baseYm || '', 'מדד קובע': r?.ok ? r.appliedYm : '', 'שינוי %': r?.ok ? +((r.ratio - 1) * 100).toFixed(2) : '', 'שכירות מעודכנת': r?.ok ? Math.round(r.newRent) : '',
      'סטטוס': statusOf(p).l, 'שטרות/ערבויות': p.guarantees, 'הערות': [p.notes, p.extraNotes].filter(Boolean).join(' · '),
    };
  });
  const ws = XLSX.utils.json_to_sheet(rows); ws['!views'] = [{ RTL: true }];
  const wb = XLSX.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'שכירויות');
  XLSX.writeFile(wb, `שכירויות ${todayISO()}.xlsx`);
};

// ---------- ניווט ופילטרים ----------
const TAB_TITLES = { overview: ['סקירה', 'תמונת מצב של כל הנכסים'], props: ['נכסים', 'כל פרטי החוזים, עם עריכה'], alerts: ['התראות', 'סיומי חוזים ואופציות ומועדי הודעה'], cpi: ['הצמדה למדד', 'עדכון שכירות לפי מדד המחירים לצרכן'] };
function goTab(tab) {
  S.tab = tab; lsSet('rentals-tab', tab);
  $$('.side-nav button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
  $$('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + tab));
  $('#pageTitle').textContent = TAB_TITLES[tab][0]; $('#pageSub').textContent = TAB_TITLES[tab][1];
  scrollTo(0, 0);
  Object.values(S.charts).forEach(c => c.resize());
}
$$('.side-nav button').forEach(b => b.onclick = () => goTab(b.dataset.tab));
document.addEventListener('click', e => { const g = e.target.closest('[data-goto]'); if (g) goTab(g.dataset.goto); });
const fmap = { fSearch: 'q', fCity: 'city', fStatus: 'status', fPay: 'pay', fNotice: 'notice' };
Object.entries(fmap).forEach(([id, k]) => $('#' + id).addEventListener('input', e => { S.filters[k] = e.target.value; renderAll(); }));
$('#fClear').onclick = () => { Object.entries(fmap).forEach(([id, k]) => { $('#' + id).value = ''; S.filters[k] = ''; }); renderAll(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => renderAll());

// ---------- אפליקציה במסך הבית + התראות Push ----------
const VAPID_PUBLIC = 'BERuj--NO4Pgz_g-vp6SAnFzfDcdvScK3cAEiHx7dgRzbWA7bRvJJiiBXBjlwGVu2RzfFc4HraO2SBykoz6ITpA';
let swReg = null, installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });
async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try { swReg = await navigator.serviceWorker.register('sw.js'); } catch (e) { console.warn('SW', e); }
  if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
}
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function b64ToU8(s) { const p = '='.repeat((4 - s.length % 4) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); }
function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
async function currentSub() { try { return swReg && await swReg.pushManager.getSubscription(); } catch { return null; } }

$('#btnPush').onclick = async () => {
  const sub = await currentSub();
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let html = '';
  if (isIOS() && !isStandalone()) {
    html = `<div class="note-box">באייפון, התראות עובדות רק מהאייקון במסך הבית.</div>
      <ol class="steps"><li>לוחצים על כפתור השיתוף <i class="ti ti-share"></i> בתחתית Safari</li><li>בוחרים "הוספה למסך הבית"</li><li>פותחים את "שכירויות" מהאייקון, ושם לוחצים שוב על <i class="ti ti-bell-ringing"></i></li></ol>`;
    $('#pushGo').hidden = true;
  } else if (!supported) {
    html = '<p>הדפדפן הזה לא תומך בהתראות. נסה מ-Chrome או מהאייקון במסך הבית.</p>'; $('#pushGo').hidden = true;
  } else {
    const on = sub && Notification.permission === 'granted';
    html = on ? `<div class="note-box"><i class="ti ti-circle-check"></i> ההתראות פעילות במכשיר הזה.</div>` :
      Notification.permission === 'denied' ? '<p class="err">ההתראות חסומות בהגדרות הדפדפן. צריך לאשר אותן בהגדרות האתר, ואז לנסות שוב.</p>' :
      '<p>אחרי ההפעלה תקבל התראה לטלפון 12 חודשים לפני סיום חוזה או אופציה, חודש לפני מועד ההודעה, וביום מועד ההודעה. הבדיקה נעשית פעם ביום בבוקר.</p>';
    if (!isStandalone() && installEvt) html += `<p><button type="button" class="btn small" id="installBtn"><i class="ti ti-device-mobile-plus"></i> התקנה במסך הבית</button></p>`;
    $('#pushGo').hidden = false; $('#pushGo').textContent = on ? 'רענון ההרשמה' : 'הפעלת התראות במכשיר הזה';
  }
  const emails = (S.settings.notifyEmails || []);
  html += `<p class="sub">מיילים: ${emails.length ? emails.map(esc).join(', ') : 'לא הוגדרו. אפשר להוסיף ב"הגדרות".'}</p>`;
  $('#pushBody').innerHTML = html;
  $('#installBtn')?.addEventListener('click', async () => { installEvt.prompt(); installEvt = null; });
  $('#pushDlg').showModal();
};
$('#pushGo').onclick = async () => {
  try {
    if (!swReg) await registerSW();
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('ההתראות לא אושרו'); return; }
    let sub = await swReg.pushManager.getSubscription();
    if (!sub) sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(VAPID_PUBLIC) });
    const json = sub.toJSON();
    const entry = { endpoint: json.endpoint, keys: json.keys, email: Store.user?.email || 'demo', ua: navigator.userAgent.slice(0, 160), at: new Date().toISOString() };
    const id = 's' + hashStr(json.endpoint);
    if (DEMO) toast('מצב הדגמה: ההרשמה לא נשמרה בענן');
    else await Store.db.collection(COL).doc('_push').set({ subs: { [id]: entry } }, { merge: true });
    $('#pushDlg').close(); toast('ההתראות הופעלו במכשיר הזה');
  } catch (e) { console.error(e); toast('הפעלת ההתראות נכשלה: ' + e.message, 5000); }
};

// ---------- הפעלה ----------
(async function boot() {
  try {
    const ok = await Store.init();
    if (!ok) return;
    await Store.load();
  } catch (e) {
    console.error(e);
    document.body.innerHTML = `<div class="login"><div class="login-card"><h2>שגיאה בטעינה</h2><p>${esc(e.code === 'permission-denied' ? 'למשתמש הזה אין הרשאה לנתוני השכירויות.' : e.message)}</p><button class="btn" onclick="firebase.auth().signOut().then(()=>location.reload())">התחברות עם משתמש אחר</button></div></div>`;
    return;
  }
  $('#login').hidden = true; $('#app').hidden = false;
  renderColPick();
  renderAll();
  goTab(TAB_TITLES[lsGet('rentals-tab')] ? lsGet('rentals-tab') : 'overview');
  if (new URLSearchParams(location.search).get('tab') in TAB_TITLES) goTab(new URLSearchParams(location.search).get('tab'));
  registerSW();
  if (!S.props.length) toast('אין עדיין נתונים. לחץ "ייבוא Excel" כדי לטעון את קובץ השכירויות.', 6000);
  checkCpi(false);
})();

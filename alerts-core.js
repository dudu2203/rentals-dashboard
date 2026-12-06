/* לוגיקת אירועי חוזה (סיום חוזה / אופציה) — משותפת לדף ולבדיקה היומית (GitHub Actions).
   דפדפן: window.AlertsCore · node: require('./alerts-core.js') */
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const fmtDate = iso => iso ? iso.split('-').reverse().join('/') : '—';
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  function addMonthsISO(iso, n) {
    const [y, m, d] = iso.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + n, 1));
    const ld = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, ld))}`;
  }
  function addDaysISO(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function todayIL() { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date()); }

  function statusOf(p, t) {
    if (p.owned) return { k: 'owned', l: 'בבעלות', c: 'info' };
    if (p.ended) return { k: 'ended', l: 'הסתיים', c: '' };
    if (p.rent == null && !p.contractEnd && !p.optionEnd) return { k: 'missing', l: 'חסר מידע', c: '' };
    if (p.contractEnd && t <= p.contractEnd) return { k: 'contract', l: 'בתקופת חוזה', c: 'good' };
    if (p.optionEnd && t <= p.optionEnd) return { k: 'option', l: 'בתקופת אופציה', c: 'good' };
    if (p.contractEnd || p.optionEnd) return { k: 'expired', l: 'פג תוקף', c: 'crit' };
    return { k: 'nodate', l: 'ללא תאריך סיום', c: 'warn' };
  }
  const finalEnd = p => [p.contractEnd, p.optionEnd].filter(Boolean).sort().pop() || null;

  // settings: { warnDays, alertMonths }
  function eventsOf(p, settings, t) {
    if (p.owned || p.ended) return [];
    const ev = [], nm = p.noticeMonths;
    const hasOpt = p.optionEnd && p.contractEnd && p.optionEnd > p.contractEnd;
    if (p.contractEnd) {
      const deadline = nm ? addMonthsISO(p.contractEnd, -nm) : null;
      let action;
      if (hasOpt) action = p.optionNotice === 'חיובית' ? `יש לשלוח הודעת מימוש אופציה עד ${fmtDate(deadline)}` :
        p.optionNotice === 'שלילית' ? `האופציה מתחדשת אוטומטית. כדי לא להמשיך, צריך להודיע עד ${fmtDate(deadline)}` : 'לבדוק את תנאי מימוש האופציה';
      else action = deadline ? `סוף ההסכם. החלטה על המשך או יציאה עד ${fmtDate(deadline)}` : 'סוף ההסכם, אין אופציה';
      ev.push({ kind: 'contract', type: hasOpt ? 'סיום תקופת חוזה (מעבר לאופציה)' : 'סיום הסכם', date: p.contractEnd, deadline, action });
    }
    if (hasOpt || (p.optionEnd && !p.contractEnd)) {
      const deadline = nm ? addMonthsISO(p.optionEnd, -nm) : null;
      ev.push({ kind: 'option', type: 'סיום תקופת האופציה', date: p.optionEnd, deadline, action: deadline ? `סוף ההסכם כולל אופציות. משא ומתן על חוזה חדש עד ${fmtDate(deadline)}` : 'סוף ההסכם כולל אופציות' });
    }
    const fe = finalEnd(p);
    return ev.map(e => {
      const key = e.deadline && e.deadline < e.date ? e.deadline : e.date;
      const days = daysBetween(t, key), daysToDate = daysBetween(t, e.date);
      let lvl;
      if (daysToDate < 0) lvl = e.date === fe ? 'expired' : 'done';
      else if (days < 0) lvl = 'overdue';
      else if (days <= (settings.warnDays || 90)) lvl = 'crit';
      else if (e.date <= addMonthsISO(t, settings.alertMonths || 12)) lvl = 'warn';
      else lvl = 'later';
      return { ...e, p, key, days, daysToDate, lvl };
    }).filter(e => e.lvl !== 'done');
  }

  // נקודות שבהן נשלחת התראה לטלפון/מייל — כל אחת פעם אחת בלבד.
  // מחזיר [{id, when, title, body}] — when = התאריך שממנו ההתראה "מגיעה"
  function notifyPoints(p, settings, t) {
    const out = [];
    for (const e of eventsOf(p, settings, t)) {
      if (e.lvl === 'expired') continue;
      const name = `${p.branch} ${p.name}`.trim();
      const base = `${p.id}|${e.kind}|${e.date}`;
      const months = settings.alertMonths || 12;
      out.push({ id: `${base}|m${months}`, when: addMonthsISO(e.date, -months), title: `${name}: ${e.type} בעוד ${months} חודשים`, body: `${fmtDate(e.date)} · ${e.action}` });
      if (e.deadline && e.deadline < e.date) {
        out.push({ id: `${base}|d30`, when: addDaysISO(e.deadline, -30), title: `${name}: חודש למועד ההודעה`, body: `מועד אחרון להודעה ${fmtDate(e.deadline)} · ${e.action}` });
        out.push({ id: `${base}|d0`, when: e.deadline, title: `${name}: היום מועד אחרון להודעה`, body: e.action });
      } else {
        out.push({ id: `${base}|t30`, when: addDaysISO(e.date, -30), title: `${name}: ${e.type} בעוד חודש`, body: `${fmtDate(e.date)} · ${e.action}` });
      }
    }
    // רק מה שהגיע זמנו. מה שכבר נשלח מסונן לפי היומן בצד השולח.
    return out.filter(x => x.when <= t);
  }

  const api = { statusOf, finalEnd, eventsOf, notifyPoints, addMonthsISO, addDaysISO, daysBetween, fmtDate, todayIL };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AlertsCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

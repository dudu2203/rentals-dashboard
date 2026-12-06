/* ניקוי ייבוא קובץ השכירויות (Excel) למבנה נכסים אחיד.
   עובד גם בדפדפן (window.RentalsParser) וגם ב-node (module.exports). */
(function (root) {
  'use strict';

  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

  // מחזיר {date:'YYYY-MM-DD'|null, issue:string|null}
  function parseDate(v) {
    if (v === null || v === undefined || v === '') return { date: null, issue: null };
    let y, m, d;
    if (v instanceof Date) {
      // SheetJS מחזיר תאריכים בשעון מקומי; עיגול לחצות הקרובה
      const t = new Date(v.getTime() + 12 * 3600 * 1000);
      y = t.getFullYear(); m = t.getMonth() + 1; d = t.getDate();
      if (y < 1950) return { date: null, issue: 'תאריך לא תקין בקובץ' };
    } else if (typeof v === 'number') {
      return { date: null, issue: 'תאריך לא תקין בקובץ' };
    } else {
      const s = String(v).trim();
      const mm = s.match(/^(\d{1,2})\s*[.\/\\-]\s*(\d{1,2})\s*[.\/\\-]\s*(\d{2,4})$/);
      if (!mm) return { date: null, issue: `תאריך לא מזוהה: "${s}"` };
      d = +mm[1]; m = +mm[2]; y = +mm[3];
      if (y < 100) y += 2000;
    }
    let issue = null;
    if (y > 2100) { y -= 1000; issue = `תוקנה שנה ${y + 1000}→${y}`; }
    if (m < 1 || m > 12) return { date: null, issue: 'חודש לא תקין' };
    const ld = lastDay(y, m);
    if (d > ld) { issue = `יום ${d}/${m} לא קיים, תוקן ל-${ld}`; d = ld; }
    return { date: iso(y, m, d), issue };
  }

  function parseArea(v) {
    if (v === null || v === undefined || v === '') return { area: null, gallery: null };
    if (typeof v === 'number') return { area: v, gallery: null };
    const mm = String(v).match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
    if (mm) return { area: +mm[1], gallery: +mm[2] };
    const n = parseFloat(v);
    return { area: isNaN(n) ? null : n, gallery: null };
  }

  // "תוספת באופציה" → {pct, amount, rule, text}
  // rule: 'option' (בכל מימוש אופציה) | 'yearly' | 'every2' | 'every5' | 'second' | 'none'
  function parseIncrease(v) {
    const out = { pct: null, amount: null, rule: 'none', text: v == null ? '' : String(v).trim() };
    if (v === null || v === undefined || v === '') return out;
    if (typeof v === 'number') {
      if (v === 0) return out;
      out.pct = v < 1 ? +(v * 100).toFixed(2) : v; out.rule = 'option'; out.text = out.pct + '% באופציה';
      return out;
    }
    const s = out.text;
    if (s === '-' || s === 'אין') { out.text = ''; return out; }
    const p = s.match(/(\d+(?:\.\d+)?)\s*%/);
    const a = s.match(/(\d[\d,]*)\s*₪/);
    if (p) out.pct = +p[1];
    else if (a) out.amount = +a[1].replace(/,/g, '');
    if (/שנתיים/.test(s)) out.rule = 'every2';
    else if (/חמש שנים/.test(s)) out.rule = 'every5';
    else if (/כל שנה|בכל שנה/.test(s) && !/אופציה/.test(s)) out.rule = 'yearly';
    else if (/בכל שנה באופציה/.test(s)) out.rule = 'yearly-option';
    else if (/שניה/.test(s)) out.rule = 'second';
    else out.rule = 'option';
    return out;
  }

  const num = v => (v === null || v === undefined || v === '' || isNaN(+v)) ? null : +v;
  const str = v => (v === null || v === undefined) ? '' : String(v).trim();
  const monthsOf = v => { const m = str(v).match(/(\d+)/); return m ? +m[1] : null; };

  // תאריך → חודש המדד הידוע באותו יום (המדד מתפרסם ב-15 לחודש העוקב)
  function knownIndexMonth(isoDate) {
    if (!isoDate) return null;
    let [y, m, d] = isoDate.split('-').map(Number);
    m -= d >= 15 ? 1 : 2;
    while (m < 1) { m += 12; y--; }
    return `${y}-${pad(m)}`;
  }

  // rows: מערך מערכים (שורה ראשונה = כותרות), כמו XLSX.utils.sheet_to_json(ws,{header:1})
  function parseRows(rows) {
    const out = [];
    let seq = 0;
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const c = k => r[k];
      if (!str(c(1)) && !str(c(3))) continue;
      const issues = [];
      const dt = k => { const p = parseDate(c(k)); if (p.issue) issues.push(p.issue); return p.date; };
      const ar = parseArea(c(6));
      const inc = parseIncrease(c(21));
      const extra = str(c(25));
      const landlord = { name: str(c(2)), account: str(c(0)), taxId: str(c(9)), phone: str(c(8)) };
      const rec = {
        branch: str(c(1)),
        name: str(c(3)),
        address: str(c(4)),
        city: str(c(5)),
        area: ar.area, gallery: ar.gallery,
        guarantees: str(c(7)),
        contractDate: dt(10),
        contractEnd: dt(11),
        entryDate: dt(12),
        alertDays: num(c(13)) ?? 365,
        indexDate: dt(14),
        paymentMethod: str(c(15)),
        optionStart: dt(16),
        optionEnd: dt(17),
        rent: num(c(18)),
        endNotice: str(c(19)),
        mgmtFee: num(c(20)),
        incPct: inc.pct, incAmount: inc.amount, incRule: inc.rule, incText: inc.text,
        notes: str(c(22)),
        noticeMonths: monthsOf(c(23)),
        optionNotice: str(c(24)) || (str(c(23)) === 'אין אופציה' ? 'אין אופציה' : ''),
        extraNotes: extra,
        owned: /בבעלות/.test(extra),
        ended: /הסכם הסתיים/.test(extra),
        landlords: (landlord.name || landlord.account || landlord.taxId || landlord.phone) ? [landlord] : [],
        issues,
      };
      if (str(c(23)) === 'אין אופציה') rec.noticeMonths = null;
      // מספר טלפון שהוזן בעמודת ח.פ וכו' — משאירים כמו שהוא
      // מיזוג: שורה באותו סניף בלי כתובת ובלי שכירות = משכיר נוסף של הנכס הקודם
      const prev = out[out.length - 1];
      if (prev && prev.branch === rec.branch && !rec.address && rec.rent == null) {
        prev.landlords.push(...rec.landlords);
        continue;
      }
      if (inc.text && inc.pct == null && inc.amount == null) issues.push(`תוספת אופציה לא מפוענחת: "${inc.text}"`);
      if (!rec.owned && rec.rent == null) issues.push('חסרים דמי שכירות');
      if (!rec.contractEnd && !rec.optionEnd && !rec.owned) issues.push('חסר תאריך סיום');
      rec.id = 'p' + (++seq).toString().padStart(3, '0') + '_' + rec.branch;
      out.push(rec);
    }
    return out;
  }

  const api = { parseRows, parseDate, parseArea, parseIncrease, knownIndexMonth };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RentalsParser = api;
})(typeof window !== 'undefined' ? window : globalThis);

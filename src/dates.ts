import type { DateStr, RepeatUnit } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function toDateStr(d: Date): DateStr {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function todayStr(now: Date = new Date()): DateStr {
  return toDateStr(now);
}

export function parseDateStr(s: DateStr): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: DateStr, n: number): DateStr {
  const d = parseDateStr(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

function addMonthsClamped(d: Date, months: number): Date {
  const day = d.getDate();
  const r = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const lastDay = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(day, lastDay));
  return r;
}

export function addInterval(s: DateStr, every: number, unit: RepeatUnit): DateStr {
  const d = parseDateStr(s);
  switch (unit) {
    case 'day':
      return addDays(s, every);
    case 'week':
      return addDays(s, every * 7);
    case 'month':
      return toDateStr(addMonthsClamped(d, every));
    case 'year':
      return toDateStr(addMonthsClamped(d, every * 12));
  }
}

/** Whole days from a to b (positive when b is later). */
export function diffDays(a: DateStr, b: DateStr): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function weekdayName(s: DateStr, short = false): string {
  const name = WEEKDAYS[parseDateStr(s).getDay()];
  return short ? name.slice(0, 3) : name;
}

/** Friendly relative label: Today, Tomorrow, Friday, Dec 9, Dec 9, 2027. */
export function formatDate(s: DateStr, today: DateStr): string {
  const diff = diffDays(today, s);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return weekdayName(s);
  const d = parseDateStr(s);
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === parseDateStr(today).getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

export function formatLongDate(s: DateStr): string {
  const d = parseDateStr(s);
  return `${weekdayName(s)}, ${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/**
 * Parse words such as: today, tomorrow, yesterday, mon, friday, +3d, +2w, +1m, +1y,
 * 2026-12-25 or 12/25. Weekdays mean the next such day after today.
 */
export function parseNaturalDate(input: string, today: DateStr): DateStr | null {
  const w = input.trim().toLowerCase();
  if (!w) return null;
  if (w === 'today' || w === 'tod' || w === 'now') return today;
  if (w === 'tomorrow' || w === 'tom' || w === 'tmr') return addDays(today, 1);
  if (w === 'yesterday') return addDays(today, -1);
  if (w === 'next week' || w === 'nextweek') return addDays(today, 7);

  const rel = /^\+?(\d+)\s*(d|day|days|w|wk|week|weeks|m|mo|month|months|y|yr|year|years)$/.exec(w);
  if (rel) {
    const n = Number(rel[1]);
    const u = rel[2][0];
    const unit: RepeatUnit = u === 'd' ? 'day' : u === 'w' ? 'week' : u === 'm' ? 'month' : 'year';
    return addInterval(today, n, unit);
  }

  const wd = WEEKDAYS.findIndex((name) => {
    const n = name.toLowerCase();
    return w.length >= 3 && n.startsWith(w);
  });
  if (wd >= 0) {
    const cur = parseDateStr(today).getDay();
    let delta = (wd - cur + 7) % 7;
    if (delta === 0) delta = 7;
    return addDays(today, delta);
  }

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(w);
  if (iso) return toDateStr(new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));

  const md = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(w);
  if (md) {
    const t = parseDateStr(today);
    let year = md[3] ? Number(md[3]) : t.getFullYear();
    if (year < 100) year += 2000;
    let s = toDateStr(new Date(year, Number(md[1]) - 1, Number(md[2])));
    if (!md[3] && s < today) s = toDateStr(new Date(year + 1, Number(md[1]) - 1, Number(md[2])));
    return s;
  }
  return null;
}

export function formatEstimate(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Uganda's public holidays, worked out for any year — PURE, nothing stored.
 *
 * Ten fixed dates, Good Friday and Easter Monday (from the Easter calculation), and the two Eids.
 * Eid follows the moon and is confirmed only days before, so its date here is EXPECTED and can be a
 * day out: a school that enters the confirmed date on the Holidays page replaces the expected one.
 * Holidays falling on a weekend stay on that date. One-off holidays (elections, state funerals…)
 * cannot be calculated; schools add those on the Holidays page.
 */
export type PublicHolidayKey =
  | 'newYear' | 'liberation' | 'luwum' | 'women' | 'goodFriday' | 'easterMonday' | 'labour' | 'martyrs'
  | 'heroes' | 'independence' | 'christmas' | 'boxing' | 'eidFitr' | 'eidAdha';
export interface PublicHoliday { date: string; key: PublicHolidayKey; name: string; expected: boolean }

const FIXED: Array<[string, PublicHolidayKey, string]> = [
  ['01-01', 'newYear', "New Year's Day"], ['01-26', 'liberation', 'NRM Liberation Day'],
  ['02-16', 'luwum', 'Archbishop Janani Luwum Day'], ['03-08', 'women', "International Women's Day"],
  ['05-01', 'labour', 'Labour Day'], ['06-03', 'martyrs', "Uganda Martyrs' Day"], ['06-09', 'heroes', "National Heroes' Day"],
  ['10-09', 'independence', 'Independence Day'], ['12-25', 'christmas', 'Christmas Day'], ['12-26', 'boxing', 'Boxing Day'],
];
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

/** Easter Sunday, Gregorian calendar (Meeus/Jones/Butcher). */
function easterMs(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}

/** 1 Shawwal and 10 Dhu al-Hijja by the Umm al-Qura calendar. A year can hold two of the same Eid. */
function eids(y: number): PublicHoliday[] {
  const f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
  if (!f.resolvedOptions().calendar.startsWith('islamic')) return []; // runtime without that calendar: show none, not wrong ones
  const out: PublicHoliday[] = [];
  for (let ms = Date.UTC(y, 0, 1); ms < Date.UTC(y + 1, 0, 1); ms += DAY) {
    const parts = f.formatToParts(ms);
    const d = Number(parts.find((p) => p.type === 'day')?.value), m = Number(parts.find((p) => p.type === 'month')?.value);
    if (m === 10 && d === 1) out.push({ date: iso(ms), key: 'eidFitr', name: 'Eid al-Fitr', expected: true });
    if (m === 12 && d === 10) out.push({ date: iso(ms), key: 'eidAdha', name: 'Eid al-Adha', expected: true });
  }
  return out;
}

const cache = new Map<number, PublicHoliday[]>();
export function publicHolidays(year: number): PublicHoliday[] {
  const hit = cache.get(year);
  if (hit) return hit;
  const easter = easterMs(year);
  const list = [
    ...FIXED.map(([md, key, name]) => ({ date: `${year}-${md}`, key, name, expected: false })),
    { date: iso(easter - 2 * DAY), key: 'goodFriday' as const, name: 'Good Friday', expected: false },
    { date: iso(easter + DAY), key: 'easterMonday' as const, name: 'Easter Monday', expected: false },
    ...eids(year),
  ].sort((a, b) => a.date.localeCompare(b.date));
  cache.set(year, list);
  return list;
}

export interface NamedDate { date: string; name: string }
const isEid = (name: string) => /\b(eid|idd|id[- ]ul|id al)\b|عيد الفطر|عيد الأضحى/i.test(name);

/** The public holiday a school's own entry stands for: same date, or a confirmed Eid within 3 days of the expected one. */
export function publicKeyOf(own: NamedDate): PublicHolidayKey | null {
  const y = Number(own.date.slice(0, 4)), eid = isEid(own.name);
  const near = [y - 1, y, y + 1].flatMap(publicHolidays);
  return near.find((h) => h.date === own.date)?.key
    ?? near.find((h) => eid && h.expected && Math.abs(Date.parse(h.date) - Date.parse(own.date)) <= 3 * DAY)?.key ?? null;
}

/** Public holidays between two dates, minus those the school has entered itself (same day, or the confirmed Eid). */
export function publicHolidaysBetween(from: string, to: string, own: NamedDate[]): PublicHoliday[] {
  const taken = new Set(own.map((h) => h.date));
  const ownEids = own.filter((h) => isEid(h.name)).map((h) => Date.parse(h.date));
  const out: PublicHoliday[] = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) out.push(...publicHolidays(y));
  return out.filter((h) => h.date >= from && h.date <= to && !taken.has(h.date)
    && !(h.expected && ownEids.some((e) => Math.abs(e - Date.parse(h.date)) <= 3 * DAY)));
}

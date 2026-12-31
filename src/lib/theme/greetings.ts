/**
 * What the login page wishes people today. Pure: works from a date, nothing else.
 * Order: a custom message from Control Center → Login Pages, then a public holiday or season below,
 * then nothing (the page's normal heading). Dates are Uganda's (Africa/Kampala). Easter is
 * calculated; the Eids and Ramadan follow the moon, so their dates here can be a day out.
 */
import { publicHolidays, type PublicHolidayKey } from '@/lib/attendance/insights/public-holidays';

export type Decor = 'party' | 'snow' | 'flag' | 'lights' | null;
export interface Greeting { title: string; text: string; decor: Decor }
export interface Occasion extends Greeting { id: string; name: string; from: string; to: string }
export interface CustomGreeting { title: string; text: string; from: string; to: string }
export interface GreetingSettings { on: boolean; animate: boolean; off: string[]; custom: CustomGreeting[] }
export const DEFAULT_GREETINGS: GreetingSettings = { on: true, animate: true, off: [], custom: [] };

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const add = (date: string, days: number) => iso(Date.parse(date) + days * DAY);
export const kampalaToday = (now = Date.now()) => iso(now + 3 * 3_600_000);

/** From how many days before the holiday until how many after, and the words. The first match in the list wins. */
const HOLIDAYS: Record<PublicHolidayKey, [name: string, before: number, after: number, title: string, text: string, decor: Decor]> = {
  newYear: ['New Year', 0, 6, 'Happy New Year {year}!', 'Wishing your school a year of good health, hard work and great results.', 'party'],
  liberation: ['Liberation Day', 0, 0, 'Happy Liberation Day!', 'Wishing you a peaceful day.', 'flag'],
  luwum: ['Archbishop Janani Luwum Day', 0, 0, 'Remembering Archbishop Janani Luwum', 'A day to remember his courage and faith.', null],
  women: ["Women's Day", 0, 0, "Happy Women's Day!", 'Thank you to every woman and girl who makes our schools better.', 'party'],
  goodFriday: ['Good Friday', 0, 0, 'A blessed Good Friday', 'Wishing you a day of peace and reflection.', null],
  easterMonday: ['Easter', 2, 0, 'Happy Easter!', 'Wishing you joy, hope and time with the people you love.', 'lights'],
  labour: ['Labour Day', 0, 0, 'Happy Labour Day!', 'Thank you to everyone whose work keeps our schools running.', 'party'],
  martyrs: ['Uganda Martyrs\' Day', 0, 0, "Happy Uganda Martyrs' Day", 'Remembering their faith and courage.', null],
  heroes: ["National Heroes' Day", 0, 0, "Happy National Heroes' Day!", 'Every teacher is a hero to somebody.', 'flag'],
  independence: ['Independence Day', 0, 0, 'Happy Independence Day, Uganda!', 'For God and my country.', 'flag'],
  christmas: ['Christmas', 5, 0, 'Merry Christmas!', 'Wishing you a joyful Christmas with family and friends.', 'snow'],
  boxing: ['Boxing Day', 0, 0, 'Happy Boxing Day!', 'We hope your Christmas was a joyful one.', 'snow'],
  eidFitr: ['Eid al-Fitr', 0, 2, 'Eid Mubarak!', 'Wishing you and your family a blessed Eid al-Fitr.', 'lights'],
  eidAdha: ['Eid al-Adha', 0, 2, 'Eid Mubarak!', 'Wishing you and your family a blessed Eid al-Adha.', 'lights'],
};

/** Every occasion of a year, in date order. */
export function occasions(year: number): Occasion[] {
  const out: Occasion[] = [];
  for (const h of publicHolidays(year)) {
    const [name, before, after, title, text, decor] = HOLIDAYS[h.key];
    out.push({ id: h.key, name, from: add(h.date, -before), to: add(h.date, after), title: title.replace('{year}', String(year)), text, decor });
    // Ramadan is the month before; greet its first three days.
    if (h.key === 'eidFitr') out.push({ id: 'ramadan', name: 'Start of Ramadan', from: add(h.date, -30), to: add(h.date, -28), title: 'Ramadan Kareem', text: 'Wishing you a blessed and peaceful month.', decor: 'lights' });
  }
  out.push({ id: 'yearEnd', name: 'End of the year', from: `${year}-12-27`, to: `${year}-12-30`, title: 'Compliments of the season!', text: 'Thank you for a wonderful year together.', decor: 'party' });
  out.push({ id: 'newYearEve', name: "New Year's Eve", from: `${year}-12-31`, to: `${year}-12-31`, title: "Happy New Year's Eve!", text: `Thank you for ${year}. We look forward to ${year + 1} with you.`, decor: 'party' });
  return out.sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

/** The greeting for a date, or null for an ordinary day. */
export function greetingFor(date: string, s: GreetingSettings = DEFAULT_GREETINGS): Greeting | null {
  const own = s.custom.find((c) => c.from <= date && date <= c.to);
  const decorate = (g: Greeting): Greeting => ({ title: g.title, text: g.text, decor: s.animate ? g.decor : null });
  if (own) return decorate({ ...own, decor: 'party' });
  if (!s.on) return null;
  const today = occasions(Number(date.slice(0, 4))).filter((o) => o.from <= date && date <= o.to && !s.off.includes(o.id));
  // Two on one day: the shorter one is the special one (an Eid inside New Year week).
  const length = (o: Occasion) => Date.parse(o.to) - Date.parse(o.from);
  today.sort((a, b) => length(a) - length(b));
  return today[0] ? decorate(today[0]) : null;
}

const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && iso(Date.parse(v)) === v;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

export function cleanGreetings(raw: unknown): GreetingSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const known = new Set([...Object.keys(HOLIDAYS), 'ramadan', 'yearEnd', 'newYearEve']);
  return {
    on: r.on !== false, animate: r.animate !== false,
    off: Array.isArray(r.off) ? [...new Set(r.off.filter((x: unknown): x is string => typeof x === 'string' && known.has(x)))] : [],
    custom: (Array.isArray(r.custom) ? r.custom : []).slice(0, 20)
      .map((c: any) => ({ title: text(c?.title, 80), text: text(c?.text, 200), from: c?.from, to: c?.to }))
      .filter((c: CustomGreeting) => c.title && isDate(c.from) && isDate(c.to) && c.from <= c.to),
  };
}

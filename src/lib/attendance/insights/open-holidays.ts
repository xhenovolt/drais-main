/**
 * Holidays on which a school stays open and tracks attendance as on any other day.
 *
 * Off (the default) is a holiday: nobody is marked absent. On is an ordinary school day: present, late
 * and absent are all recorded. Kept as one JSON list in the existing school_settings table, like the
 * other single per-school attendance settings. A public holiday is remembered by its name, so the
 * choice holds every year and also covers the confirmed Eid date a school enters itself.
 */
import { query } from '@/lib/db';

const KEY = 'attendance.open_holidays';
/** a public holiday key such as "eidFitr", or "id:<holidays.id>" for a school's own holiday */
export type HolidayToken = string;

export function parseOpenHolidays(raw: string | null | undefined): Set<HolidayToken> {
  try {
    const v = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch { return new Set(); }
}

async function row(schoolId: number): Promise<{ id: number; value_text: string | null } | undefined> {
  return ((await query(
    `SELECT id, value_text FROM school_settings WHERE school_id = ? AND key_name = ? LIMIT 1`, [schoolId, KEY],
  )) as any[])[0];
}

export async function loadOpenHolidays(schoolId: number): Promise<Set<HolidayToken>> {
  try { return parseOpenHolidays((await row(schoolId))?.value_text); } catch { return new Set(); }
}

export async function setHolidayOpen(schoolId: number, token: HolidayToken, open: boolean): Promise<void> {
  const existing = await row(schoolId);
  const list = parseOpenHolidays(existing?.value_text);
  if (open) list.add(token); else list.delete(token);
  const value = JSON.stringify([...list].sort());
  if (existing) await query(`UPDATE school_settings SET value_text = ? WHERE id = ?`, [value, existing.id]);
  else await query(`INSERT INTO school_settings (school_id, key_name, value_text) VALUES (?, ?, ?)`, [schoolId, KEY, value]);
}

/**
 * Where looks are kept (server only), always in the hosted database.
 *   • a school's own look: `school_looks` (migration 073, also created here on first use)
 *   • the Control Center's own look: one platform setting
 * They are separate on purpose. No function here lets the Control Center write a school's look, or
 * one school write another's: every school function takes the signed-in session's school id.
 */
import { query } from '@/lib/control/db';
import { getSetting, setSetting } from '@/lib/control/platform-settings';
import { completeLook, lookEntry, type Look } from '@/lib/theme/look';
import { allowedThemes } from '@/lib/theme/school-themes';

let ensured: Promise<void> | null = null;
function ensureSchema(): Promise<void> {
  ensured ??= query(
    `CREATE TABLE IF NOT EXISTS school_looks (
       school_id BIGINT NOT NULL PRIMARY KEY, look_code VARCHAR(40) NOT NULL, look JSON NOT NULL, personal_mode TINYINT(1) NOT NULL DEFAULT 1,
       tab_icon TINYINT(1) NOT NULL DEFAULT 0, updated_by BIGINT NULL,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`, [],
  ).then(() => undefined).catch((e) => { ensured = null; throw e; });
  return ensured;
}
const parse = (v: unknown): any => { if (typeof v !== 'string') return v ?? null; try { return JSON.parse(v); } catch { return null; } };

export interface SchoolLook {
  /** The look the school started from and its own full copy. Both null = the older colours-only branding. */
  code: string | null; look: Look | null;
  personalMode: boolean; tabIcon: boolean; logo: string | null;
  /** Colour sets the plan allows (Control Center → Plans → Themes). null = all, and own colours. */
  colours: string[] | null;
}

export async function getSchoolLook(schoolId: number): Promise<SchoolLook> {
  await ensureSchema();
  const [rows, plan] = await Promise.all([
    query(`SELECT s.logo_url, l.look_code, l.look, l.personal_mode, l.tab_icon FROM schools s LEFT JOIN school_looks l ON l.school_id = s.id WHERE s.id = ? LIMIT 1`, [schoolId]) as Promise<any[]>,
    // Asked separately: a database whose plans were never opened has no such column yet.
    query(`SELECT p.allowed_themes FROM schools s JOIN subscription_plans p ON p.code = s.subscription_plan WHERE s.id = ? LIMIT 1`, [schoolId]).catch(() => []) as Promise<any[]>,
  ]);
  const r = rows[0] ?? {};
  return {
    code: r.look_code ? String(r.look_code) : null, look: r.look_code ? completeLook(parse(r.look)) : null,
    personalMode: r.personal_mode == null || Number(r.personal_mode) === 1, tabIcon: Number(r.tab_icon) === 1,
    logo: r.logo_url ? String(r.logo_url) : null, colours: allowedThemes(plan[0]?.allowed_themes),
  };
}

export async function saveSchoolLook(schoolId: number, s: { code: string; look: Look; personalMode: boolean; tabIcon: boolean } | null, by: number | null): Promise<void> {
  await ensureSchema();
  if (!s) await query(`DELETE FROM school_looks WHERE school_id = ?`, [schoolId]);
  else {
    await query(
      `INSERT INTO school_looks (school_id, look_code, look, personal_mode, tab_icon, updated_by) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE look_code = VALUES(look_code), look = VALUES(look), personal_mode = VALUES(personal_mode), tab_icon = VALUES(tab_icon), updated_by = VALUES(updated_by)`,
      [schoolId, s.code, JSON.stringify(s.look), s.personalMode ? 1 : 0, s.tabIcon ? 1 : 0, by]);
  }
  // Keep the older colour columns in step, for the pages that still read them.
  const l = s?.look;
  const radius = !l ? 'lg' : l.radius < 2 ? 'none' : l.radius <= 4 ? 'sm' : l.radius <= 6 ? 'md' : l.radius <= 10 ? 'lg' : 'xl';
  await query(
    `INSERT INTO school_theme_settings (school_id, primary_color, secondary_color, accent_color, glass_enabled, border_radius) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE primary_color = VALUES(primary_color), secondary_color = VALUES(secondary_color), accent_color = VALUES(accent_color),
       glass_enabled = VALUES(glass_enabled), border_radius = VALUES(border_radius)`,
    [schoolId, l?.primary ?? null, l?.secondary ?? null, l?.accent ?? null, l?.card === 'glass' ? 1 : 0, radius]);
}

/** The Control Center's own look. null = the look it has always had. */
export async function getConsoleLook(): Promise<{ code: string; look: Look } | null> {
  const v = parse(await getSetting('console_look'));
  return v && lookEntry(v.code) ? { code: v.code, look: completeLook(v.look) } : null;
}
export async function saveConsoleLook(v: { code: string; look: Look } | null): Promise<void> {
  await setSetting('console_look', v ? JSON.stringify(v) : null);
}

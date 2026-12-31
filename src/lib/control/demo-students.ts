/**
 * Demo totals: sample "Active Learners" and "Schools" numbers a super admin sets for Control Center demonstrations.
 * They change only those two tiles on /control/dashboard. The "Demo data" badge is a switch in Control Center
 * Settings, hidden by default. The real totals are sent to super admins only. Schools never see any of this, and
 * no record, limit, bill or report ever reads it.
 */
import { getSetting, setSetting } from '@/lib/control/platform-settings';

export const MAX_DEMO = 10_000_000;
export type DemoKind = 'students' | 'schools';
export const DEMO_KEYS: Record<DemoKind, string> = { students: 'control_demo_students', schools: 'control_demo_schools' };
export const DEMO_BADGE_KEY = 'control_demo_badge';

/** PURE: a whole number from 1 to MAX_DEMO, else null (= off). */
export function parseDemo(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : /^\d{1,8}$/.test(String(raw ?? '')) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_DEMO ? n : null;
}
export const getDemo = async (kind: DemoKind): Promise<number | null> => parseDemo(await getSetting(DEMO_KEYS[kind]));
/** False when it could not be stored: setSetting does not report errors, so the value is read back. */
export async function setDemo(kind: DemoKind, n: number | null): Promise<boolean> {
  await setSetting(DEMO_KEYS[kind], n == null ? null : String(n));
  return (await getDemo(kind)) === n;
}
/** Is the "Demo data" badge shown on the tiles? Hidden until a super admin switches it on. */
export const demoBadgeOn = async (): Promise<boolean> => (await getSetting(DEMO_BADGE_KEY)) === 'on';

/** PURE: what one person is sent for one tile. The real number goes only to a super admin. */
export function demoTile(real: number, demo: number | null, superAdmin: boolean): { value: number; demo: boolean; real?: number } {
  return demo == null ? { value: real, demo: false } : { value: demo, demo: true, ...(superAdmin ? { real } : {}) };
}

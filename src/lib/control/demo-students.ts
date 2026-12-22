/**
 * Demo total: a sample "Active Learners" number a super admin sets for Control Center demonstrations.
 * It changes only that one tile on /control/dashboard, always with a "Demo data" label. The real total is
 * sent to super admins only. Schools never see it, and no record, limit, bill or report ever reads it.
 */
import { getSetting, setSetting } from '@/lib/control/platform-settings';

export const MAX_DEMO = 10_000_000;
const KEY = 'control_demo_students';

/** PURE: a whole number from 1 to MAX_DEMO, else null (= off). */
export function parseDemo(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : /^\d{1,8}$/.test(String(raw ?? '')) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_DEMO ? n : null;
}
export const getDemoStudents = async (): Promise<number | null> => parseDemo(await getSetting(KEY));
/** False when it could not be stored: setSetting does not report errors, so the value is read back. */
export async function setDemoStudents(n: number | null): Promise<boolean> {
  await setSetting(KEY, n == null ? null : String(n));
  return (await getDemoStudents()) === n;
}

/** PURE: what one person is sent. The label always travels with the demo number, the real one only to a super admin. */
export function learnersFor(real: number, demo: number | null, superAdmin: boolean): { learners: number; learners_demo?: true; learners_real?: number } {
  return demo == null ? { learners: real } : { learners: demo, learners_demo: true, ...(superAdmin ? { learners_real: real } : {}) };
}

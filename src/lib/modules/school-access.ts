/** Reads what a school may open (server only). The decision itself is in access.ts. */
import { query } from '@/lib/db';
import { getDbMode } from '@/lib/db/db-mode';
import { MODULE_CODES, isModuleCode } from '@/lib/school-modules-codes';
import { planOff, type SchoolAccess } from './access';

const json = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return null; }
};

export async function getSchoolAccess(schoolId: number): Promise<SchoolAccess> {
  const offSql = `SELECT module_code FROM school_modules WHERE school_id = ? AND is_enabled = 0`;
  // SELECT p.*: the access columns are added by the Control Center, so an older database simply has none of them yet.
  const planSql = `SELECT p.* FROM schools s JOIN subscription_plans p ON p.code = s.subscription_plan WHERE s.id = ? LIMIT 1`;
  let off: any[], plans: any[];
  if (getDbMode() === 'local-sqlite') {
    const { getSqliteDb } = await import('@/lib/repo/sqlite/singleton');
    const db = getSqliteDb();
    off = db.prepare(offSql).all(schoolId) as any[];
    try { plans = db.prepare(planSql).all(schoolId) as any[]; } catch { plans = []; } // plans are not copied to every offline install
  } else {
    [off, plans] = await Promise.all([
      query(offSql, [schoolId]) as Promise<any[]>,
      // Only a missing table means "no plans"; any other failure must surface, never read as "everything allowed".
      (query(planSql, [schoolId]) as Promise<any[]>).catch((e: any) => { if (e?.errno === 1146) return []; throw e; }),
    ]);
  }
  const bySchool = off.map((r) => r.module_code).filter(isModuleCode);
  const plan = plans[0];
  const routes = json(plan?.blocked_routes);
  return {
    off: [
      ...bySchool.map((code) => ({ code, by: 'school' as const })),
      ...planOff(MODULE_CODES, json(plan?.features), plan?.enforce_features).filter((c) => !bySchool.includes(c)).map((code) => ({ code, by: 'plan' as const })),
    ],
    routes: Array.isArray(routes) ? routes.filter((r): r is string => typeof r === 'string') : [],
  };
}

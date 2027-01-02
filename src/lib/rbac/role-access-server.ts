/** Reads and saves what each role may open (server only). The decision itself is in role-access.ts. */
import { query, withTransaction } from '@/lib/db';
import { getDbMode } from '@/lib/db/db-mode';
import { isAlwaysOpen } from '@/lib/modules/access';
import { ROUTE_CATALOG, type CatalogRoute } from '@/lib/modules/catalog';
import { routeMatches } from '@/lib/modules/route-match';
import { roleKey, roleMay, type ActionNeeds, type Effect, type RoleAccess, type RoleFacts, type Rules } from './role-access';
import raw from './role-catalog.json';

const NEEDS = raw as unknown as {
  pages: Record<string, { roles?: string[]; uses?: string[] }>;
  apis: Record<string, string[]>; only: Record<string, string[]>; elsewhere: string[];
};

export interface Action extends ActionNeeds {
  key: string; path: string; method: string; feature: CatalogRoute['feature'];
  /** Any one of these permissions opens it ("@admin" = that role). [] = the handler decides. null = nothing is asked. */
  codes: string[] | null;
  /** Pages that call it; "elsewhere" when shared parts of the app call it too. */
  usedBy: string[]; elsewhere: boolean;
}

const usedBy = new Map<string, string[]>();
for (const [page, p] of Object.entries(NEEDS.pages)) for (const u of p.uses ?? []) usedBy.set(u, [...(usedBy.get(u) ?? []), page]);
const elsewhere = new Set(NEEDS.elsewhere);

/** Finance and administration have always been closed to other roles as a whole; the rest follows the menu. */
function onlyFor(path: string, key: string, codes: string[] | null): ActionNeeds {
  if (routeMatches('/finance', path)) return { only: ['admin', 'bursar'], module: 'finance' };
  if (routeMatches('/api/finance', path) && !codes) return { only: ['admin', 'bursar'], module: 'finance' };
  if (routeMatches('/api/admin', path) && !codes) return { only: ['admin'] };
  const roles = key.startsWith('PAGE ') ? NEEDS.pages[path]?.roles : NEEDS.only[key];
  return { only: roles ? roles.map(roleKey) : null };
}

/** Everything a role can be allowed or refused. Signing in and the app's own plumbing are left out: they never close. */
export const ACTIONS: Action[] = ROUTE_CATALOG.filter((r) => !isAlwaysOpen(r.path)).flatMap((r) =>
  (r.methods ?? ['PAGE']).map((method) => {
    const key = `${method} ${r.path}`, codes = r.methods ? NEEDS.apis[key] ?? null : null;
    return { key, path: r.path, method, feature: r.feature, codes, ...onlyFor(r.path, key, codes), usedBy: usedBy.get(key) ?? [], elsewhere: elsewhere.has(key) };
  }));
export const ACTION_KEYS = new Set(ACTIONS.map((a) => a.key));

/**
 * What a new role starts without: changing money, messages that cost money, marks and reports, the school's calendar,
 * machines, whole groups of learners, and deleting anything. Only where the action has no permission of its own; the
 * others are closed until the permission is given. Just a start: the super admin opens any of it in the role editor.
 */
const CAREFUL = new RegExp('^/api/(finance|students/(fee_items|import|migrate|bulk|bulk-assign|bulk-assign-class|reassign-class|status|status-action|repair-names|admission-numbers|duplicates|restore)'
  + '|enrollments/(bulk|bulk-assign|revert)|sms|reminders|notifications/test|class_results|class-results|results|result_types|marks-migration|promotions|academics/(promotions|offline)'
  + '|snapshots|report-[a-z]+|reports|next-term|drce|dvcf|tahfiz/(results|records)|academic_years|terms|attendance/(devices|dahua|zk|settings|live-settings|reconcile)'
  + '|devices|device-config|device-mappings|device|biometric-devices|sync|backup|system-analysis)(/|$)');
const PERSONAL = /^\/api\/(notifications\/(archive|mark-read)|dashboard)(\/|$)/;
export function startingRules(): Rules {
  return Object.fromEntries(ACTIONS
    .filter((a) => a.method !== 'PAGE' && a.method !== 'GET' && a.codes === null && !a.only && !PERSONAL.test(a.path))
    .filter((a) => a.method === 'DELETE' || /\/(delete|purge|merge|rollback|cancel)[^/]*$/.test(a.path) || CAREFUL.test(a.path))
    .map((a) => [a.key, 'block' as const]));
}

let ensured: Promise<void> | null = null;
export function ensureRoleRules(): Promise<void> {
  // Same statement as database/migrations/tidb/063_role_route_rules.sql
  ensured ??= query(
    `CREATE TABLE IF NOT EXISTS role_route_rules (
       role_id BIGINT NOT NULL, action VARCHAR(255) NOT NULL, effect VARCHAR(5) NOT NULL,
       set_by BIGINT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (role_id, action))`, [],
  ).then(() => undefined).catch((e) => { ensured = null; throw e; });
  return ensured;
}

async function rows(sql: string, params: unknown[]): Promise<any[]> {
  if (getDbMode() !== 'local-sqlite') return (await query(sql, params as any[])) as any[];
  const { getSqliteDb } = await import('@/lib/repo/sqlite/singleton');
  return getSqliteDb().prepare(sql).all(...params) as any[];
}

export async function loadRoleFacts(roles: Array<{ id: number; name: string; slug: string | null }>): Promise<Map<number, RoleFacts>> {
  const out = new Map(roles.map((r) => [Number(r.id), { keys: [roleKey(r.name), roleKey(r.slug)].filter(Boolean), codes: new Set<string>(), rules: {} as Rules }]));
  if (!roles.length) return out;
  const ids = roles.map((r) => Number(r.id)), marks = ids.map(() => '?').join(',');
  const offline = getDbMode() === 'local-sqlite';
  if (!offline) await ensureRoleRules();
  const [codes, rules] = await Promise.all([
    rows(`SELECT rp.role_id, p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.is_active = 1 AND rp.role_id IN (${marks})`, ids),
    // An offline copy may predate the table; it is only ever written online.
    rows(`SELECT role_id, action, effect FROM role_route_rules WHERE role_id IN (${marks})`, ids).catch((e) => { if (offline) return []; throw e; }),
  ]);
  for (const c of codes) out.get(Number(c.role_id))?.codes.add(c.code);
  for (const r of rules) { const f = out.get(Number(r.role_id)); if (f && ACTION_KEYS.has(r.action)) f.rules[r.action] = r.effect as Effect; }
  return out;
}

/** Several roles add up: a person is refused only what every one of their roles refuses. */
export function accessOf(facts: RoleFacts[]): RoleAccess {
  const held = facts.length ? facts : [{ keys: [], codes: new Set<string>(), rules: {} }];
  const refused: string[] = [], shown: string[] = [];
  for (const a of ACTIONS) {
    if (!held.some((r) => roleMay(a.key, a, r))) refused.push(a.key);
    else if (a.method === 'PAGE' && a.only) shown.push(a.key);
  }
  return { refused, shown };
}

export async function getRoleAccess(s: { userId: number; schoolId: number; isSuperAdmin: boolean }): Promise<RoleAccess> {
  if (s.isSuperAdmin) return { refused: [], shown: [] };
  const roles = await rows(
    `SELECT DISTINCT r.id, r.name, r.slug FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = ? AND (ur.school_id = ? OR ur.school_id IS NULL) AND ur.is_active = 1 AND COALESCE(r.is_active, 1) = 1`,
    [s.userId, s.schoolId]);
  return accessOf([...(await loadRoleFacts(roles as any)).values()]);
}

/** Gives a role that was just made its careful start. If that fails the role goes again, so none is left open by accident. */
export async function startRoleCarefully(roleId: number, by: number): Promise<number> {
  const rules = startingRules();
  try { await saveRoleAccess(roleId, rules, [], by); }
  catch (e) { await query('DELETE FROM roles WHERE id = ?', [roleId]).catch(() => {}); throw e; }
  return Object.keys(rules).length;
}

/** Replaces the role's rules and adds the permissions in `grant`. */
export async function saveRoleAccess(roleId: number, rules: Rules, grant: string[], by: number): Promise<void> {
  await ensureRoleRules();
  await withTransaction(async (conn) => {
    await conn.execute('DELETE FROM role_route_rules WHERE role_id = ?', [roleId]);
    const list = Object.entries(rules);
    for (let i = 0; i < list.length; i += 200) {
      const part = list.slice(i, i + 200);
      await conn.query(`INSERT INTO role_route_rules (role_id, action, effect, set_by) VALUES ${part.map(() => '(?, ?, ?, ?)').join(', ')}`,
        part.flatMap(([action, effect]) => [roleId, action, effect, by]));
    }
    for (const code of grant) {
      const [found] = (await conn.execute('SELECT id, is_active FROM permissions WHERE code = ? LIMIT 1', [code])) as any;
      let id = found[0]?.id;
      if (!id) {
        const [m, r, ...a] = code.split('.');
        const [res] = (await conn.execute('INSERT INTO permissions (code, name, module, resource, action, is_active) VALUES (?, ?, ?, ?, ?, 1)',
          [code, code, m, a.length ? r : '_legacy', a.length ? a.join('.') : r])) as any;
        id = res.insertId;
      } else if (Number(found[0].is_active) !== 1) await conn.execute('UPDATE permissions SET is_active = 1 WHERE id = ?', [id]);
      const [has] = (await conn.execute('SELECT 1 FROM role_permissions WHERE role_id = ? AND permission_id = ? LIMIT 1', [roleId, id])) as any;
      if (!has.length) await conn.execute('INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)', [roleId, id]);
    }
  });
}

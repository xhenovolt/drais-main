/**
 * GET /api/admin/roles/[id]/access — every page and action, and whether this role may use it.
 * PUT /api/admin/roles/[id]/access — { rules: { "DELETE /api/x": "block" | "allow" }, grant: ["permission.code"] } replaces the role's rules.
 * Changing it is for the school's super admin only: it decides what everyone else may do.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getDbMode } from '@/lib/db/db-mode';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission, withErrorHandling } from '@/lib/rbac';
import { logAudit, AuditAction } from '@/lib/audit';
import { getSchoolAccess } from '@/lib/modules/school-access';
import { PERMISSIONS } from '@/lib/rbac/catalog';
import { roleKey, type Rules } from '@/lib/rbac/role-access';
import { ACTIONS, ACTION_KEYS, loadRoleFacts, saveRoleAccess } from '@/lib/rbac/role-access-server';

type Ctx = { params: Promise<{ id: string }> };
const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

async function loadRole(id: string, schoolId: number) {
  const [role] = (await query('SELECT id, name, slug, is_super_admin FROM roles WHERE id = ? AND school_id = ? LIMIT 1', [Number(id) || 0, schoolId])) as any[];
  return role ? { ...role, isSuper: Number(role.is_super_admin) === 1 || [roleKey(role.name), roleKey(role.slug)].includes('superadmin') } : null;
}

export const GET = withErrorHandling(async function GET(req: NextRequest, { params }: Ctx) {
  const session = await getSessionSchoolId(req);
  if (!session) return refuse('Not authenticated', 401);
  await requirePermission(session.userId, session.schoolId, 'roles.read', session.isSuperAdmin);
  if (getDbMode() === 'local-sqlite') return refuse('Roles are changed online. This computer is using its offline copy.', 409);
  const role = await loadRole((await params).id, session.schoolId);
  if (!role) return refuse('Role not found', 404);

  const [facts, school, others] = await Promise.all([
    loadRoleFacts([role]), getSchoolAccess(session.schoolId),
    // Roles add up, so a block here does nothing for someone whose other role still allows it. The editor says who.
    query(
      `SELECT TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS name, GROUP_CONCAT(DISTINCT r2.name) AS roles
         FROM user_roles ur JOIN users u ON u.id = ur.user_id AND u.deleted_at IS NULL
         JOIN user_roles ur2 ON ur2.user_id = ur.user_id AND ur2.role_id <> ur.role_id AND ur2.is_active = 1 AND (ur2.school_id = ur.school_id OR ur2.school_id IS NULL)
         JOIN roles r2 ON r2.id = ur2.role_id AND COALESCE(r2.is_active, 1) = 1
        WHERE ur.role_id = ? AND ur.school_id = ? AND ur.is_active = 1
        GROUP BY u.id, u.first_name, u.last_name ORDER BY name`, [role.id, session.schoolId]) as Promise<any[]>,
  ]);
  const { codes, keys, rules } = facts.get(Number(role.id))!;
  const about: Record<string, string> = {};
  for (const a of ACTIONS) for (const c of a.codes ?? []) if (PERMISSIONS[c]) about[c] = PERMISSIONS[c].description.replace(/^Legacy: /, '');
  return NextResponse.json({
    success: true,
    role: { id: Number(role.id), name: role.name, isSuper: role.isSuper, keys, codes: [...codes] },
    canEdit: session.isSuperAdmin && !role.isSuper,
    actions: ACTIONS, rules, about, off: school.off.map((o) => o.code), others,
  });
});

export const PUT = withErrorHandling(async function PUT(req: NextRequest, { params }: Ctx) {
  const session = await getSessionSchoolId(req);
  if (!session) return refuse('Not authenticated', 401);
  if (!session.isSuperAdmin) return refuse("Only the school's super admin can change what a role may do.", 403);
  if (getDbMode() === 'local-sqlite') return refuse('Roles are changed online. This computer is using its offline copy.', 409);
  const role = await loadRole((await params).id, session.schoolId);
  if (!role) return refuse('Role not found', 404);
  if (role.isSuper) return refuse('The super admin role can always do everything.', 400);

  const body = await req.json().catch(() => null);
  const rules: Rules = {};
  if (!body?.rules || typeof body.rules !== 'object' || Array.isArray(body.rules)) return refuse('rules is required', 400);
  for (const [key, effect] of Object.entries(body.rules)) {
    if (!ACTION_KEYS.has(key)) return refuse(`Unknown page or action: ${key}`, 400);
    if (effect !== 'allow' && effect !== 'block') return refuse(`Choose allow or block for ${key}`, 400);
    rules[key] = effect;
  }
  const known = new Set(ACTIONS.flatMap((a) => a.codes ?? []));
  const grant = [...new Set<string>(Array.isArray(body.grant) ? body.grant.map(String) : [])];
  const bad = grant.find((c) => !known.has(c) || c.startsWith('@'));
  if (bad) return refuse(`Unknown permission: ${bad}`, 400);

  const before = (await loadRoleFacts([role])).get(Number(role.id))!.rules;
  await saveRoleAccess(Number(role.id), rules, grant, session.userId);
  const changed = [...new Set([...Object.keys(before), ...Object.keys(rules)])].filter((k) => before[k] !== rules[k]);
  await logAudit({
    schoolId: session.schoolId, userId: session.userId, action: AuditAction.UPDATED_ROLE_PERMISSIONS, entityType: 'role', entityId: Number(role.id),
    details: { granted: grant, changed: changed.slice(0, 200).map((k) => `${k}: ${before[k] ?? 'default'} -> ${rules[k] ?? 'default'}`), changed_count: changed.length },
    ip: req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? null,
  });
  return NextResponse.json({ success: true, changed: changed.length, granted: grant.length });
});

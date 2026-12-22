/**
 * GET    /api/admin/roles/[id]  — role detail + permissions + assigned staff
 * PATCH  /api/admin/roles/[id]  — update role metadata
 * DELETE /api/admin/roles/[id]  — delete role (blocks if system role)
 *
 * POST   /api/admin/roles/[id]?action=set_permissions   — replace permission set
 * POST   /api/admin/roles/[id]?action=assign_staff      — assign role to staff
 * POST   /api/admin/roles/[id]?action=remove_staff      — remove role from staff
 */
import { NextRequest, NextResponse } from 'next/server';
import { query, withTransaction } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission, withErrorHandling } from '@/lib/rbac';
import { refuseRoleAssignment, requireSuperAdmin } from '@/lib/rbac/role-guard';
import { roleKey } from '@/lib/rbac/role-access';
import { logAudit, AuditAction } from '@/lib/audit';
import { archiveEntity, TrashError } from '@/lib/trash/service';

function getIp(r: NextRequest) {
  return r.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? null;
}

const isSuperRole = (r: any) => Number(r.is_super_admin) === 1 || [roleKey(r.name), roleKey(r.slug)].includes('superadmin');

async function fetchRole(roleId: number, schoolId: number) {
  const rows = await query(
    `SELECT id, name, slug, description, hierarchy_level, is_system_role, is_super_admin, is_active, created_at
     FROM roles WHERE id = ? AND school_id = ? LIMIT 1`,
    [roleId, schoolId],
  );
  return rows.length ? (rows as any[])[0] : null;
}

export const GET = withErrorHandling(async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  await requirePermission(session.userId, session.schoolId, 'roles.read', session.isSuperAdmin);

  const { id } = await params;
  const roleId = Number(id);
  const role   = await fetchRole(roleId, session.schoolId);
  if (!role) return NextResponse.json({ error: 'Role not found' }, { status: 404 });

  const [permissions, staff] = await Promise.all([
    query(
      `SELECT p.id, p.code, p.name, p.category,
              p.category AS module,
              SUBSTRING_INDEX(p.code, '.', -1) AS action
       FROM role_permissions rp
       JOIN permissions p ON rp.permission_id = p.id
       WHERE rp.role_id = ? AND p.is_active = TRUE
       ORDER BY p.category, p.code`,
      [roleId],
    ),
    query(
      `SELECT
         u.id AS user_id,
         TRIM(CONCAT(COALESCE(p.first_name,''), ' ', COALESCE(p.last_name,''))) AS staff_name,
         u.email,
         s.position
       FROM user_roles ur
       JOIN users u  ON ur.user_id = u.id AND u.school_id = ?
       LEFT JOIN people p ON u.person_id = p.id
       LEFT JOIN staff s ON s.person_id = u.person_id AND s.school_id = u.school_id AND s.deleted_at IS NULL
       WHERE ur.role_id = ? AND ur.school_id = ? AND ur.is_active = TRUE AND u.deleted_at IS NULL`,
      [session.schoolId, roleId, session.schoolId],
    ),
  ]);

  // Whom the super admin can still give it to.
  const users = !session.isSuperAdmin ? [] : ((await query(
    `SELECT u.id, TRIM(CONCAT(COALESCE(u.first_name,''), ' ', COALESCE(u.last_name,''))) AS name, u.email
       FROM users u WHERE u.school_id = ? AND u.deleted_at IS NULL ORDER BY name`, [session.schoolId])) as any[]);

  return NextResponse.json({ success: true, data: { ...role, permissions, staff, users } });
});

export const PATCH = withErrorHandling(async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const denied = requireSuperAdmin(session);
  if (denied) return denied;

  const { id } = await params;
  const roleId = Number(id);
  const role   = await fetchRole(roleId, session.schoolId);
  if (!role) return NextResponse.json({ error: 'Role not found' }, { status: 404 });

  const { name, description, hierarchy_level, is_active } = await req.json();
  if (isSuperRole(role) && (is_active === false || is_active === 0 || (name && roleKey(name) !== 'superadmin'))) {
    return NextResponse.json({ error: 'The super admin role cannot be renamed or switched off.' }, { status: 400 });
  }

  await query(
    `UPDATE roles
     SET name            = COALESCE(?, name),
         description     = COALESCE(?, description),
         hierarchy_level = COALESCE(?, hierarchy_level),
         is_active       = COALESCE(?, is_active),
         updated_at      = NOW()
     WHERE id = ? AND school_id = ?`,
    [name ?? null, description ?? null, hierarchy_level ?? null, is_active ?? null, roleId, session.schoolId],
  );

  await logAudit({
    schoolId: session.schoolId, userId: session.userId,
    action: AuditAction.UPDATED_ROLE, entityType: 'role', entityId: roleId,
    details: { name, description, hierarchy_level, is_active }, ip: getIp(req),
  });

  return NextResponse.json({ success: true });
});

export const DELETE = withErrorHandling(async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const denied = requireSuperAdmin(session);
  if (denied) return denied;

  const { id } = await params;
  const roleId = Number(id);
  const role   = await fetchRole(roleId, session.schoolId);
  if (!role) return NextResponse.json({ error: 'Role not found' }, { status: 404 });
  if (role.is_system_role) return NextResponse.json({ error: 'System roles cannot be archived' }, { status: 403 });
  if (isSuperRole(role)) return NextResponse.json({ error: 'The super admin role cannot be deleted.' }, { status: 400 });

  try {
    // Deactivate all user_role assignments first so active sessions lose
    // this role immediately; archiveEntity then soft-deletes the role row.
    await withTransaction(async (conn) => {
      await conn.execute(`UPDATE user_roles SET is_active = FALSE WHERE role_id = ?`, [roleId]);
    });

    await archiveEntity({
      entity:   'role',
      id:       roleId,
      schoolId: session.schoolId,
      userId:   session.userId,
      reason:   null,
      ip:       getIp(req),
    });
  } catch (e: unknown) {
    if (e instanceof TrashError) {
      return NextResponse.json({ error: e.message, code: e.code }, { status: e.statusCode });
    }
    throw e;
  }

  return NextResponse.json({ success: true });
});

export const POST = withErrorHandling(async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const denied = requireSuperAdmin(session);
  if (denied) return denied;

  const { id } = await params;
  const roleId = Number(id);
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action');
  const ip = getIp(req);

  const role = await fetchRole(roleId, session.schoolId);
  if (!role) return NextResponse.json({ error: 'Role not found' }, { status: 404 });

  // ── set_permissions ──────────────────────────────────────────────────────
  if (action === 'set_permissions') {
    const { permission_ids }: { permission_ids: number[] } = await req.json();
    if (!Array.isArray(permission_ids)) {
      return NextResponse.json({ error: 'permission_ids must be an array' }, { status: 400 });
    }

    await withTransaction(async (conn) => {
      // Remove all existing
      await conn.execute(`DELETE FROM role_permissions WHERE role_id = ?`, [roleId]);
      // Re-insert
      for (const pid of permission_ids) {
        await conn.execute(
          `INSERT IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`,
          [roleId, pid],
        );
      }
    });

    await logAudit({
      schoolId: session.schoolId, userId: session.userId,
      action: AuditAction.UPDATED_ROLE_PERMISSIONS, entityType: 'role', entityId: roleId,
      details: { permission_ids }, ip,
    });

    return NextResponse.json({ success: true, assigned_count: permission_ids.length });
  }

  // ── assign_staff ──────────────────────────────────────────────────────────
  if (action === 'assign_staff') {
    const { user_id }: { user_id: number } = await req.json();
    if (!user_id) return NextResponse.json({ error: 'user_id is required' }, { status: 400 });

    const refused = await refuseRoleAssignment(session, [roleId]);
    if (refused) return refused;
    const target = await query('SELECT id FROM users WHERE id = ? AND school_id = ? AND deleted_at IS NULL LIMIT 1', [user_id, session.schoolId]);
    if (!target.length) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    // Someone who had this role before still has the row, switched off: switch it on, or INSERT IGNORE would do nothing.
    await query('UPDATE user_roles SET is_active = TRUE WHERE user_id = ? AND role_id = ? AND school_id = ?', [user_id, roleId, session.schoolId]);
    await query(
      `INSERT IGNORE INTO user_roles (user_id, role_id, school_id, assigned_by, is_active)
       SELECT ?, ?, ?, ?, TRUE FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = ? AND role_id = ? AND school_id = ?)`,
      [user_id, roleId, session.schoolId, session.userId, user_id, roleId, session.schoolId],
    );

    await logAudit({
      schoolId: session.schoolId, userId: session.userId,
      action: AuditAction.ASSIGNED_ROLE, entityType: 'role', entityId: roleId,
      details: { target_user_id: user_id }, ip,
    });

    return NextResponse.json({ success: true });
  }

  // ── remove_staff ──────────────────────────────────────────────────────────
  if (action === 'remove_staff') {
    const { user_id }: { user_id: number } = await req.json();
    if (!user_id) return NextResponse.json({ error: 'user_id is required' }, { status: 400 });
    if (isSuperRole(role) && Number(user_id) === session.userId) {
      return NextResponse.json({ error: 'You cannot take the super admin role from yourself.' }, { status: 400 });
    }

    await query(
      `UPDATE user_roles SET is_active = FALSE WHERE user_id = ? AND role_id = ? AND school_id = ?`,
      [user_id, roleId, session.schoolId],
    );

    await logAudit({
      schoolId: session.schoolId, userId: session.userId,
      action: AuditAction.REMOVED_ROLE, entityType: 'role', entityId: roleId,
      details: { target_user_id: user_id }, ip,
    });

    return NextResponse.json({ success: true });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
});

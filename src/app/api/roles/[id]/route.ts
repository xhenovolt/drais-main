import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';
import { checkAnyPermission } from '@/lib/rbac';
import { refuseRoleChange, refuseRoleName } from '@/lib/rbac/role-guard';
import { logAudit, AuditAction } from '@/lib/audit';

/**
 * PUT /api/roles/[id]
 * Update a role
 */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let connection;
  try {
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
    }
    const denied = await checkAnyPermission(session.userId, session.schoolId, ['roles.role.update', 'roles.manage'], session.isSuperAdmin);
    if (denied) return denied;
    const schoolId = session.schoolId;

    const body = await req.json();
    const { name, description } = body;
    const { id: roleId } = await params;

    if (!name) {
      return NextResponse.json({
        success: false,
        error: 'Role name is required'
      }, { status: 400 });
    }

    const refused = refuseRoleName(session, name) ?? (await refuseRoleChange(session, Number(roleId)));
    if (refused) return refused;

    connection = await getConnection();

    await connection.execute(
      'UPDATE roles SET name = ?, description = ? WHERE id = ? AND school_id = ?',
      [name, description || null, roleId, schoolId]
    );

    await logAudit({
      schoolId, userId: session.userId,
      action: AuditAction.UPDATED_ROLE, entityType: 'role', entityId: roleId,
      details: { name, description },
      ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    });

    return NextResponse.json({
      success: true,
      message: 'Role updated successfully'
    });

  } catch (error: any) {
    console.error('Role update error:', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'Failed to update role'
    }, { status: 500 });
  } finally {
    if (connection) await connection.end();
  }
}

/**
 * DELETE /api/roles/[id]
 * Delete a role
 */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  let connection;
  try {
    const session = await getSessionSchoolId(req);
    if (!session) {
      return NextResponse.json({ success: false, error: 'Not authenticated' }, { status: 401 });
    }
    const denied = await checkAnyPermission(session.userId, session.schoolId, ['roles.role.archive', 'roles.manage'], session.isSuperAdmin);
    if (denied) return denied;
    const schoolId = session.schoolId;

    const { id: roleId } = await params;
    const refused = await refuseRoleChange(session, Number(roleId));
    if (refused) return refused;
    connection = await getConnection();

    // Check if role is in use by any staff
    const [staff] = await connection.execute(
      'SELECT COUNT(*) as count FROM staff WHERE role_id = ? AND school_id = ?',
      [roleId, schoolId]
    );

    if ((staff as any)[0].count > 0) {
      return NextResponse.json({
        success: false,
        error: 'Cannot delete role that is assigned to staff'
      }, { status: 400 });
    }

    const [roleRows] = await connection.execute(
      'SELECT name FROM roles WHERE id = ? AND school_id = ?', [roleId, schoolId]
    );
    const roleName = (roleRows as any[])[0]?.name ?? null;

    await connection.execute('DELETE FROM roles WHERE id = ? AND school_id = ?', [roleId, schoolId]);

    await logAudit({
      schoolId, userId: session.userId,
      action: AuditAction.DELETED_ROLE, entityType: 'role', entityId: roleId,
      details: { name: roleName },
      ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    });

    return NextResponse.json({
      success: true,
      message: 'Role deleted successfully'
    });

  } catch (error: any) {
    console.error('Role delete error:', error);
    return NextResponse.json({
      success: false,
      error: error.message || 'Failed to delete role'
    }, { status: 500 });
  } finally {
    if (connection) await connection.end();
  }
}

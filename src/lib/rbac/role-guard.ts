/** Stops anyone but a super admin from making a super admin, directly or by handing out more than they hold. */
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { userCan } from '@/lib/rbac';
import { roleKey } from './role-access';

interface Who { userId: number; schoolId: number; isSuperAdmin: boolean }
const no = (error: string, status = 403) => NextResponse.json({ error, message: error, code: 'FORBIDDEN' }, { status });
const isSuper = (r: { name?: unknown; slug?: unknown; is_super_admin?: unknown }) =>
  Number(r.is_super_admin) === 1 || [roleKey(r.name), roleKey(r.slug)].includes('superadmin');

/** A refusal unless every role belongs to the caller's school and may be given by them. */
export async function refuseRoleAssignment(who: Who, roleIds: unknown[]): Promise<NextResponse | null> {
  for (const id of roleIds) {
    const [role] = (await query('SELECT name, slug, is_super_admin FROM roles WHERE id = ? AND school_id = ? LIMIT 1', [Number(id) || 0, who.schoolId])) as any[];
    if (!role) return no('That role does not belong to this school.', 400);
    if (isSuper(role) && !who.isSuperAdmin) return no('Only a super admin can give the super admin role.');
  }
  return null;
}

/** The name alone makes a role a super admin (see userCan), so naming one is reserved too. */
export function refuseRoleName(who: Who, name: unknown): NextResponse | null {
  return !who.isSuperAdmin && roleKey(name) === 'superadmin' ? no('Only a super admin can use this role name.') : null;
}

/** A super admin role is changed by super admins only. */
export async function refuseRoleChange(who: Who, roleId: number): Promise<NextResponse | null> {
  if (who.isSuperAdmin) return null;
  const [role] = (await query('SELECT name, slug, is_super_admin FROM roles WHERE id = ? AND school_id = ? LIMIT 1', [roleId, who.schoolId])) as any[];
  return role && isSuper(role) ? no('Only a super admin can change the super admin role.') : null;
}

/** Nobody hands out a permission they do not hold. Permissions the role already has are left alone. */
export async function refuseGrant(who: Who, roleId: number, permissionIds: number[]): Promise<NextResponse | null> {
  if (who.isSuperAdmin) return null;
  const had = new Set(((await query('SELECT permission_id FROM role_permissions WHERE role_id = ?', [roleId])) as any[]).map((r) => Number(r.permission_id)));
  const added = permissionIds.map(Number).filter((id) => !had.has(id));
  if (!added.length) return null;
  const codes = (await query(`SELECT code FROM permissions WHERE id IN (${added.map(() => '?').join(',')})`, added)) as any[];
  for (const { code } of codes) if (!(await userCan(who.userId, who.schoolId, code))) return no(`You cannot give a permission you do not have: ${code}`);
  return null;
}

/** A super admin's account (password, status, sessions) is touched by super admins only, or taking it over would be one call away. */
export async function refuseUserChange(who: Who, userId: number): Promise<NextResponse | null> {
  if (who.isSuperAdmin || userId === who.userId) return null;
  const roles = (await query(
    'SELECT r.name, r.slug, r.is_super_admin FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND ur.is_active = 1', [userId])) as any[];
  return roles.some(isSuper) ? no("Only a super admin can change a super admin's account.") : null;
}

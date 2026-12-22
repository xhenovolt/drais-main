/** Who may change roles, and who may not make or take over a super admin. */
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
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

/** Roles, what they may do and who holds them are set by the school's super admin alone. */
export function requireSuperAdmin(who: Who): NextResponse | null {
  if (!who.isSuperAdmin) return no("Only the school's super admin can change roles.");
  return null;
}

/** A super admin's account (password, status, sessions) is touched by super admins only, or taking it over would be one call away. */
export async function refuseUserChange(who: Who, userId: number): Promise<NextResponse | null> {
  if (who.isSuperAdmin || userId === who.userId) return null;
  const roles = (await query(
    'SELECT r.name, r.slug, r.is_super_admin FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND ur.is_active = 1', [userId])) as any[];
  return roles.some(isSuper) ? no("Only a super admin can change a super admin's account.") : null;
}

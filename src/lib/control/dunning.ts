/**
 * Control Center - in-app messages to a school's administrators about their subscription.
 * Which reminder is due, and when, is decided in src/lib/subscriptions.
 */
import { query } from '@/lib/control/db';

async function schoolAdmins(schoolId: number): Promise<number[]> {
  const rows = (await query(
    `SELECT DISTINCT u.id FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id
      WHERE u.school_id = ? AND (u.status IS NULL OR u.status = 'active')
        AND (r.name LIKE '%dmin%' OR r.name LIKE '%eadteacher%' OR r.name LIKE '%irector%')`,
    [schoolId],
  ).catch(() => [])) as Array<{ id: number }>;
  return rows.map((r) => Number(r.id));
}

/** Notify a school's admins about a billing event (in-app; best-effort). */
export async function notifyTenantBilling(schoolId: number, action: string, title: string, message: string, priority: 'low' | 'medium' | 'high' = 'medium'): Promise<boolean> {
  const admins = await schoolAdmins(schoolId);
  if (!admins.length) return false;
  try {
    const { NotificationService } = await import('@/lib/NotificationService');
    await NotificationService.getInstance().create({
      school_id: schoolId, action, entity_type: 'billing', entity_id: null,
      title, message, priority, channel: 'in_app', recipients: admins, metadata: {},
    } as any);
    return true;
  } catch { return false; }
}

/**
 * Settings → School Theme: how DRAIS looks for this school, and only this school.
 *   GET → what the school uses now and which colour sets its plan includes
 *   PUT { code, look, personal_mode, tab_icon } → use this look for everyone in the school
 *   PUT { reset: true } → back to the plain DRAIS look
 * Editing needs school.update. The school always comes from the session, never from the request.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { logAudit, AuditAction } from '@/lib/audit';
import { lookEntry, mergeLook } from '@/lib/theme/look';
import { getSchoolLook, saveSchoolLook } from '@/lib/theme/look-store';
import { mayUseTheme } from '@/lib/theme/school-themes';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const [canEdit, m] = await Promise.all([
    requirePermission(session.userId, session.schoolId, 'school.update', session.isSuperAdmin).then(() => true, () => false),
    getSchoolLook(session.schoolId),
  ]);
  return NextResponse.json({ success: true, can_edit: canEdit, colours: m.colours, logo: m.logo, current: { code: m.code, look: m.look, personal_mode: m.personalMode, tab_icon: m.tabIcon } });
}

export async function PUT(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  try { await requirePermission(session.userId, session.schoolId, 'school.update', session.isSuperAdmin); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 403 }); }

  const b = await req.json().catch(() => ({}));
  const now = await getSchoolLook(session.schoolId);
  let next: Parameters<typeof saveSchoolLook>[1] = null;
  if (b.reset !== true) {
    const entry = lookEntry(b.code);
    if (!entry) return NextResponse.json({ error: 'That theme does not exist. Choose another one.' }, { status: 400 });
    const look = mergeLook(entry.look, b.look);
    // A theme's own colours are always fine. Any others must be a set the plan includes.
    const recoloured = (['primary', 'secondary', 'accent'] as const).some((k) => look[k] !== entry.look[k]);
    if (recoloured && !mayUseTheme(now.colours, look, now.look ?? {})) return NextResponse.json({ error: 'These colours are not included in your plan. Choose a colour set without a lock.' }, { status: 403 });
    next = { code: entry.code, look, personalMode: b.personal_mode !== false, tabIcon: b.tab_icon === true };
  }
  await saveSchoolLook(session.schoolId, next, session.userId ?? null);
  await logAudit({
    schoolId: session.schoolId, userId: session.userId, action: AuditAction.SETTINGS_CHANGED, entityType: 'school_looks', entityId: session.schoolId,
    details: { before: { code: now.code, look: now.look }, after: next }, ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
  });
  return NextResponse.json({ success: true });
}

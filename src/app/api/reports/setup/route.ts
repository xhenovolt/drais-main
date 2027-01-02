/**
 * GET /api/reports/setup — the school's report setup, and the lists its page offers.   (cafe.view)
 * PUT /api/reports/setup — save it. Reports already made are not touched.              (cafe.manage)
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { query } from '@/lib/db';
import { logAudit, AuditAction } from '@/lib/audit';
import { readReportSetup, readScales, writeReportSetup } from '@/lib/reports/report-setup.server';
import { REPORT_PRESETS } from '@/lib/reports/report-presets';

export async function GET(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  try { await requirePermission(s.userId, s.schoolId, 'cafe.view', s.isSuperAdmin); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 403 }); }
  try {
    const own = [s.schoolId], either = '(school_id = ? OR school_id IS NULL)';
    const list = (sql: string) => query(sql, own) as Promise<Record<string, unknown>[]>;
    const [setup, classes, streams, programs, exams, subjects, scales, designs] = await Promise.all([
      readReportSetup(s.schoolId),
      list('SELECT id, name, program_id AS programId, curriculum_id AS curriculumId FROM classes WHERE school_id = ? AND deleted_at IS NULL ORDER BY class_level, name'),
      list('SELECT id, name, class_id AS classId FROM streams WHERE school_id = ? AND deleted_at IS NULL ORDER BY name'),
      list(`SELECT id, name FROM programs WHERE ${either} ORDER BY name`),
      list(`SELECT id, name FROM result_types WHERE ${either} AND deleted_at IS NULL ORDER BY id`),
      list('SELECT id, name, code, subject_type AS type FROM subjects WHERE school_id = ? AND deleted_at IS NULL ORDER BY name'),
      list(`SELECT id, name, code FROM scoring_models WHERE ${either} AND is_active = 1 ORDER BY name`),
      list(`SELECT id, name FROM dvcf_documents WHERE ${either} AND document_type = 'report_card' ORDER BY name`),
    ]);
    const bands = await readScales(s.schoolId, scales.map(x => Number(x.id)));
    let canEdit = true;
    try { await requirePermission(s.userId, s.schoolId, 'cafe.manage', s.isSuperAdmin); } catch { canEdit = false; }
    return NextResponse.json({
      success: true, setup, canEdit,
      lists: { classes, streams, programs, exams, subjects, designs, scales: scales.filter(x => bands[Number(x.id)]?.length).map(x => ({ ...x, bands: bands[Number(x.id)] })) },
      presets: REPORT_PRESETS.map(({ profile: _p, ...p }) => p),
    });
  } catch (e) {
    console.error('[reports/setup GET]', e);
    return NextResponse.json({ error: 'The report setup could not be read.' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  try { await requirePermission(s.userId, s.schoolId, 'cafe.manage', s.isSuperAdmin); }
  catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 403 }); }
  const body = await req.json().catch(() => null);
  if (!body?.setup || !Array.isArray(body.setup.profiles)) return NextResponse.json({ error: 'Nothing to save was sent.' }, { status: 400 });
  try {
    const was = await readReportSetup(s.schoolId);
    const setup = await writeReportSetup(s.schoolId, body.setup);
    await logAudit({
      schoolId: s.schoolId, userId: s.userId, action: AuditAction.SETTINGS_CHANGED, entityType: 'report_setup', entityId: s.schoolId,
      details: { before: was.profiles.map(p => p.name), after: setup.profiles.map(p => `${p.name}${p.active ? '' : ' (off)'}`), extras: setup.extras },
      ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null,
    });
    return NextResponse.json({ success: true, setup });
  } catch (e) {
    console.error('[reports/setup PUT]', e);
    return NextResponse.json({ error: (e as Error).message?.startsWith('This setup') ? (e as Error).message : 'The report setup could not be saved.' }, { status: 400 });
  }
}

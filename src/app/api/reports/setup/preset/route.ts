/**
 * POST /api/reports/setup/preset { key, exams?: [{ resultTypeId, weight? }], design?: boolean }
 *
 * Adds a ready set of rules to the school's own: a grading scale the school can
 * change, a report design it can change, and a profile that uses both. The
 * profile starts switched off, so no report changes before the school has
 * looked at it. (cafe.manage; the design also needs drce.templates.create)
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { query } from '@/lib/db';
import { logAudit, AuditAction } from '@/lib/audit';
import { createGradeMapping, createScoringModel, listGradeMappings } from '@/lib/cafe/scoring';
import { REPORT_PRESETS } from '@/lib/reports/report-presets';
import { readReportSetup, writeReportSetup } from '@/lib/reports/report-setup.server';
import { newProfile } from '@/lib/reports/report-setup';
import { curriculumTemplate } from '@/lib/drce/curriculum-templates';
import { examKey } from '@/lib/snapshots/apply-setup';

export async function POST(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (!s) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const preset = REPORT_PRESETS.find(p => p.key === body?.key);
  if (!preset) return NextResponse.json({ error: 'That ready setup does not exist.' }, { status: 400 });
  const wantsDesign = body.design !== false;
  try {
    await requirePermission(s.userId, s.schoolId, 'cafe.manage', s.isSuperAdmin);
    if (wantsDesign) await requirePermission(s.userId, s.schoolId, 'drce.templates.create', s.isSuperAdmin);
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 403 }); }

  try {
    const setup = await readReportSetup(s.schoolId);
    if (setup.profiles.length >= 60) return NextResponse.json({ error: 'There are already 60 profiles. Remove one first.' }, { status: 400 });

    // The grading scale: the one made earlier from this same ready setup is used again, with the school's changes.
    let scaleId: number | null = null;
    if (preset.scale) {
      const code = preset.scale.code.toLowerCase();
      const found = (await query('SELECT id FROM scoring_models WHERE school_id = ? AND code = ? LIMIT 1', [s.schoolId, code])) as { id: number }[];
      scaleId = found[0]?.id ?? await createScoringModel({ schoolId: s.schoolId, createdBy: s.userId ?? null, input: { code, name: preset.scale.name, description: preset.summary, kind: 'letter', config: { letters: preset.scale.bands.map(b => b.code) } } as never });
      if (!scaleId) throw new Error('scale was not created');
      // Empty when it was just made, or when an earlier try stopped half way.
      if (!(await listGradeMappings(scaleId)).length) {
        for (const [i, b] of preset.scale.bands.entries()) {
          await createGradeMapping({ scoringModelId: scaleId, schoolId: s.schoolId, input: { code: b.code, label: b.label, descriptor: b.descriptor || null, lowerBound: b.min, upperBound: b.max, points: b.points, promotes: b.passes, sortOrder: (i + 1) * 10 } as never });
        }
      }
    }

    const wanted = (Array.isArray(body.exams) ? body.exams : []).slice(0, 6).map((e: Record<string, unknown>) => ({ id: Number(e?.resultTypeId), weight: Number(e?.weight) || 0 })).filter((e: { id: number }) => Number.isInteger(e.id) && e.id > 0) as { id: number; weight: number }[];
    const names = wanted.length ? (await query(`SELECT * FROM result_types WHERE id IN (${wanted.map(() => '?').join(',')}) AND (school_id = ? OR school_id IS NULL) AND deleted_at IS NULL`, [...wanted.map(e => e.id), s.schoolId])) as { id: number; name: string; name_ar: string | null }[] : [];
    const exams = wanted.flatMap(e => { const n = names.find(x => Number(x.id) === e.id); return n ? [{ ...e, name: n.name, ar: n.name_ar ?? '' }] : []; });
    const joined = exams.filter(e => e.weight > 0);

    let templateId: string | null = null;
    const look = wantsDesign ? curriculumTemplate(preset.template) : undefined;
    if (look) {
      const doc = look.build(exams.map(e => ({ key: examKey(e.name), label: e.name, labelAr: e.ar, weight: e.weight || undefined })));
      const r = (await query(
        `INSERT INTO dvcf_documents (school_id, document_type, name, description, schema_json, schema_version, is_default, template_category, document_kind)
         VALUES (?, 'report_card', ?, ?, ?, 1, 0, 'custom', 'report')`, [s.schoolId, look.name, look.description, JSON.stringify(doc)])) as unknown as { insertId: number };
      templateId = r.insertId ? String(r.insertId) : null;
    }

    const base = preset.profile();
    const names2 = new Set(setup.profiles.map(p => p.name));
    let name = base.name; for (let i = 2; names2.has(name); i++) name = `${base.name} ${i}`;
    const profile = newProfile({
      ...base, id: `p${Date.now().toString(36)}`, name, active: false, scoringModelId: scaleId, templateId,
      combine: joined.length > 1 ? joined.map(e => ({ resultTypeId: e.id, weight: e.weight })) : [],
    });
    const saved = await writeReportSetup(s.schoolId, { ...setup, profiles: [...setup.profiles, profile] });
    await logAudit({ schoolId: s.schoolId, userId: s.userId, action: AuditAction.SETTINGS_CHANGED, entityType: 'report_setup', entityId: s.schoolId, details: { added: name, from: preset.key, scaleId, templateId }, ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null });
    return NextResponse.json({ success: true, setup: saved, profileId: profile.id, templateId, scaleId }, { status: 201 });
  } catch (e) {
    console.error('[reports/setup/preset]', e);
    return NextResponse.json({ error: 'The ready setup could not be added. Nothing was switched on.' }, { status: 500 });
  }
}

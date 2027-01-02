/**
 * What parents see, and from when. Needs "Publish report cards to parents" (academics.reports.publish).
 * GET            settings, report sets with their state, learners with their own rule   ?q=name finds learners instead
 * PUT            { show, release, feeLimit }
 * POST           { snapshotIds, state: 'published' | 'hidden', at?: epoch ms }   or   { studentId, rule: 'allow' | 'hold' | null, note? }
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission, withErrorHandling } from '@/lib/rbac';
import { logAudit } from '@/lib/audit';
import { listSnapshots } from '@/lib/snapshots/storage';
import { setStatus } from '@/lib/portal/release';
import { listLearnerRules, loadAccess, loadReleases, saveAccess, setLearnerRule, setReleases } from '@/lib/portal/release-server';

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });
async function enter(req: NextRequest) {
  const s = await getSessionSchoolId(req);
  if (s) await requirePermission(s.userId, s.schoolId, 'academics.reports.publish', s.isSuperAdmin);
  return s;
}
const no = () => NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

export const GET = withErrorHandling(async function GET(req: NextRequest) {
  const s = await enter(req); if (!s) return no();
  const q = req.nextUrl.searchParams.get('q')?.trim();
  if (q != null) {
    if (q.length < 2) return NextResponse.json({ learners: [] });
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = (await query(
      `SELECT s.id, s.admission_no, c.name AS class_name, TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS name
         FROM students s LEFT JOIN people p ON p.id = s.person_id LEFT JOIN classes c ON c.id = s.class_id
        WHERE s.school_id = ? AND s.deleted_at IS NULL AND (CONCAT_WS(' ', p.first_name, p.last_name) LIKE ? OR s.admission_no LIKE ?) ORDER BY name LIMIT 10`,
      [s.schoolId, like, like])) as any[];
    return NextResponse.json({ learners: rows.map((r) => ({ studentId: Number(r.id), name: r.name, admissionNo: r.admission_no, className: r.class_name })) });
  }
  const [settings, releases, rules, sets] = await Promise.all([
    loadAccess(s.schoolId), loadReleases(s.schoolId), listLearnerRules(s.schoolId), listSnapshots({ schoolId: s.schoolId, status: 'ready', limit: 100 })]);
  const now = Date.now();
  return NextResponse.json({ settings, rules, sets: sets.map((x) => ({
    id: x.snapshotId, type: x.type, term: x.termName, year: x.yearName, exam: x.resultTypeName, classes: x.classNames, learners: x.studentCount, madeAt: x.generatedAt,
    status: setStatus(settings, releases.get(x.snapshotId), now), at: releases.get(x.snapshotId)?.releaseAt ?? null })) });
});

export const PUT = withErrorHandling(async function PUT(req: NextRequest) {
  const s = await enter(req); if (!s) return no();
  const b = await req.json().catch(() => null);
  if (!b?.show || !['auto', 'manual'].includes(b.release)) return bad('Say what parents see and how reports are published.');
  if (b.feeLimit != null && !(Number(b.feeLimit) >= 0)) return bad('The fee amount must be 0 or more.');
  const { before, after } = await saveAccess(s.schoolId, b, s.userId);
  await logAudit({ schoolId: s.schoolId, userId: s.userId, action: 'PARENT_ACCESS_CHANGED', entityType: 'parent_access', entityId: s.schoolId, details: { before, after } });
  return NextResponse.json({ success: true, settings: after });
});

export const POST = withErrorHandling(async function POST(req: NextRequest) {
  const s = await enter(req); if (!s) return no();
  const b = await req.json().catch(() => null);
  if (b?.studentId != null) {
    const rule = b.rule ?? null, note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 200) : null;
    if (rule !== null && rule !== 'allow' && rule !== 'hold') return bad('The rule must be allow, hold or none.');
    if (!(await setLearnerRule(s.schoolId, Number(b.studentId), rule, note, s.userId))) return NextResponse.json({ error: 'Learner not found.' }, { status: 404 });
    await logAudit({ schoolId: s.schoolId, userId: s.userId, action: 'PARENT_LEARNER_RULE', entityType: 'student', entityId: Number(b.studentId), details: { rule, note } });
    return NextResponse.json({ success: true });
  }
  const ids = Array.isArray(b?.snapshotIds) ? [...new Set(b.snapshotIds.map(String))].slice(0, 200) as string[] : [];
  if (!ids.length) return bad('Choose at least one report set.');
  if (b.state !== 'published' && b.state !== 'hidden') return bad('Choose publish or hide.');
  const at = b.state === 'published' && b.at != null ? Number(b.at) : null;
  if (at != null && !(at > Date.now() && at < Date.now() + 366 * 864e5)) return bad('The date must be in the future, within a year.');
  const done = await setReleases(s.schoolId, ids, b.state, at, s.userId);
  if (!done.length) return NextResponse.json({ error: 'Report set not found.' }, { status: 404 });
  await logAudit({ schoolId: s.schoolId, userId: s.userId, action: b.state === 'hidden' ? 'REPORTS_HIDDEN_FROM_PARENTS' : 'REPORTS_PUBLISHED_TO_PARENTS', entityType: 'report_snapshot', details: { sets: done, at } });
  return NextResponse.json({ success: true, changed: done.length });
});

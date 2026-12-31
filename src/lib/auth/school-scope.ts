/**
 * Does this record belong to this school?
 *
 * Record ids are plain counting numbers, so anyone signed in can type another school's id into a request. Every
 * route that takes an id must therefore ask who owns it before it reads or changes anything. Routes that can put
 * `school_id = ?` straight into their own query should; this is for the ones whose table has no school of its own
 * (its owner is found through the learner, class or staff member) and for ids that arrive inside a request body.
 *
 * Unknown and foreign ids get the same answer, so ids cannot be probed.
 */
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { getDbMode } from '@/lib/db/db-mode';

const own = (table: string) => `SELECT 1 AS ok FROM ${table} t WHERE t.id = ? AND t.school_id = ? LIMIT 1`;
const via = (table: string, column: string, parent: string) =>
  `SELECT 1 AS ok FROM ${table} t JOIN ${parent} o ON o.id = t.${column} WHERE t.id = ? AND o.school_id = ? LIMIT 1`;

/** Fixed list: table names never come from a request. */
const OWNER_SQL = {
  student: own('students'),
  staff: own('staff'),
  class: own('classes'),
  subject: own('subjects'),
  term: own('terms'),
  requirement: own('requirements_master'),
  work_plan: own('workplans'),
  attendance_session: own('attendance_sessions'),
  dahua_device: own('dahua_devices'),
  biometric_device: own('biometric_devices'),
  curriculum: own('curriculums'),
  report_template: own('report_templates'),
  tahfiz_group: own('tahfiz_groups'),
  tahfiz_plan: own('tahfiz_plans'),
  tahfiz_record: own('tahfiz_records'),
  tahfiz_portion: own('tahfiz_portions'),
  staff_attendance: via('staff_attendance', 'staff_id', 'staff'),
  class_result: via('class_results', 'student_id', 'students'),
  fee_item: via('student_fee_items', 'student_id', 'students'),
  allocation: via('class_subjects', 'class_id', 'classes'),
} as const;

export type OwnedKind = keyof typeof OWNER_SQL;

export async function belongsToSchool(schoolId: number, kind: OwnedKind, id: unknown): Promise<boolean> {
  // The offline app holds one school's data, on that school's own computer.
  if (getDbMode() === 'local-sqlite') return true;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return false;
  const rows = (await query(OWNER_SQL[kind], [n, schoolId])) as unknown[];
  return rows.length > 0;
}

/** `const missing = await notInSchool(...); if (missing) return missing;` — checks run in order, first miss wins. */
export async function notInSchool(schoolId: number, ...checks: Array<[OwnedKind, unknown]>): Promise<NextResponse | null> {
  for (const [kind, id] of checks) {
    if (!(await belongsToSchool(schoolId, kind, id))) {
      const error = `That ${kind.replace(/_/g, ' ')} was not found in your school.`;
      return NextResponse.json({ success: false, error, message: error }, { status: 404 });
    }
  }
  return null;
}

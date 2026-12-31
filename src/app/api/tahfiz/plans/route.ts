import { notInSchool } from '@/lib/auth/school-scope';
import { NextRequest, NextResponse } from 'next/server';
import { query } from '../../../../lib/db';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';

/** The only fields a request may set. school_id is never one: it comes from the session. */
const PLAN_COLUMNS = ['teacher_id','class_id','stream_id','assigned_date','portion_text','portion_unit','expected_length','type','notes','book_id','group_id'];

export async function GET(req: NextRequest) {
    const session = await getSessionSchoolId(req);
    if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const moduleGuard = await checkModule(session.schoolId, 'tahfiz'); if (moduleGuard) return moduleGuard;
    const schoolId = session.schoolId;

  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (id) {
    const rows: any = await query('SELECT * FROM tahfiz_plans WHERE id = ? AND school_id = ?', [id, schoolId]);
    return NextResponse.json(rows[0] || null);
  }
  const rows: any = await query('SELECT p.*, b.title AS book_title, g.name AS group_name FROM tahfiz_plans p LEFT JOIN tahfiz_books b ON p.book_id = b.id LEFT JOIN tahfiz_groups g ON p.group_id = g.id WHERE p.school_id = ? ORDER BY assigned_date DESC', [schoolId]);
  return NextResponse.json(rows);
}

export async function POST(req: NextRequest) {
    const session = await getSessionSchoolId(req);
    if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const moduleGuard = await checkModule(session.schoolId, 'tahfiz'); if (moduleGuard) return moduleGuard;
    const schoolId = session.schoolId;

  const body = await req.json();
  const cols = ['school_id', ...PLAN_COLUMNS];
  const vals = cols.map(c => (c === 'school_id' ? schoolId : body[c] ?? null));
  const res: any = await query(`INSERT INTO tahfiz_plans (${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`, vals);
  return NextResponse.json({ id: res.insertId });
}

export async function PATCH(req: NextRequest) {
    const session = await getSessionSchoolId(req);
    if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const moduleGuard = await checkModule(session.schoolId, 'tahfiz'); if (moduleGuard) return moduleGuard;
    const schoolId = session.schoolId;

  const body = await req.json();
  const { id } = body;
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const keys = PLAN_COLUMNS.filter(k => body[k] !== undefined);
  const fields = keys.map(k => `${k} = ?`).join(', ');
  if (!fields) return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  const missing = await notInSchool(schoolId, ['tahfiz_plan', id]);
  if (missing) return missing;
  await query(`UPDATE tahfiz_plans SET ${fields} WHERE id = ? AND school_id = ?`, [...keys.map(k => body[k]), id, schoolId]);
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
    const session = await getSessionSchoolId(req);
    if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const moduleGuard = await checkModule(session.schoolId, 'tahfiz'); if (moduleGuard) return moduleGuard;
    const schoolId = session.schoolId;

  const url = new URL(req.url);
  const id = url.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
  const missing = await notInSchool(schoolId, ['tahfiz_plan', id]);
  if (missing) return missing;
  await query('DELETE FROM tahfiz_plans WHERE id = ? AND school_id = ?', [id, schoolId]);
  return NextResponse.json({ success: true });
}

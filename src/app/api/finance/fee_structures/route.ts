import { notInSchool } from '@/lib/auth/school-scope';
import { NextRequest, NextResponse } from 'next/server';
import { getConnection } from '@/lib/db';
import { getSessionSchoolId } from '@/lib/auth';
import { requirePermission } from '@/lib/rbac';
import { checkModule } from '@/lib/auth/requireModule';

// GET /api/finance/fee_structures?class_id=&term_id=
// POST /api/finance/fee_structures { class_id, term_id, item, amount }
export async function GET(req: NextRequest){
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const modDenied = await checkModule(session.schoolId, 'finance');
  if (modDenied) return modDenied;
  await requirePermission(session.userId, session.schoolId, 'finance.view', session.isSuperAdmin);
  const { searchParams } = new URL(req.url);
  const class_id = searchParams.get('class_id');
  const term_id = searchParams.get('term_id');
  const where: string[] = ['class_id IN (SELECT id FROM classes WHERE school_id = ?)']; const params:any[]=[session.schoolId];
  if(class_id){ where.push('class_id=?'); params.push(class_id); }
  if(term_id){ where.push('term_id=?'); params.push(term_id); }
  const whereSql = where.length? 'WHERE '+where.join(' AND '): '';
  const conn = await getConnection();
  const [rows]:any = await conn.execute(`SELECT id,class_id,term_id,item,amount FROM fee_structures ${whereSql} ORDER BY id DESC` , params);
  await conn.end();
  return NextResponse.json({ data: rows });
}

export async function POST(req: NextRequest){
  const session = await getSessionSchoolId(req);
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const modDenied = await checkModule(session.schoolId, 'finance');
  if (modDenied) return modDenied;
  await requirePermission(session.userId, session.schoolId, 'finance.fees.manage', session.isSuperAdmin);
  const body = await req.json();
  const { class_id, term_id, item, amount } = body||{};
  if(!class_id||!term_id||!item||!amount) return NextResponse.json({ error:'Missing fields' },{ status:400 });
  const missing = await notInSchool(session.schoolId, ['class', class_id], ['term', term_id]);
  if (missing) return missing;
  const conn = await getConnection();
  const [added]:any = await conn.execute(`INSERT INTO fee_structures (school_id,class_id,term_id,item,amount) VALUES (?,?,?,?,?)`,[session.schoolId,class_id,term_id,item,amount]);
  const [rows]:any = await conn.execute(`SELECT id,class_id,term_id,item,amount FROM fee_structures WHERE id = ?`,[added.insertId]);
  await conn.end();
  return NextResponse.json({ message:'Fee item added', data: rows[0] });
}

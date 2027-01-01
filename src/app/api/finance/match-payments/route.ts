/**
 * GET  /api/finance/match-payments — what would be matched, and past matches. Changes nothing.
 * POST /api/finance/match-payments — { action: 'apply', learners: [{ id, amount }], batch? }
 *                                    { action: 'undo', batch, skip? }
 * Super admin only. At most MATCH_CHUNK learners a call; the page sends the rest in turn.
 */
import { NextRequest, NextResponse } from 'next/server';
import { getSessionSchoolId } from '@/lib/auth';
import { checkModule } from '@/lib/auth/requireModule';
import { applyMatches, listMatches, MATCH_CHUNK, previewMatches, undoMatch } from '@/lib/finance/match-payments';

const no = (error: string, status: number) => NextResponse.json({ error }, { status });

async function gate(req: NextRequest) {
  const session = await getSessionSchoolId(req);
  if (!session) return { refused: no('Not authenticated', 401) };
  const moduleDenied = await checkModule(session.schoolId, 'finance');
  if (moduleDenied) return { refused: moduleDenied };
  if (!session.isSuperAdmin) return { refused: no("Only the school's super admin can match old payments.", 403) };
  return { session };
}

export async function GET(req: NextRequest) {
  const { session, refused } = await gate(req);
  if (!session) return refused!;
  try {
    const [preview, history] = await Promise.all([previewMatches(session.schoolId), listMatches(session.schoolId)]);
    return NextResponse.json({ success: true, chunk: MATCH_CHUNK, ...preview, history });
  } catch (e) {
    console.error('[match-payments GET]', e);
    return no('The payments could not be read. Try again.', 500);
  }
}

export async function POST(req: NextRequest) {
  const { session, refused } = await gate(req);
  if (!session) return refused!;
  const body = await req.json().catch(() => null);
  const batch = typeof body?.batch === 'string' && /^[0-9a-f-]{36}$/.test(body.batch) ? body.batch : undefined;
  try {
    if (body?.action === 'apply') {
      const list = Array.isArray(body.learners) ? body.learners.map((l: any) => ({ id: Number(l?.id), amount: Number(l?.amount) })) : [];
      if (!list.length || list.length > MATCH_CHUNK || list.some((l: any) => !(l.id > 0) || !(l.amount > 0))) {
        return no(`Choose between 1 and ${MATCH_CHUNK} learners.`, 400);
      }
      return NextResponse.json({ success: true, ...(await applyMatches(session.schoolId, session.userId, list, batch)) });
    }
    if (body?.action === 'undo' && batch) {
      const skip = Array.isArray(body.skip) ? body.skip.map(Number) : [];
      return NextResponse.json({ success: true, ...(await undoMatch(session.schoolId, session.userId, batch, skip)) });
    }
    return no('Nothing to do.', 400);
  } catch (e) {
    console.error('[match-payments POST]', e);
    return no('It stopped before finishing. Load the list again to see what is left.', 500);
  }
}

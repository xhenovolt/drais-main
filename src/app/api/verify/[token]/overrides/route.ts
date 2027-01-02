/**
 * GET /api/verify/[token]/overrides
 *
 * Public overrides read for the verify-PDF path. Same token-as-proof
 * gating as /api/verify/[token]/snapshot.
 *
 * Returns the unified override list for the snapshot id baked into
 * the token: the ones for the whole class and, when the token names a
 * learner, that learner's own. Never another learner's.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyVerifyToken } from '@/lib/snapshots/verify-token';
import { listOverrides } from '@/lib/snapshots/overrides';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const payload = verifyVerifyToken(token);
  if (!payload) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!payload.c) {
    // Older tokens without a school claim — can't safely scope a query
    return NextResponse.json({ success: true, overrides: [] });
  }
  const overrides = (await listOverrides({ snapshotId: payload.s, schoolId: payload.c })).filter(o => o.studentDbId === null || !payload.u || Number(o.studentDbId) === payload.u);
  return NextResponse.json({ success: true, overrides });
}

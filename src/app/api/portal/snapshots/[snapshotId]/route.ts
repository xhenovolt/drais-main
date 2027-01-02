/**
 * GET /api/portal/snapshots/[snapshotId]
 *
 * Parent-readable snapshot. Returned ONLY when at least one of the
 * parent's linked learners appears in the snapshot AND the snapshot
 * belongs to the parent's active school. The shape mirrors the staff
 * endpoint at /api/snapshots/[id] so the print-snapshot page can use
 * the same JSON.
 *
 * Privacy hardening: the response is PRUNED so the parent only ever
 * sees rows for their own linked learners. Peer learner names, marks,
 * comments, photo URLs, custom fields, generic skills and project
 * outcomes are stripped before the bytes leave the server. The page
 * filter by ?student_id=<dbId> remains as defence in depth — the
 * server no longer relies on it for confidentiality.
 */
import { NextRequest, NextResponse } from 'next/server';
import { requirePortalContext } from '@/lib/portal/context';
import { query } from '@/lib/db';
import { openLearners } from '@/lib/portal/release-server';
import { loadActiveReportDocument, loadSetupDocuments } from '@/lib/snapshots/active-document.server';
import { pruneToLearners } from '@/lib/snapshots/prune';

interface SnapshotShape {
  setup?:         unknown;
  classes?:        Array<{ students?: Array<{ studentDbId?: number }> }>;
  customValues?:   Record<string, unknown>;
  genericSkills?:  Record<string, unknown>;
  projects?:       Record<string, unknown>;
  [k: string]:     unknown;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ snapshotId: string }> }) {
  const { snapshotId } = await params;
  if (!snapshotId) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const ctxRes = await requirePortalContext(req);
  if ('error' in ctxRes) return ctxRes.error;
  const { schoolId, session } = ctxRes.ctx;

  // Resolve the snapshot row and assert it belongs to the parent's school.
  const rows = (await query(
    `SELECT snapshot_json
       FROM report_snapshots
      WHERE snapshot_id = ? AND school_id = ? AND status = 'ready'
      LIMIT 1`,
    [snapshotId, schoolId],
  )) as Array<{ snapshot_json: string | null }>;
  if (rows.length === 0 || !rows[0].snapshot_json) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const snapshot = JSON.parse(rows[0].snapshot_json) as SnapshotShape;

  // Look up this parent's active links — the authoritative allow-list.
  const linkedRows = (await query(
    `SELECT student_id
       FROM parent_student_links
      WHERE parent_account_id = ? AND school_id = ? AND status = 'active'`,
    [session.parentAccountId, schoolId],
  )) as Array<{ student_id: number }>;
  // Only children whose report the school lets this parent see now.
  const linked = await openLearners(schoolId, { snapshot_id: snapshotId }, linkedRows.map(r => Number(r.student_id)));

  // Prune BEFORE the overlap check so a parent with zero overlap gets a
  // 404 rather than an empty-classes payload.
  // Fees stay: a parent already sees their own learner's fees in the portal.
  pruneToLearners(snapshot, linked, { fees: true });
  const survivingClasses = Array.isArray(snapshot.classes) ? snapshot.classes : [];
  if (survivingClasses.length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return NextResponse.json({ snapshot, document: await loadActiveReportDocument(schoolId), documents: await loadSetupDocuments(schoolId, snapshot) });
}

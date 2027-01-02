/**
 * GET /api/verify/[token]/snapshot
 *
 * PUBLIC snapshot read gated by an HMAC-signed verification token.
 * No session required — the token IS the access proof.
 *
 * Returns the snapshot JSON PRUNED to the (classIdx, studentDbId)
 * claims baked into the token, so a token bearer can never harvest
 * peer-learner data even if they tampered with the URL.
 *
 * Used by the print-snapshot page when navigated with
 * `?verify_token=<token>` so the verify-PDF puppeteer path can
 * fetch the same data the parent / staff paths use, just without
 * session auth.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyVerifyToken } from '@/lib/snapshots/verify-token';
import { query } from '@/lib/db';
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

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const payload = verifyVerifyToken(token);
  if (!payload) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // A link for a whole class proves the report is real; it does not open every learner's marks to whoever scans it.
  if (!payload.u) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const rows = (await query(
    `SELECT snapshot_json FROM report_snapshots
      WHERE snapshot_id = ? AND status = 'ready'
        ${payload.c ? 'AND school_id = ?' : ''}
      LIMIT 1`,
    payload.c ? [payload.s, payload.c] : [payload.s],
  )) as Array<{ snapshot_json: string | null }>;
  if (rows.length === 0 || !rows[0].snapshot_json) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const snapshot = JSON.parse(rows[0].snapshot_json) as SnapshotShape;
  pruneToLearners(snapshot, new Set([payload.u]), { fees: false });
  if (Array.isArray(snapshot.classes) && snapshot.classes.length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const document = payload.c ? await loadActiveReportDocument(payload.c) : null;
  const documents = payload.c ? await loadSetupDocuments(payload.c, snapshot) : {};
  return NextResponse.json({ snapshot, document, documents });
}

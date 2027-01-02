/**
 * GET /api/verify/[token]/pdf
 *
 * PUBLIC PDF download for an HMAC-verified snapshot token. No session
 * required — the token IS the access proof.
 *
 * Pipeline:
 *   1. Validate token via verifyVerifyToken.
 *   2. Look up snapshot for the schoolId baked into the token, take
 *      its type so the print-snapshot URL maps to the right route.
 *   3. Build /print-snapshot/[type]/[id]?verify_token=<t>&… so the
 *      page reads the token-gated /api/verify/<t>/snapshot endpoint
 *      instead of staff/parent ones.
 *   4. Puppeteer that URL; capture A4 PDF.
 *
 * Returns 404 on bad token (no distinguishable failure mode for an
 * attacker probing valid signatures).
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyVerifyToken } from '@/lib/snapshots/verify-token';
import { query } from '@/lib/db';
import { launchPdfBrowser } from '@/lib/pdf/browser';
import { reportPagePdf } from '@/lib/pdf/report-pdf';

// Puppeteer + serverless Chromium needs more than the default duration.
export const maxDuration = 60;

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const payload = verifyVerifyToken(token);
  // Only a link made for one learner opens a report; a class link proves it is real and no more.
  if (!payload?.u) return notFound();

  // Resolve snapshot type so we can address the right /print-snapshot.
  const rows = (await query(
    `SELECT type FROM report_snapshots
      WHERE snapshot_id = ? AND status = 'ready'
        ${payload.c ? 'AND school_id = ?' : ''}
      LIMIT 1`,
    payload.c ? [payload.s, payload.c] : [payload.s],
  )) as Array<{ type: string }>;
  if (rows.length === 0) return notFound();
  const type = rows[0].type;

  // Build the puppeteer target.
  const printUrl = new URL(`/print-snapshot/${encodeURIComponent(type)}/${encodeURIComponent(payload.s)}`, req.nextUrl.origin);
  printUrl.searchParams.set('verify_token', token);
  if (payload.u) {
    printUrl.searchParams.set('student_id', String(payload.u));
  }

  // ── Launch puppeteer (serverless-aware) ──────────────────────────────
  let browser: import('puppeteer').Browser | null = null;
  try {
    browser = await launchPdfBrowser({
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      protocolTimeout: 60_000,
    });
    const pdf = await reportPagePdf(browser, printUrl.toString());
    const filename = `verified-${payload.s}.pdf`;
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        'Content-Type':        'application/pdf',
        'Content-Disposition': `inline; filename="${filename}"`,
        'Cache-Control':       'no-store',
      },
    });
  } catch (e) {
    console.error('[verify/pdf] render failed:', e);
    return NextResponse.json({ error: 'PDF_RENDER_FAILED' }, { status: 500 });
  } finally {
    if (browser) {
      try { await browser.close(); } catch { /* best-effort */ }
    }
  }
}

/**
 * Database migrations. XHENVOLT_SUPER_ADMIN only.
 *   GET            every migration file with its status, and the latest pasted runs
 *   GET ?name=     the SQL of one file
 *   POST { password, file, checksum } or { password, sql }   run it (password asked every time, logged)
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { confirmPassword, listMigrations, MAX_SQL, readMigration, runMigration, RunRefused } from '@/lib/control/migrations';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'migrations.view');
  if (g.res) return g.res;
  try {
    const name = req.nextUrl.searchParams.get('name');
    if (!name) return NextResponse.json({ success: true, ...(await listMigrations()) });
    const file = await readMigration(name);
    return file ? NextResponse.json({ success: true, ...file }) : NextResponse.json({ error: 'Migration not found' }, { status: 404 });
  } catch (err) {
    console.error('[control/migrations]', err);
    return NextResponse.json({ error: 'Could not load migrations' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'migrations.run');
  if (g.res) return g.res;
  // JSON only: a form on another website cannot send this type without the browser asking first.
  if (!req.headers.get('content-type')?.startsWith('application/json')) return NextResponse.json({ error: 'JSON expected' }, { status: 415 });
  const b = await req.json().catch(() => null) as { password?: unknown; file?: unknown; checksum?: unknown; sql?: unknown } | null;
  const job = typeof b?.file === 'string' && typeof b.checksum === 'string' ? { file: b.file, checksum: b.checksum } : typeof b?.sql === 'string' ? { sql: b.sql } : null;
  if (!job || typeof b?.password !== 'string') return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  if ('sql' in job && job.sql!.length > MAX_SQL) return NextResponse.json({ error: 'The SQL is too long (1 MB at most)' }, { status: 413 });
  const ip = clientIp(req);
  try {
    const wrong = await confirmPassword(g.user, b.password, ip);
    if (wrong) return NextResponse.json({ error: wrong }, { status: 403 });
    return NextResponse.json({ success: true, result: await runMigration(job as { file: string; checksum: string } | { sql: string }, g.user, ip) });
  } catch (err) {
    if (err instanceof RunRefused) return NextResponse.json({ error: err.message }, { status: 409 });
    console.error('[control/migrations] run', err);
    return NextResponse.json({ error: 'The run stopped unexpectedly. Check the list below to see how far it got.' }, { status: 500 });
  }
}

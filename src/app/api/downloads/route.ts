/** The current DRAIS apps: version and file sizes, for the public /download page. */
import { NextResponse } from 'next/server';
import { latestRelease } from '@/lib/downloads/releases';

export const dynamic = 'force-dynamic';

export async function GET() {
  const release = await latestRelease();
  if (!release) return NextResponse.json({ error: 'Downloads are not available right now' }, { status: 503 });
  const files = Object.fromEntries(Object.entries(release.files).map(([k, f]) => [k, { size: f!.size }]));
  return NextResponse.json({ version: release.version, date: release.date, files });
}

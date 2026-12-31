/** A picture of the login pages. Public, like the pages. The id is made from its content, so it never changes. */
import { NextRequest, NextResponse } from 'next/server';
import { isImageId } from '@/lib/theme/login-design';
import { getLoginImage } from '@/lib/theme/login-store';

export const runtime = 'nodejs';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const img = isImageId(id) ? await getLoginImage(id).catch(() => null) : null;
  if (!img) return NextResponse.json({ error: 'No such picture' }, { status: 404 });
  return new NextResponse(new Uint8Array(img.data), {
    headers: { 'Content-Type': img.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" },
  });
}

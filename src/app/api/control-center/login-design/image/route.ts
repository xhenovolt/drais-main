/** POST (form: file) → keep a picture or logo for the login pages. The browser has already made it smaller. */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { addLoginImage, imageType } from '@/lib/theme/login-store';

export const runtime = 'nodejs';
const MAX = 2 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'themes.login');
  if (g.res) return g.res;
  const file = (await req.formData().catch(() => null))?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose a picture.' }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ error: 'The picture is too large. Use one under 2 MB.' }, { status: 413 });
  const data = Buffer.from(await file.arrayBuffer());
  const mime = imageType(data);
  if (!mime) return NextResponse.json({ error: 'Use a JPG, PNG or WebP picture.' }, { status: 415 });
  const id = await addLoginImage(data, mime, g.user.id);
  await controlAudit(g.user.id, 'login_picture_added', `login_images:${id}`, { mime, bytes: data.length }, clientIp(req));
  return NextResponse.json({ success: true, id });
}

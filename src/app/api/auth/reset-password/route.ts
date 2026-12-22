/** POST /api/auth/reset-password { email, code, password } — sets a new password with the code from the SMS. */
import { NextRequest, NextResponse } from 'next/server';
import { resetWithCode } from '@/lib/auth/password-recovery';
import { getDbMode } from '@/lib/db/db-mode';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ error: 'Password recovery needs the internet. Choose the online connection first.' }, { status: 409 });
  const b = await req.json().catch(() => null);
  const email = String(b?.email ?? '').trim(), code = String(b?.code ?? '').replace(/\s/g, ''), password = b?.password;
  if (!email || !/^\d{6}$/.test(code)) return NextResponse.json({ error: 'Enter the 6 digits from the SMS' }, { status: 400 });
  if (typeof password !== 'string' || password.length < 8) return NextResponse.json({ error: 'The password needs at least 8 characters' }, { status: 400 });
  if (Buffer.byteLength(password) > 72) return NextResponse.json({ error: 'The password is too long' }, { status: 400 });
  const ip = (req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
  try {
    if (!(await resetWithCode(email, code, password, ip, req.headers.get('user-agent')))) {
      return NextResponse.json({ error: 'This code is wrong or no longer works. Check it, or ask for a new one.' }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (e) {
    console.error('[reset-password]', e);
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}

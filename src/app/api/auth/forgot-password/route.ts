/** POST /api/auth/forgot-password { email } — texts a recovery code. The answer is always the same, so it reveals nothing about accounts. */
import { NextRequest, NextResponse, after } from 'next/server';
import { requestRecovery } from '@/lib/auth/password-recovery';
import { getDbMode } from '@/lib/db/db-mode';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (getDbMode() === 'local-sqlite') return NextResponse.json({ error: 'Password recovery needs the internet. Choose the online connection first.' }, { status: 409 });
  const email = String((await req.json().catch(() => null))?.email ?? '').trim();
  if (!email || email.length > 254) return NextResponse.json({ error: 'Enter your email address' }, { status: 400 });
  const ip = (req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown').slice(0, 64);
  const agent = req.headers.get('user-agent');
  // After the reply: otherwise the time an SMS takes would show that the account exists.
  after(() => requestRecovery(email, ip, agent).catch((e) => console.error('[forgot-password]', e)));
  return NextResponse.json({ success: true });
}

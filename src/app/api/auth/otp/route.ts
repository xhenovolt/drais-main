/**
 * RETIRED. Sent a code to any userId without checking who asked, stored it in a table that never existed, and
 * nothing could verify it. Nothing in the app called it. Password recovery is /api/auth/forgot-password.
 */
import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json({ error: 'Use /api/auth/forgot-password', code: 'GONE' }, { status: 410 });
}

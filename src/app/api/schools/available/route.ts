import { NextResponse } from 'next/server';

/**
 * Retired. Listed every school on DRAIS to anyone with a cookie.
 * It never worked (it looked sessions up by a column that does not exist), and repairing it as written would have
 * let anyone signed in read the whole customer list.
 */
export async function GET() {
  return NextResponse.json({ error: 'This is no longer available.' }, { status: 410 });
}

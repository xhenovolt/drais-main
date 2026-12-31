import { NextResponse } from 'next/server';

/**
 * Retired. Made a second school for a signed-in user.
 * It never worked (it looked sessions up by a column that does not exist), and repairing it as written would have
 * let anyone signed in move an existing account into a new school.
 */
export async function POST() {
  return NextResponse.json({ error: 'Use the sign-up page to register a school.' }, { status: 410 });
}

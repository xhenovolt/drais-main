import { NextResponse } from 'next/server';

/**
 * Retired. Moved the signed-in user into whichever school id was sent.
 * It never worked (it looked sessions up by a column that does not exist), and repairing it as written would have
 * let anyone signed in join any school.
 */
export async function POST() {
  return NextResponse.json({ error: 'Ask that school to create an account for you.' }, { status: 410 });
}

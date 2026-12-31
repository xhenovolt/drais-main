/**
 * Called by Jeton's server, signed, for the person using Jeton. No Control Center cookie is involved.
 *   GET                              is this person linked, and what may they do
 *   POST { email, password, totp }   link this person to their own Control Center account
 *   DELETE                           unlink
 * The password goes through the normal sign-in, so its lockout and two-factor rules apply. It is not kept.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/control/db';
import { controlAudit, loginControl, logoutControl, toControlUser } from '@/lib/control/auth';
import { controlCan, CONTROL_PERMISSIONS } from '@/lib/control/permissions';
import { jetonConnection, jetonEnvelope, useOnce } from '@/lib/control/jeton';

export const runtime = 'nodejs';

async function signed(req: NextRequest) {
  const c = await jetonConnection();
  if (!c?.publicKey) return { res: NextResponse.json({ error: 'DRAIS has not been connected to Jeton yet', code: 'NOT_CONNECTED' }, { status: 409 }) };
  const got = await jetonEnvelope(req, c);
  if (!got) return { res: NextResponse.json({ error: 'DRAIS did not accept the signature. Check that the key in DRAIS is the one Jeton shows, and that both clocks are right.', code: 'BAD_SIGNATURE' }, { status: 401 }) };
  if (c.mode === 'off') return { res: NextResponse.json({ error: 'The connection is switched off in DRAIS', code: 'SWITCHED_OFF' }, { status: 403 }) };
  return { c, env: got.env, body: got.body };
}

export async function GET(req: NextRequest) {
  const s = await signed(req);
  if (s.res) return s.res;
  const row = ((await query(
    `SELECT u.*, l.status AS link_status, (u.access_expires_at IS NOT NULL AND u.access_expires_at <= NOW()) AS expired
       FROM jeton_links l JOIN control_users u ON u.id = l.control_user_id WHERE l.jeton_user_id = ? LIMIT 1`, [s.env.sub])) as any[])[0];
  if (!row) return NextResponse.json({ success: true, mode: s.c.mode, link: 'none' });
  const user = toControlUser(row);
  const usable = row.link_status === 'active' && user.status === 'active' && Number(row.expired) !== 1;
  return NextResponse.json({
    success: true, mode: s.c.mode, link: row.link_status === 'pending' ? 'pending' : usable ? 'active' : 'blocked',
    operator: { name: user.name, email: user.email, superAdmin: user.role === 'XHENVOLT_SUPER_ADMIN' },
    permissions: usable ? Object.keys(CONTROL_PERMISSIONS).filter((p) => controlCan(user, p)) : [],
  });
}

export async function POST(req: NextRequest) {
  const s = await signed(req);
  if (s.res) return s.res;
  if (!(await useOnce(s.env, null, 'LINK', '/link'))) return NextResponse.json({ error: 'That was already sent. Try again.' }, { status: 409 });
  let b: any = null; try { b = JSON.parse(s.body); } catch { /* refused below */ }
  if (!b?.email || !b?.password) return NextResponse.json({ error: 'Enter your Control Center email and password' }, { status: 400 });
  const r = await loginControl(String(b.email), String(b.password), s.env.ip, 'Jeton link', b.totp ? String(b.totp) : undefined);
  if (!r.ok || !r.user || !r.token) return NextResponse.json({ error: r.reason ?? 'Could not sign in', needs2fa: r.needs2fa ?? false }, { status: r.retryAfterSec ? 429 : 401 });
  await logoutControl(r.token);
  // A super admin could approve their own link anyway; everyone else waits for one.
  const active = r.user.role === 'XHENVOLT_SUPER_ADMIN';
  await query(
    `INSERT INTO jeton_links (jeton_user_id, jeton_name, control_user_id, status, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ${active ? 'NOW()' : 'NULL'})
     ON DUPLICATE KEY UPDATE jeton_name = VALUES(jeton_name), control_user_id = VALUES(control_user_id), status = VALUES(status), approved_by = VALUES(approved_by), approved_at = VALUES(approved_at)`,
    [s.env.sub, s.env.name || null, r.user.id, active ? 'active' : 'pending', active ? r.user.id : null]);
  await controlAudit(r.user.id, 'jeton_link_requested', `jeton_links:${s.env.sub}`, { jeton_user: s.env.name, active }, s.env.ip);
  return NextResponse.json({ success: true, link: active ? 'active' : 'pending' });
}

export async function DELETE(req: NextRequest) {
  const s = await signed(req);
  if (s.res) return s.res;
  if (!(await useOnce(s.env, null, 'LINK', '/link'))) return NextResponse.json({ error: 'That was already sent. Try again.' }, { status: 409 });
  await query(`DELETE FROM jeton_links WHERE jeton_user_id = ?`, [s.env.sub]);
  await controlAudit(null, 'jeton_link_removed', `jeton_links:${s.env.sub}`, { by: 'the person, in Jeton' }, s.env.ip);
  return NextResponse.json({ success: true });
}

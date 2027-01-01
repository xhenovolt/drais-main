/**
 * Control Center - the connection to Jeton. Super admins only.
 *   GET                                              the key's short form, what Jeton may do, linked people, recent changes
 *   POST { action: 'connect', publicKey, password }  save Jeton's public key (view only until changed)
 *        { action: 'mode', mode, password? }         off | view | change | money (money needs the password)
 *        { action: 'approve' | 'remove', jetonUserId }
 */
import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/control/db';
import { requireControl } from '@/lib/control/guard';
import { clientIp, controlAudit, paymentCodeOn, reauthenticate } from '@/lib/control/auth';
import { ensureJetonSchema, jetonConnection, saveJetonConnection } from '@/lib/control/jeton';
import { JETON_MODES, keyFingerprint } from '@/lib/control/jeton-rules';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'settings.view');
  if (g.res) return g.res;
  await ensureJetonSchema();
  const [askCode, c, links, recent] = await Promise.all([
    paymentCodeOn(),
    jetonConnection(),
    query(`SELECT l.jeton_user_id, l.jeton_name, l.status, l.created_at, l.last_used_at, u.name, u.email, u.role, u.status AS operator_status
             FROM jeton_links l JOIN control_users u ON u.id = l.control_user_id ORDER BY l.status = 'pending' DESC, u.name`, []) as Promise<any[]>,
    query(`SELECT r.jti, r.method, r.path, r.created_at, u.name FROM jeton_requests r LEFT JOIN control_users u ON u.id = r.control_user_id
            WHERE r.method <> 'LINK' ORDER BY r.created_at DESC LIMIT 20`, []) as Promise<any[]>,
  ]);
  return NextResponse.json({
    success: true, askCode, connected: !!c?.publicKey, mode: c?.mode ?? 'off', fingerprint: c?.publicKey ? keyFingerprint(c.publicKey) : null,
    links: links.map((l) => ({ jetonUserId: l.jeton_user_id, jetonName: l.jeton_name, status: l.status, operator: l.name, email: l.email, superAdmin: l.role === 'XHENVOLT_SUPER_ADMIN', operatorActive: l.operator_status === 'active', createdAt: l.created_at, lastUsedAt: l.last_used_at })),
    recent: recent.map((r) => ({ id: r.jti, method: r.method, path: String(r.path).replace('/api/control-center/', ''), operator: r.name, at: r.created_at })),
  });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'settings.edit');
  if (g.res) return g.res;
  const b = await req.json().catch(() => null) as any; const ip = clientIp(req);
  const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
  const old = await jetonConnection();

  if (b?.action === 'connect') {
    const fingerprint = keyFingerprint(String(b.publicKey ?? ''));
    if (!fingerprint) return bad('That is not a Jeton connection key. Copy it from Jeton: DRAIS Control, Connection.');
    const who = await reauthenticate(g.user, String(b.password ?? ''), '', ip, 'never');
    if (who.ok === false) return bad(who.reason, who.status);
    await saveJetonConnection({ publicKey: String(b.publicKey).trim(), mode: 'view' });
    await controlAudit(g.user.id, 'jeton_connected', 'jeton', { fingerprint, replaced: old?.publicKey ? keyFingerprint(old.publicKey) : null }, ip);
    return NextResponse.json({ success: true, fingerprint });
  }
  if (b?.action === 'mode') {
    if (!JETON_MODES.includes(b.mode)) return bad('Choose off, view, change or money');
    if (!old?.publicKey) return bad('Connect Jeton first', 409);
    if (b.mode === 'money' && old.mode !== 'money') {
      const who = await reauthenticate(g.user, String(b.password ?? ''), String(b.code ?? ''), ip);
      if (who.ok === false) return bad(who.reason, who.status);
    }
    await saveJetonConnection({ ...old, mode: b.mode });
    await controlAudit(g.user.id, 'jeton_mode_changed', 'jeton', { old: old.mode, new: b.mode }, ip);
    return NextResponse.json({ success: true });
  }
  if (b?.action === 'approve' || b?.action === 'remove') {
    const id = String(b.jetonUserId ?? '');
    const r = (b.action === 'approve'
      ? await query(`UPDATE jeton_links SET status = 'active', approved_by = ?, approved_at = NOW() WHERE jeton_user_id = ? AND status = 'pending'`, [g.user.id, id])
      : await query(`DELETE FROM jeton_links WHERE jeton_user_id = ?`, [id])) as any;
    if (!r?.affectedRows) return bad('That link is no longer there', 404);
    await controlAudit(g.user.id, b.action === 'approve' ? 'jeton_link_approved' : 'jeton_link_removed', `jeton_links:${id}`, null, ip);
    return NextResponse.json({ success: true });
  }
  return bad('Unknown action');
}

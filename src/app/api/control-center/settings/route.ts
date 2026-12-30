/**
 * Control Center - settings (super admin only).
 *   GET                                   whether payments ask for an authenticator code
 *   POST { action: 'payment_code', on }   switch that on or off
 * Both ways need the password. Switching it off also needs a code, but only from someone who has an authenticator.
 */
import { NextRequest, NextResponse } from 'next/server';
import { clientIp, controlAudit, getTotpStatus, PAYMENT_CODE_SWITCH, paymentCodeOn, reauthenticate } from '@/lib/control/auth';
import { requireControl } from '@/lib/control/guard';
import { setSetting } from '@/lib/control/platform-settings';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await requireControl(req, 'settings.view');
  if (g.res) return g.res;
  const [on, twofa] = await Promise.all([paymentCodeOn(), getTotpStatus(g.user.id)]);
  return NextResponse.json({ success: true, paymentCode: on, twoFactorOn: twofa.enabled });
}

export async function POST(req: NextRequest) {
  const g = await requireControl(req, 'settings.edit');
  if (g.res) return g.res;
  const body = await req.json().catch(() => null) as any; const ip = clientIp(req);
  if (body?.action !== 'payment_code' || typeof body.on !== 'boolean') return NextResponse.json({ error: 'Unknown setting' }, { status: 400 });
  const old = await paymentCodeOn();
  const who = await reauthenticate(g.user, String(body.password ?? ''), String(body.code ?? ''), ip, old && !body.on ? 'has_2fa' : 'never');
  if (who.ok === false) {
    await controlAudit(g.user.id, 'settings_change_refused', `platform_settings:${PAYMENT_CODE_SWITCH}`, { new: body.on, reason: who.reason }, ip);
    return NextResponse.json({ error: who.reason }, { status: who.status });
  }
  await setSetting(PAYMENT_CODE_SWITCH, body.on ? 'on' : 'off');
  // setSetting does not report errors, so the value is read back.
  if ((await paymentCodeOn()) !== body.on) return NextResponse.json({ error: 'The setting could not be saved. Try again.' }, { status: 500 });
  await controlAudit(g.user.id, 'payment_code_changed', `platform_settings:${PAYMENT_CODE_SWITCH}`, { old, new: body.on }, ip);
  return NextResponse.json({ success: true, paymentCode: body.on });
}

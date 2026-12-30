import { NextRequest, NextResponse } from 'next/server';
import { getControlSession, controlAudit, clientIp } from '@/lib/control/auth';
import { controlCan } from '@/lib/control/permissions';
import { activateSmsProvider, deleteSmsProvider, getSmsProviderForTest, refreshSmsProviderBalance, setFallbackProvider, setSmsProviderEnabled, testSmsProvider, updateSmsProvider } from '@/lib/control/sms-providers';
import { sendWithAdapter } from '@/lib/sms/providers';
import { recordProviderSend } from '@/lib/sms/school-routing';
import { checkTestLimit, getSmsLimits } from '@/lib/control/sms-limits';

export const runtime = 'nodejs';

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const id = Number((await context.params).id);
  const body = await req.json().catch(() => ({}));
  if (body.action === 'check_balance') {
    if (!controlCan(user, 'sms_providers.view')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    return NextResponse.json(await refreshSmsProviderBalance(id));
  }
  if (body.action === 'test_connection') {
    if (!controlCan(user, 'sms.provider.test')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    const result = await testSmsProvider(id);
    await controlAudit(user.id, 'sms_provider_connection_tested', `sms_provider:${id}`, { ok: result.ok, error: result.error }, clientIp(req)).catch(() => {});
    return NextResponse.json(result);
  }
  if (body.action === 'set_fallback' || body.action === 'clear_fallback') {
    if (!controlCan(user, 'sms.provider.activate')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    const result = await setFallbackProvider(body.action === 'set_fallback' ? id : null);
    await controlAudit(user.id, 'sms_fallback_changed', `sms_provider:${id}`, { action: body.action, ok: result.ok, error: result.ok ? null : result.error }, clientIp(req)).catch(() => {});
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (body.action === 'activate') {
    if (!controlCan(user, 'sms.provider.activate')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    const result = await activateSmsProvider(id, user.id);
    await controlAudit(user.id, 'sms_provider_activate', `sms_provider:${id}`, { ok: result.ok, error: result.ok ? null : result.error }, clientIp(req)).catch(() => {});
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (body.action === 'enable' || body.action === 'disable') {
    if (!controlCan(user, 'sms.provider.update')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
    const result = await setSmsProviderEnabled(id, body.action === 'enable', user.id);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (!controlCan(user, 'sms.provider.update')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  const result = await updateSmsProvider(id, { displayName: body.display_name, providerType: body.provider_type, config: body.config }, user.id);
  await controlAudit(user.id, 'sms_provider_update', `sms_provider:${id}`, { ok: result.ok, error: result.ok ? null : result.error }, clientIp(req)).catch(() => {});
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'sms.provider.test')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  const id = Number((await context.params).id);
  const body = await req.json().catch(() => ({}));
  const phone = String(body.phone || '').trim();
  const message = String(body.message || '').trim();
  const { maxMessageLength } = await getSmsLimits();
  if (!phone || !message || message.length > maxMessageLength) return NextResponse.json({ error: `A phone number and a message of 1-${maxMessageLength} characters are required` }, { status: 400 });
  const limited = await checkTestLimit(user);
  if (limited) return NextResponse.json({ error: limited }, { status: 429 });
  const provider = await getSmsProviderForTest(id);
  if (!provider) return NextResponse.json({ error: 'Provider not found' }, { status: 404 });
  const result = await sendWithAdapter(provider.providerType, phone, message, provider.config);
  await recordProviderSend(id, provider.providerType, phone, result, null, { body: message, userId: user.id });
  await controlAudit(user.id, 'sms_provider_test', `sms_provider:${id}`, { result: result.success ? 'provider_accepted' : 'provider_rejected', provider_message_id: result.messageId || null, recipient: phone }, clientIp(req)).catch(() => {});
  return NextResponse.json({ success: result.success, accepted_by_provider: result.success, provider_message_id: result.messageId || null, delivery_status: result.status || null, cost: result.cost || null, error: result.error || null }, { status: result.success ? 200 : 502 });
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getControlSession(req);
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!controlCan(user, 'sms.provider.delete')) return NextResponse.json({ error: 'Permission denied' }, { status: 403 });
  const id = Number((await context.params).id);
  const result = await deleteSmsProvider(id);
  await controlAudit(user.id, 'sms_provider_delete', `sms_provider:${id}`, { ok: result.ok, error: result.ok ? null : result.error }, clientIp(req)).catch(() => {});
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}

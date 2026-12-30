/**
 * EgoSMS (Pahappa Comms). Built only from https://developers.pahappa.com (version 1.1):
 *   POST /api/v1/json/  method SendSms (up to 1000 messages) or Balance. Username and password go in the body.
 *   Refusals also answer HTTP 200, so only `Status` counts. `Cost` and `Balance` are credits and may be fractions.
 *   Delivery reports are posted to an address we give them (egosms-report.ts); there is nothing to ask for a status.
 * There is no protection against sending twice, so when it is not known whether a request arrived, `maybeSent` is set
 * and nobody sends that message again, here or through another provider.
 */
import { normalizePhoneNumber, type SMSResponse } from '@/lib/africastalking';
import type { SmsBalance, SmsProviderAdapter, SmsProviderConfig } from './providers';
import { neverArrived } from './refusal';

export const EGOSMS_URLS = {
  live: 'https://comms.egosms.co/api/v1/json/',
  sandbox: 'https://comms-test.pahappa.net/api/v1/json/',
};
export const EGOSMS_MAX_PER_REQUEST = 1000;
export const EGOSMS_SENDER_MAX = 11;

const value = (config: SmsProviderConfig, field: string) => config[field]?.trim() || null;
const isSandbox = (config: SmsProviderConfig) => value(config, 'environment') === 'sandbox';
const endpoint = (config: SmsProviderConfig) => (isSandbox(config) ? EGOSMS_URLS.sandbox : process.env.EGOSMS_BASE_URL || EGOSMS_URLS.live);

interface Answer { kind: 'ok' | 'refused' | 'unknown' | 'unreachable'; body?: any; error?: string }

async function call(config: SmsProviderConfig, payload: Record<string, unknown>): Promise<Answer> {
  let response: Response;
  try {
    response = await fetch(endpoint(config), {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ ...payload, userdata: { username: value(config, 'username'), password: value(config, 'password') } }),
    });
  } catch (e) {
    return neverArrived(e) ? { kind: 'unreachable', error: 'EgoSMS could not be reached' } : { kind: 'unknown', error: 'EgoSMS did not answer in time' };
  }
  const body: any = await response.json().catch(() => null);
  if (body?.Status === 'OK') return { kind: 'ok', body };
  if (body?.Status === 'Failed') return { kind: 'refused', body };
  return { kind: 'unknown', error: `EgoSMS gave an answer that could not be read (HTTP ${response.status})` };
}

const wrongLogin = (message: string) => /username or password/i.test(message);
const reason = (body: any) => String(body?.Message || 'EgoSMS refused the request').slice(0, 300);
const credits = (n: unknown) => (n == null || !Number.isFinite(Number(n)) ? undefined : `${Number(n)} credits`.slice(0, 20));

/** One request for one or many numbers. The answer, with its cost and code, is for the whole request. */
async function sendTo(phones: string[], message: string, config: SmsProviderConfig): Promise<SMSResponse> {
  if (!value(config, 'username') || !value(config, 'password')) return { success: false, error: 'EgoSMS username and password are required' };
  if (!message.trim()) return { success: false, error: 'Message cannot be empty' };
  const numbers = phones.map(normalizePhoneNumber);
  if (!numbers.length || numbers.some((n) => !n)) return { success: false, error: 'Invalid phone number format' };
  const post = (sender: string | null) => call(config, {
    method: 'SendSms',
    msgdata: numbers.map((n) => ({ number: n!.slice(1), message, ...(sender ? { senderid: sender } : {}) })),
  });
  // The school's own sender ID, then the one saved with the provider, then EgoSMS's default (left out of the request).
  const usable = [value(config, 'senderId'), value(config, 'accountSenderId')].filter((s): s is string => !!s && s.length <= EGOSMS_SENDER_MAX);
  const senders: Array<string | null> = [...new Set(usable), null];
  let used = senders[0]; let answer = await post(used);
  // A refused message was not sent, so it is safe to try again under a name the account does have.
  for (const next of senders.slice(1)) {
    if (answer.kind !== 'refused' || !/sender/i.test(reason(answer.body))) break;
    used = next; answer = await post(used);
  }
  if (answer.kind === 'ok') {
    const id = answer.body.MsgFollowUpUniqueCode;
    return { success: true, status: 'Accepted', messageId: id ? String(id) : undefined, cost: credits(answer.body.Cost), phone: numbers[0]!, details: { sender_id_used: used ?? 'EgoSMS', sandbox: isSandbox(config) } };
  }
  if (answer.kind === 'refused') {
    const error = reason(answer.body);
    return { success: false, status: 'Failed', error, refused: true, ...(wrongLogin(error) ? { authRejected: true } : {}) };
  }
  return answer.kind === 'unreachable' ? { success: false, error: answer.error, refused: true }
    : { success: false, error: `${answer.error}. The message may have been sent, so it was not sent again.`, maybeSent: true };
}

const noBalance = (error: string): SmsBalance => ({ supported: true, ok: false, amount: null, currency: null, units: null, error });

export const egoSms: SmsProviderAdapter = {
  type: 'egosms',
  displayName: 'EgoSMS',
  requiredFields: ['username', 'password'],
  defaultLowBalance: 10_000,
  maxPerRequest: EGOSMS_MAX_PER_REQUEST,
  send: (phone, message, config) => sendTo([phone], message, config),
  sendMany: sendTo,
  async getBalance(config) {
    if (!value(config, 'username') || !value(config, 'password')) return noBalance('EgoSMS username and password are required');
    const answer = await call(config, { method: 'Balance' }); // walletType left out: the local wallet
    if (answer.kind === 'refused') return noBalance(reason(answer.body));
    if (answer.kind !== 'ok') return noBalance(answer.error!);
    const amount = Number(answer.body.Balance);
    // The docs call this "credits" and name no currency, so none is claimed.
    return answer.body.Balance == null || !Number.isFinite(amount) ? noBalance('EgoSMS gave a balance that could not be read') : { supported: true, ok: true, amount, currency: null, units: null };
  },
  async validate(config) {
    const missing = ['username', 'password'].filter((f) => !value(config, f));
    if (missing.length) return { ok: false, status: 'configuration_incomplete', message: `Missing: ${missing.join(', ')}` };
    const sender = value(config, 'senderId');
    if (sender && sender.length > EGOSMS_SENDER_MAX) return { ok: false, status: 'configuration_incomplete', message: `The sender ID can have at most ${EGOSMS_SENDER_MAX} characters` };
    const balance = await this.getBalance(config);
    return balance.ok ? { ok: true, status: 'connected', balance, ...(isSandbox(config) ? { message: 'Sandbox: messages do not reach real phones' } : {}) }
      : { ok: false, status: wrongLogin(balance.error ?? '') ? 'authentication_failed' : 'balance_unavailable', message: balance.error, balance };
  },
};

/** Reads a delivery report. Only "Success" is documented; other words are recognised when clear and otherwise left unknown. */
export function readEgoSmsReport(body: any): { messageId: string; number: string | null; state: 'delivered' | 'failed' | 'unknown'; status: string; at: string | null } | null {
  const id = body?.MsgFollowUpUniqueCode;
  if (typeof id !== 'string' || !/^[\w-]{8,120}$/.test(id)) return null;
  const status = String(body.Status ?? '').trim().slice(0, 60);
  const state = /^(success|successful|delivered)$/i.test(status) ? 'delivered' : /fail|undeliver|not deliver|reject|expired/i.test(status) ? 'failed' : 'unknown';
  return { messageId: id, number: body.number == null ? null : String(body.number).slice(0, 32), state, status, at: body.deliveryDate == null ? null : String(body.deliveryDate).slice(0, 40) };
}

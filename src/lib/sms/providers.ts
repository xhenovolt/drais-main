import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { sendAfricasTalkingSMS, normalizePhoneNumber, type SMSResponse } from '@/lib/africastalking';
import { egoSms } from './egosms';
import { neverArrived } from './refusal';

export type SmsProviderType = 'africas_talking' | 'yoola' | 'ugatext' | 'egosms';

// UgaText's dedicated api.ugatext.com host does not resolve in some deployment
// networks (NXDOMAIN, confirmed 2026-10-11). The web gateway serves the same /v1
// API (spec: https://www.ugatext.com/api/v1/openapi.json) and is the path proven
// to deliver (POST /messages, Bearer key, 2026-10-11), so it is the default; the
// bare-domain gateway is tried only when a host is unreachable.
export const UGATEXT_API_BASE_URL = 'https://www.ugatext.com/api/v1';
export const UGATEXT_FALLBACK_BASE_URLS = ['https://www.ugatext.com/api/v1', 'https://ugatext.com/api/v1'];
// Only used when neither the school nor the Control Center provider config sets a sender ID.
export const UGATEXT_DEFAULT_SENDER_ID = 'UGATEXT';

export interface SmsProviderConfig {
  apiKey?: string | null;
  username?: string | null;
  password?: string | null;
  senderId?: string | null;
  baseUrl?: string | null;
  [key: string]: string | null | undefined;
}

export interface SmsBalance {
  supported: boolean;
  ok: boolean;
  amount: number | null;
  currency: string | null;
  units: number | null;
  error?: string;
}

export interface SmsProviderAdapter {
  type: SmsProviderType;
  displayName: string;
  requiredFields: string[];
  /** Provider's request cap per minute per account, minus headroom. Overridable per provider
   *  in Control Center (config.rateLimitPerMinute). Undefined = no known cap. */
  defaultRateLimitPerMinute?: number;
  /** Warn when the balance falls below this, unless the provider has its own limit saved. Undefined = no warning. */
  defaultLowBalance?: number;
  /** For providers that take many numbers in one request: one answer for all of them. */
  maxPerRequest?: number;
  sendMany?(phones: string[], message: string, config: SmsProviderConfig): Promise<SMSResponse>;
  send(phone: string, message: string, config: SmsProviderConfig): Promise<SMSResponse>;
  getBalance(config: SmsProviderConfig): Promise<SmsBalance>;
  validate(config: SmsProviderConfig): Promise<{ ok: boolean; status: string; message?: string; balance?: SmsBalance }>;
}

function requireValue(config: SmsProviderConfig, field: string): string | null {
  const value = config[field];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseBalance(raw: unknown): { currency: string | null; amount: number | null } {
  const match = String(raw ?? '').trim().match(/^([A-Za-z]{3})?\s*([\d,]+(?:\.\d+)?)/);
  return match ? { currency: (match[1] || '').toUpperCase() || null, amount: Number(match[2].replace(/,/g, '')) } : { currency: null, amount: null };
}

const africasTalking: SmsProviderAdapter = {
  type: 'africas_talking',
  displayName: "Africa's Talking",
  requiredFields: ['username', 'apiKey'],
  async send(phone, message, config) {
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return { success: false, error: 'Invalid phone number format' };
    return sendAfricasTalkingSMS(normalized, message, undefined, requireValue(config, 'senderId') || undefined, {
      username: requireValue(config, 'username'),
      apiKey: requireValue(config, 'apiKey'),
    });
  },
  async getBalance(config) {
    const username = requireValue(config, 'username');
    const apiKey = requireValue(config, 'apiKey');
    if (!username || !apiKey) return { supported: true, ok: false, amount: null, currency: null, units: null, error: 'Username and API key are required' };
    try {
      const host = username === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
      const response = await fetch(`${host}/version1/user?username=${encodeURIComponent(username)}`, { headers: { apiKey, Accept: 'application/json' } });
      if (!response.ok) return { supported: true, ok: false, amount: null, currency: null, units: null, error: `Provider HTTP ${response.status}` };
      const body = await response.json();
      const parsed = parseBalance(body?.UserData?.balance);
      if (parsed.amount == null) return { supported: true, ok: false, amount: null, currency: parsed.currency, units: null, error: 'Provider returned an unreadable balance' };
      return { supported: true, ok: true, amount: parsed.amount, currency: parsed.currency, units: null };
    } catch (error: any) {
      return { supported: true, ok: false, amount: null, currency: null, units: null, error: error?.message || 'Balance request failed' };
    }
  },
  async validate(config) {
    const missing = ['username', 'apiKey'].filter((field) => !requireValue(config, field));
    if (missing.length) return { ok: false, status: 'configuration_incomplete', message: `Missing: ${missing.join(', ')}` };
    const balance = await this.getBalance(config);
    return balance.ok ? { ok: true, status: 'connected', balance } : { ok: false, status: 'authentication_failed', message: balance.error, balance };
  },
};

const yoola: SmsProviderAdapter = {
  type: 'yoola',
  displayName: 'Yoola SMS',
  requiredFields: ['apiKey'],
  async send(phone, message, config) {
    const apiKey = requireValue(config, 'apiKey');
    if (!apiKey) return { success: false, error: 'Yoola API key is required' };
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return { success: false, error: 'Invalid phone number format' };
    try {
      const response = await fetch(`${requireValue(config, 'baseUrl') || 'https://yoolasms.com/api/v1/send'}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey, phone: normalized.replace(/^\+/, ''), message }),
      });
      const body = await response.json().catch(() => ({}));
      const recipient = body?.per_recipient?.[0];
      if (!response.ok || body?.status !== 'success' || recipient?.status !== 'Success') {
        return { success: false, status: body?.status || `HTTP ${response.status}`, error: body?.message || `Provider HTTP ${response.status}`, details: body, refused: response.status < 500 && !!body?.status && !recipient };
      }
      return { success: true, status: recipient.status, messageId: String(body.message_id ?? recipient.reference ?? ''), cost: recipient.cost || body.amount_charged, phone: normalized, details: body };
    } catch (error: any) {
      return { success: false, error: error?.message || 'Yoola request failed', refused: neverArrived(error) };
    }
  },
  async getBalance() {
    return { supported: false, ok: false, amount: null, currency: null, units: null, error: 'Yoola balance endpoint is not configured; send responses expose balance only after sending' };
  },
  async validate(config) {
    const apiKey = requireValue(config, 'apiKey');
    if (!apiKey) return { ok: false, status: 'configuration_incomplete', message: 'Missing: apiKey' };
    return { ok: true, status: 'configured', message: 'Credentials are present; use a controlled test SMS to verify provider acceptance' };
  },
};

/** Normalise a configured UgaText base URL to the `/v1` API root. Accepts what the
 *  UgaText dashboard shows ("https://www.ugatext.com/api", "https://api.ugatext.com")
 *  as well as full ".../v1" URLs. */
export function normalizeUgaTextBaseUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, '');
  return /\/v1$/.test(url) ? url : `${url}/v1`;
}

function ugaTextBaseUrls(config: SmsProviderConfig): string[] {
  const configured = requireValue(config, 'baseUrl');
  return [...new Set([...(configured ? [normalizeUgaTextBaseUrl(configured)] : []), ...UGATEXT_FALLBACK_BASE_URLS])];
}

/** UgaText accepts `Authorization: Bearer <API_KEY>` (the delivery-proven path) or the
 *  Client-ID + Client-Secret header pair. Prefer the API key; use the client pair when
 *  only that is configured. Values are trimmed and stripped of wrapping quotes — UgaText's
 *  own troubleshooter lists hidden spaces/quotes as a top cause of 401s. */
function ugaTextAuthHeaders(config: SmsProviderConfig): Record<string, string> | null {
  const clean = (field: string) => requireValue(config, field)?.replace(/^["']|["']$/g, '').trim() || null;
  const apiKey = clean('apiKey');
  const clientId = clean('clientId');
  const clientSecret = clean('clientSecret');
  if (apiKey) return { Authorization: `Bearer ${apiKey}` };
  if (clientId && clientSecret) return { 'Client-ID': clientId, 'Client-Secret': clientSecret };
  return null;
}

/** The OTHER way to present the same credentials, when both are configured: the Client-ID +
 *  Client-Secret pair if the Bearer key is the primary. Null when there is no second way.
 *
 *  Why it exists: UgaText has repeatedly answered 401 "Invalid or revoked API key" for a key
 *  that was valid before and valid again later with no change on our side (2026-10-10, -11 and
 *  -13; on the 13th sends recovered four minutes BEFORE the key was re-saved in Control Center).
 *  Trying the second presentation costs one request, only ever after a 401/403. */
function ugaTextAlternateAuthHeaders(config: SmsProviderConfig): Record<string, string> | null {
  const clean = (field: string) => requireValue(config, field)?.replace(/^["']|["']$/g, '').trim() || null;
  const clientId = clean('clientId');
  const clientSecret = clean('clientSecret');
  if (clean('apiKey') && clientId && clientSecret) return { 'Client-ID': clientId, 'Client-Secret': clientSecret };
  return null;
}

const isAuthRejection = (status: number) => status === 401 || status === 403;

export interface ProviderKeyCheck { ok: boolean; httpStatus: number | null; message: string | null; requestId: string | null; via: 'primary' | 'alternate' | null }

/** Ask UgaText whether it currently accepts our key (GET /auth/verify — sends nothing, costs nothing). */
export async function checkUgaTextKey(config: SmsProviderConfig): Promise<ProviderKeyCheck> {
  const auth = ugaTextAuthHeaders(config);
  if (!auth) return { ok: false, httpStatus: null, message: 'No UgaText credentials configured', requestId: null, via: null };
  const ask = async (headers: Record<string, string>) => {
    const response = await ugaTextFetch(config, '/auth/verify', { headers: { ...headers, Accept: 'application/json' } });
    const body = (await response.json().catch(() => ({}))) as any;
    return { response, body };
  };
  try {
    let via: 'primary' | 'alternate' = 'primary';
    let { response, body } = await ask(auth);
    const alternate = ugaTextAlternateAuthHeaders(config);
    if (isAuthRejection(response.status) && alternate) { via = 'alternate'; ({ response, body } = await ask(alternate)); }
    const ok = response.ok && body?.authenticated !== false && body?.success !== false;
    return { ok, httpStatus: response.status, message: ok ? null : String(body?.error?.message || body?.message || body?.error || `HTTP ${response.status}`).slice(0, 200), requestId: response.headers.get('x-request-id'), via };
  } catch (error: any) {
    // The gateway could not be reached at all: that is not a verdict on the key.
    return { ok: false, httpStatus: null, message: `Unreachable: ${error?.message || 'network error'}`.slice(0, 200), requestId: null, via: null };
  }
}

/** fetch against each candidate base URL, moving on ONLY when a host is unreachable
 *  (DNS/connection error). Any HTTP response — including 4xx — is final, so a send is
 *  never duplicated across hosts. */
async function ugaTextFetch(config: SmsProviderConfig, path: string, init: RequestInit): Promise<Response> {
  let lastError: unknown = null;
  for (const base of ugaTextBaseUrls(config)) {
    try { return await fetch(`${base}${path}`, init); }
    catch (error) { lastError = error; }
  }
  throw lastError ?? new Error('UgaText gateway unreachable');
}

function ugaTextErrorText(body: any): string {
  return [body?.code, body?.error?.code, body?.message, typeof body?.error === 'string' ? body.error : body?.error?.message].filter(Boolean).join(' ');
}

function ugaTextError(body: any, httpStatus: number): string {
  const message = body?.error?.message || body?.message || (typeof body?.error === 'string' ? body.error : null) || `Provider HTTP ${httpStatus}`;
  const code = body?.code || body?.error?.code;
  // Not "update the key": UgaText has refused a key that was valid before and after, with no
  // change on our side. Say what DRAIS does about it, and what to check if it does not clear.
  const hint = httpStatus === 401 || httpStatus === 403
    ? " — UgaText is refusing DRAIS's key. Messages are held and retried automatically. If this does not clear, check that the key is still Active in the UgaText dashboard"
    : '';
  return `${message}${code ? ` [${code}]` : ''}${hint}`;
}

const UGATEXT_ACCEPTED = ['queued', 'accepted', 'success', 'sent', 'delivered', 'scheduled'];

const ugaText: SmsProviderAdapter = {
  type: 'ugatext',
  displayName: 'UgaText',
  // apiKey, or clientId + clientSecret — validate() accepts either.
  requiredFields: ['apiKey'],
  // UgaText allows 60 requests/min per account; keep 10 back for tests, broadcasts and single sends.
  defaultRateLimitPerMinute: 50,
  async send(phone, message, config) {
    const auth = ugaTextAuthHeaders(config);
    if (!auth) return { success: false, error: 'UgaText API key (or Client ID + Client Secret) is required' };
    const normalized = normalizePhoneNumber(phone);
    if (!normalized) return { success: false, error: 'Invalid phone number format' };
    // Sender ID is optional at every level: the school's own sender ID (merged into
    // config.senderId by the router), else the provider's configured one, else
    // UgaText's account default.
    const requestedSender = requireValue(config, 'senderId') || UGATEXT_DEFAULT_SENDER_ID;
    // A fresh Idempotency-Key per attempt, as before: a retry only ever follows a response that
    // says the message was NOT accepted (key refused, sender refused), so there is nothing to
    // de-duplicate, and reusing the key could make UgaText replay the earlier refusal.
    let authUsed = auth;
    let usedAlternateAuth = false;
    const post = async (senderId: string) => {
      const response = await ugaTextFetch(config, '/messages', {
        method: 'POST',
        headers: { ...authUsed, 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ to: normalized.replace(/^\+/, ''), senderId, message }),
      });
      return { response, body: (await response.json().catch(() => ({}))) as any };
    };
    try {
      let senderUsed = requestedSender;
      let { response, body } = await post(senderUsed);
      // Key refused: try the same credentials presented the other way before giving up.
      const alternate = ugaTextAlternateAuthHeaders(config);
      if (isAuthRejection(response.status) && alternate) {
        authUsed = alternate; usedAlternateAuth = true;
        ({ response, body } = await post(senderUsed));
      }
      // A school's custom sender ID may be registered with another provider but not on
      // UgaText. A rejected send is not delivered, so retrying once with the account
      // default keeps the school's messages flowing instead of failing every send.
      const senderRejected = !response.ok && response.status !== 401 && response.status !== 403 && /sender/i.test(ugaTextErrorText(body));
      if (senderRejected && senderUsed !== UGATEXT_DEFAULT_SENDER_ID) {
        senderUsed = UGATEXT_DEFAULT_SENDER_ID;
        ({ response, body } = await post(senderUsed));
      }
      const status = String(body?.status || '').toLowerCase();
      const accepted = response.ok && body?.success !== false && UGATEXT_ACCEPTED.includes(status);
      if (!accepted) {
        // A request-rate refusal says nothing about this message; flag it so the caller can wait
        // and retry instead of treating it as a failed send.
        const limited = response.status === 429 || /rate.?limit/i.test(ugaTextErrorText(body));
        const hinted = Number(response.headers.get('retry-after')) || Number((ugaTextErrorText(body).match(/again in (\d+)\s*s/i) || [])[1]);
        // A refused key is likewise not a verdict on this message. UgaText has refused a valid
        // key for a while and then accepted it again, so the caller holds the message and
        // retries later instead of failing it. The request id is kept as evidence for support.
        const authRejected = isAuthRejection(response.status);
        return {
          success: false, status: `HTTP ${response.status}`, error: ugaTextError(body, response.status), details: body,
          refused: response.status >= 400 && response.status < 500 && !/recipient|phone|number|opt.?out|block/i.test(ugaTextErrorText(body)),
          requestId: response.headers.get('x-request-id') || undefined,
          ...(limited ? { rateLimited: true, retryAfterSeconds: Number.isFinite(hinted) && hinted > 0 ? hinted : undefined } : {}),
          ...(authRejected ? { authRejected: true, triedAlternateAuth: usedAlternateAuth } : {}),
        };
      }
      const messageId = body?.message_id ?? body?.messageId ?? body?.id ?? body?.data?.message_id ?? body?.data?.id ?? null;
      const cost = body?.cost_ugx ?? body?.estimated_cost;
      return {
        success: true,
        status: body?.status || 'Accepted',
        messageId: messageId == null ? undefined : String(messageId),
        cost: cost == null ? undefined : `${body?.currency || 'UGX'} ${cost}`,
        phone: normalized,
        details: { ...body, sender_id_requested: requestedSender, sender_id_used: senderUsed, auth_alternate_used: usedAlternateAuth },
      };
    } catch (error: any) {
      return { success: false, error: error?.message || 'UgaText request failed', refused: neverArrived(error) };
    }
  },
  async getBalance(config) {
    const auth = ugaTextAuthHeaders(config);
    if (!auth) return { supported: true, ok: false, amount: null, currency: null, units: null, error: 'UgaText API key (or Client ID + Client Secret) is required' };
    try {
      const response = await ugaTextFetch(config, '/account/balance', { headers: { ...auth, Accept: 'application/json' } });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || body?.success === false) return { supported: true, ok: false, amount: null, currency: null, units: null, error: ugaTextError(body, response.status) };
      const units = body?.sms_balance_units ?? body?.sms_units_remaining ?? body?.estimated_messages ?? body?.estimated_sms_units;
      return { supported: true, ok: true, amount: Number(body?.balance_ugx ?? body?.balance ?? 0), currency: body?.currency || 'UGX', units: units == null ? null : Number(units) };
    } catch (error: any) {
      return { supported: true, ok: false, amount: null, currency: null, units: null, error: error?.message || 'Balance request failed' };
    }
  },
  async validate(config) {
    if (!ugaTextAuthHeaders(config)) return { ok: false, status: 'configuration_incomplete', message: 'Missing: apiKey (or clientId + clientSecret)' };
    const balance = await this.getBalance(config);
    return balance.ok ? { ok: true, status: 'connected', balance } : { ok: false, status: 'authentication_failed', message: balance.error || 'Provider validation failed', balance };
  },
};

/** UgaText delivery status for a message ID returned by send(): queued | sent | delivered | failed | rejected. */
export async function getUgaTextMessageStatus(messageId: string, config: SmsProviderConfig): Promise<{ ok: boolean; status: string | null; deliveredAt: string | null; failureReason: string | null; error?: string }> {
  const auth = ugaTextAuthHeaders(config);
  if (!auth) return { ok: false, status: null, deliveredAt: null, failureReason: null, error: 'UgaText credentials missing' };
  try {
    const response = await ugaTextFetch(config, `/messages/${encodeURIComponent(messageId)}`, { headers: { ...auth, Accept: 'application/json' } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, status: null, deliveredAt: null, failureReason: null, error: ugaTextError(body, response.status) };
    return { ok: true, status: body?.status ?? null, deliveredAt: body?.delivered_at ?? null, failureReason: body?.failure_reason ?? null };
  } catch (error: any) {
    return { ok: false, status: null, deliveredAt: null, failureReason: null, error: error?.message || 'Status request failed' };
  }
}

export const SMS_PROVIDER_ADAPTERS: Record<SmsProviderType, SmsProviderAdapter> = {
  africas_talking: africasTalking,
  yoola,
  ugatext: ugaText,
  egosms: egoSms,
};

const encryptionKey = () => {
  const configured = process.env.SMS_PROVIDER_ENCRYPTION_KEY || process.env.DEVICE_ENCRYPTION_KEY || process.env.ENCRYPTION_KEY;
  if (!configured && process.env.NODE_ENV === 'production') throw new Error('SMS_PROVIDER_ENCRYPTION_KEY is required in production');
  return createHash('sha256').update(configured || 'drais-development-provider-key').digest();
};

/** The secret part of a delivery report address, for providers that do not sign their reports. */
export const providerWebhookToken = (type: SmsProviderType): string => createHmac('sha256', encryptionKey()).update(`sms-webhook:${type}`).digest('hex').slice(0, 40);

export function encryptProviderConfig(config: SmsProviderConfig): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${encrypted.toString('base64')}`;
}

export function decryptProviderConfig(value: string): SmsProviderConfig {
  const [ivHex, tagHex, body] = value.split('.');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(body, 'base64')), decipher.final()]).toString('utf8')) as SmsProviderConfig;
}

export function fingerprintProviderConfig(config: SmsProviderConfig): string {
  return createHash('sha256').update(JSON.stringify(Object.keys(config).sort().reduce((out, key) => ({ ...out, [key]: config[key] ? 'set' : null }), {} as Record<string, string | null>))).digest('hex');
}

export async function sendWithAdapter(type: SmsProviderType, phone: string, message: string, config: SmsProviderConfig): Promise<SMSResponse> {
  return SMS_PROVIDER_ADAPTERS[type].send(phone, message, config);
}

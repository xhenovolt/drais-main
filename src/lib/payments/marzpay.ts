/**
 * MarzPay (https://wallet.wearemarz.com): mobile money and card collections, payouts. Server-side only.
 *
 * Credentials are read from the environment at call time (never bundled, never returned to a browser):
 *   MARZPAY_API_KEY, MARZPAY_API_SECRET   -> HTTP Basic auth (base64 "key:secret")
 *   MARZPAY_BASE_URL                      -> default https://wallet.wearemarz.com/api/v1
 *   MARZPAY_WEBHOOK_SECRET                -> optional webhook signing secret (defence in depth)
 *
 * Endpoints used (per MarzPay docs):
 *   POST {base}/collect-money            start a mobile-money collection (customer gets a USSD/app prompt)
 *   GET  {base}/collect-money/{uuid}     authoritative status of a collection
 *   GET  {base}/collect-money/services   available services (used only to verify credentials; moves no money)
 *   GET  {base}/transactions             recent transactions (finds a payment whose start got no answer)
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { parseSignatureHeader } from '@/lib/sms/topup-math';
import { startOutcome } from '@/lib/payments/rules';

const DEFAULT_BASE = 'https://wallet.wearemarz.com/api/v1';

export function marzConfig(): { key: string; secret: string; base: string; webhookSecret: string | null } | null {
  const key = process.env.MARZPAY_API_KEY?.trim();
  const secret = process.env.MARZPAY_API_SECRET?.trim();
  if (!key || !secret) return null;
  return {
    key, secret,
    base: (process.env.MARZPAY_BASE_URL?.trim() || DEFAULT_BASE).replace(/\/+$/, ''),
    webhookSecret: process.env.MARZPAY_WEBHOOK_SECRET?.trim() || null,
  };
}

export const marzConfigured = (): boolean => marzConfig() !== null;

const authHeader = (c: NonNullable<ReturnType<typeof marzConfig>>) => `Basic ${Buffer.from(`${c.key}:${c.secret}`).toString('base64')}`;

export interface MarzTransaction {
  uuid: string | null;
  reference: string | null;
  status: string | null;
  mode: string | null;
  currency: string | null;
  amountRaw: number | null;
  provider: string | null;
  raw: unknown;
}

/** Tolerant reader: MarzPay nests the same fields under data.transaction / data.collection (create + get) or transaction / collection (webhook). */
export function readTransaction(body: any): MarzTransaction {
  const root = body?.data ?? body ?? {};
  const t = root.transaction ?? {};
  const c = root.collection ?? {};
  const amount = c.amount ?? t.amount ?? {};
  const raw = amount?.raw ?? amount?.value ?? null;
  return {
    uuid: t.uuid ?? null,
    reference: t.reference ?? null,
    status: t.status ?? c.status ?? null,
    mode: c.mode ?? t.mode ?? null,
    currency: amount?.currency ?? null,
    amountRaw: raw == null ? null : Number(raw),
    provider: c.provider ?? t.provider ?? null,
    raw: undefined,
  };
}

async function call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any }> {
  const c = marzConfig();
  if (!c) return { ok: false, status: 0, json: { message: 'MarzPay is not configured' } };
  try {
    const res = await fetch(`${c.base}${path}`, {
      method,
      headers: { Authorization: authHeader(c), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  } catch (e: any) {
    return { ok: false, status: 0, json: { message: e?.name === 'TimeoutError' ? 'MarzPay did not answer in time' : (e?.message || 'Network error') } };
  }
}

export interface CollectInput { amountUgx: number; phone: string; reference: string; description: string; callbackUrl?: string | null; metadata?: Array<Record<string, string>> }

/**
 * MarzPay accepts each metadata entry as exactly ONE field name (plus an optional isPII flag), so
 * `[{a:'1'},{b:'2'}]` is valid and `[{a:'1',b:'2'}]` is refused. Flatten any multi-field object to that shape.
 */
export function marzMetadata(entries?: Array<Record<string, string>>): Array<Record<string, string>> {
  const out: Array<Record<string, string>> = [];
  for (const e of entries ?? []) for (const [k, v] of Object.entries(e)) if (k && k !== 'isPII') out.push({ [k]: String(v) });
  return out.slice(0, 10);
}

export async function collectMoney(i: CollectInput): Promise<{ outcome: 'started' | 'refused' | 'unknown'; tx: MarzTransaction | null; error?: string }> {
  const base = {
    amount: i.amountUgx, country: 'UG', reference: i.reference, phone_number: i.phone,
    description: i.description.slice(0, 255),
    ...(i.callbackUrl ? { callback_url: i.callbackUrl.slice(0, 255) } : {}),
  };
  const metadata = marzMetadata(i.metadata);
  let r = await call('POST', '/collect-money', metadata.length ? { ...base, metadata } : base);
  // Metadata is only a convenience label (payments are matched by reference / provider id). If MarzPay refuses it
  // with a validation error, no prompt was sent, so it is safe to try once more without it rather than fail the payment.
  if (!r.ok && metadata.length && r.status >= 400 && r.status < 500 && /metadata/i.test(JSON.stringify(r.json ?? {}))) {
    r = await call('POST', '/collect-money', base);
  }
  const tx = r.ok ? readTransaction(r.json) : null;
  const outcome = startOutcome({ ok: r.ok, status: r.status, bodyStatus: r.json?.status, errorCode: r.json?.error_code, uuid: tx?.uuid });
  if (outcome === 'started') return { outcome, tx };
  return { outcome, tx: null, error: String(r.json?.message || r.json?.error || `MarzPay returned HTTP ${r.status}`).slice(0, 240) };
}

/**
 * Start a card payment. MarzPay answers with its own page (`redirect_url`) where the payer types the card; its callback_url
 * is only where the browser returns to. Without that page nobody can pay, so any answer lacking it is a failed start.
 */
export async function collectByCard(i: { amountUgx: number; reference: string; description: string; returnUrl: string }): Promise<{ ok: true; tx: MarzTransaction; payUrl: string } | { ok: false; tx: MarzTransaction | null; error: string }> {
  const r = await call('POST', '/collect-money', {
    amount: i.amountUgx, method: 'card', country: 'UG', currency: 'UGX', reference: i.reference, description: i.description.slice(0, 255), callback_url: i.returnUrl.slice(0, 255),
  });
  const tx = r.ok ? readTransaction(r.json) : null;
  const payUrl = payPage(r.json?.data?.redirect_url);
  if (r.ok && r.json?.status !== 'error' && tx && payUrl) return { ok: true, tx, payUrl };
  return { ok: false, tx, error: String((!r.ok || r.json?.status === 'error') && r.json?.message || 'MarzPay did not open a card page. Try again.').slice(0, 240) };
}

/** The payer is sent there, so nothing but a plain https address is accepted. */
export function payPage(url: unknown): string | null {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1' && process.env.NODE_ENV !== 'production') ? String(url) : null;
  } catch { return null; }
}

/** The MarzPay id of a collection we started but got no answer about, looked up by our own reference. Read-only. */
export async function findCollectionId(reference: string): Promise<string | null> {
  const r = await call('GET', `/transactions?type=collection&reference=${encodeURIComponent(reference)}`);
  const list = r.ok ? (r.json?.data?.transactions ?? r.json?.transactions) : null;
  if (!Array.isArray(list)) return null;
  const hit = list.find((t: any) => t?.reference === reference && (t?.type == null || t.type === 'collection'));
  return typeof hit?.uuid === 'string' ? hit.uuid : null;
}

export async function getCollection(uuid: string): Promise<{ ok: boolean; tx: MarzTransaction | null; error?: string }> {
  if (!/^[0-9a-fA-F-]{20,64}$/.test(uuid)) return { ok: false, tx: null, error: 'Invalid transaction id' };
  const r = await call('GET', `/collect-money/${encodeURIComponent(uuid)}`);
  if (!r.ok) return { ok: false, tx: null, error: String(r.json?.message || `MarzPay returned HTTP ${r.status}`).slice(0, 240) };
  return { ok: true, tx: readTransaction(r.json) };
}

/** Credential check that moves no money. */
export async function verifyCredentials(): Promise<{ ok: boolean; message: string }> {
  if (!marzConfigured()) return { ok: false, message: 'MARZPAY_API_KEY / MARZPAY_API_SECRET are not set' };
  const r = await call('GET', '/collect-money/services');
  if (r.ok) return { ok: true, message: 'MarzPay accepted the credentials' };
  if (r.status === 401 || r.status === 403) return { ok: false, message: `MarzPay rejected the credentials (HTTP ${r.status})` };
  return { ok: false, message: String(r.json?.message || `MarzPay returned HTTP ${r.status}`).slice(0, 200) };
}

/**
 * Verify X-MarzPay-Signature (`t=<ts>,v1=<hex>` = HMAC-SHA256(secret, `${ts}.${rawBody}`)) with a 5-minute window
 * and constant-time comparison. Returns 'unsigned' when no header is present so the caller can decide.
 */
export function verifyWebhookSignature(rawBody: string, header: string | null, secret: string, nowMs = Date.now(), timestampHeader?: string | null): 'valid' | 'invalid' | 'unsigned' {
  if (!header) return 'unsigned';
  const sig = parseSignatureHeader(header, timestampHeader);
  if (!sig) return 'invalid';
  const sentAt = /^\d+$/.test(sig.t) ? Number(sig.t) * (sig.t.length > 11 ? 1 : 1000) : Date.parse(sig.t);
  if (!(Math.abs(nowMs - sentAt) <= 300_000)) return 'invalid';
  const expected = createHmac('sha256', secret).update(`${sig.t}.${rawBody}`).digest('hex');
  const a = Buffer.from(expected); const b = Buffer.from(sig.v1);
  return a.length === b.length && timingSafeEqual(a, b) ? 'valid' : 'invalid';
}

/* ── money out: balance and payouts (Control Center > Balance & Withdrawals) ── */

const money = (m: any): number | null => (m?.raw == null || !Number.isFinite(Number(m.raw)) ? null : Number(m.raw));
const failure = (r: { status: number; json: any }): string =>
  r.status === 403 && r.json?.error_code !== 'ACCOUNT_FROZEN'
    ? "MarzPay refused this server. Add the server's IP address to the API whitelist in the MarzPay dashboard."
    : String(r.json?.message || `MarzPay returned HTTP ${r.status}`).slice(0, 240);

export interface MarzBalance {
  availableUgx: number; totalUgx: number | null; cardUgx: number | null; cardHeldUgx: number | null;
  frozen: boolean; freezeReason: string | null; mode: string | null; updatedAt: string | null;
}
export async function getBalance(): Promise<{ ok: true; balance: MarzBalance } | { ok: false; error: string }> {
  const r = await call('GET', '/balance');
  const a = r.json?.data?.account;
  const available = money(a?.available_balance);
  if (!r.ok || !a) return { ok: false, error: failure(r) };
  if (available == null || a.available_balance.currency !== 'UGX') return { ok: false, error: 'MarzPay did not report a UGX balance' };
  return { ok: true, balance: {
    availableUgx: available, totalUgx: money(a.total_balance), cardUgx: money(a.card_balance),
    cardHeldUgx: a.card_balance?.held == null ? null : Number(a.card_balance.held),
    frozen: a.status?.is_frozen === true, freezeReason: a.status?.freeze_reason ?? null, mode: a.status?.mode ?? null,
    updatedAt: r.json?.data?.metadata?.last_updated ?? null,
  } };
}

export interface MarzListRow { uuid: string; reference: string | null; type: string | null; status: string | null; amountUgx: number | null; chargeUgx: number | null; provider: string | null; description: string | null; createdAt: string | null }
export async function listMarzTransactions(perPage = 20): Promise<{ ok: true; rows: MarzListRow[]; balanceUgx: number | null } | { ok: false; error: string }> {
  const r = await call('GET', `/transactions?per_page=${perPage}`);
  const list = r.json?.data?.transactions ?? r.json?.transactions;
  if (!r.ok || !Array.isArray(list)) return { ok: false, error: failure(r) };
  const held = r.json?.data?.account?.current_balance;
  return { ok: true, balanceUgx: held?.currency === 'UGX' ? money(held) : null, rows: list.map((t: any) => ({
    uuid: String(t.uuid), reference: t.reference ?? null, type: t.type ?? null, status: t.status ?? null, amountUgx: money(t.amount), chargeUgx: money(t.charge),
    provider: t.provider ?? null, description: t.description ?? null, createdAt: t.created_at ?? null,
  })) };
}

/** What MarzPay will charge for sending this amount to this number. Moves nothing. */
export async function payoutCharge(amountUgx: number, phone: string): Promise<{ ok: true; chargeUgx: number } | { ok: false; error: string }> {
  const r = await call('GET', `/send-money/charges?amount=${amountUgx}&country=UG&phone_number=${encodeURIComponent(phone)}`);
  const charge = money(r.json?.data?.charge);
  return r.ok && charge != null ? { ok: true, chargeUgx: Math.ceil(charge) } : { ok: false, error: failure(r) };
}

export interface MarzPayout { uuid: string | null; refs: string[]; status: string | null; mode: string | null; amountRaw: number | null; currency: string | null; chargeUgx: number | null }
/**
 * Payouts nest the details under withdrawal, disbursement or send_money. In callbacks our reference is in
 * provider_reference and `reference` is MarzPay's own; in other replies it is the other way round. So keep both.
 */
export function readPayout(body: any): MarzPayout {
  const root = body?.data ?? body ?? {};
  const t = root.transaction ?? {};
  const d = root.withdrawal ?? root.disbursement ?? root.send_money ?? {};
  const amount = d.amount ?? t.amount;
  return {
    uuid: t.uuid ?? null, refs: [t.reference, t.provider_reference].filter((x): x is string => typeof x === 'string'),
    status: t.status ?? d.status ?? null, mode: d.mode ?? t.mode ?? null, amountRaw: money(amount), currency: amount?.currency ?? null, chargeUgx: money(d.charge ?? t.charge),
  };
}

export async function sendMoney(i: { amountUgx: number; phone: string; reference: string; description: string; callbackUrl: string | null }): Promise<{ outcome: 'started' | 'refused' | 'unknown'; uuid: string | null; sandbox?: boolean; error?: string }> {
  const r = await call('POST', '/send-money', {
    amount: i.amountUgx, phone_number: i.phone, country: 'UG', reference: i.reference, description: i.description.slice(0, 255),
    ...(i.callbackUrl ? { callback_url: i.callbackUrl.slice(0, 255) } : {}),
  });
  const payout = r.ok ? readPayout(r.json) : null;
  const uuid = payout?.uuid ?? null;
  const outcome = startOutcome({ ok: r.ok, status: r.status, bodyStatus: r.json?.status, errorCode: r.json?.error_code, uuid });
  return outcome === 'started' ? { outcome, uuid, sandbox: payout?.status === 'sandbox' || payout?.mode === 'sandbox' } : { outcome, uuid: null, error: failure(r) };
}

export async function getPayout(uuid: string): Promise<MarzPayout | null> {
  if (!/^[0-9a-fA-F-]{20,64}$/.test(uuid)) return null;
  const r = await call('GET', `/send-money/${encodeURIComponent(uuid)}`);
  return r.ok ? readPayout(r.json) : null;
}

/** The MarzPay id of a payout we sent but got no answer about. Finding nothing does not prove it was not sent. */
export async function findPayoutId(reference: string): Promise<string | null> {
  const r = await call('GET', `/transactions?type=withdrawal&reference=${encodeURIComponent(reference)}`);
  const list = r.ok ? (r.json?.data?.transactions ?? r.json?.transactions) : null;
  const hit = Array.isArray(list) ? list.find((t: any) => t?.reference === reference || t?.provider_reference === reference) : null;
  return typeof hit?.uuid === 'string' ? hit.uuid : null;
}

/* ── bank transfers ───────────────────────────────────────────────────── */

export async function listBanks(): Promise<{ ok: true; banks: string[] } | { ok: false; error: string }> {
  const r = await call('GET', '/bank-transfer/banks');
  const list = r.json?.data?.banks;
  return r.ok && Array.isArray(list) ? { ok: true, banks: list.map((b: any) => String(b?.name ?? '')).filter(Boolean).sort() } : { ok: false, error: failure(r) };
}

/** Who owns this bank account, according to the bank. Moves nothing. */
export async function checkBankAccount(bankName: string, accountNumber: string): Promise<{ ok: true; accountName: string } | { ok: false; error: string }> {
  const r = await call('POST', '/bank-transfer/validate', { bank_name: bankName, account_number: accountNumber });
  const d = r.json?.data;
  if (r.ok && r.json?.status === 'success' && d?.valid === true && d.account_name) return { ok: true, accountName: String(d.account_name).trim().slice(0, 120) };
  return { ok: false, error: r.ok ? 'The bank does not recognise this account' : failure(r) };
}

/**
 * MarzPay takes no reference of ours for a bank transfer and gives its own back. Ours is in the description, which is
 * how a transfer whose reply was lost is found again.
 */
export function readBankTransfer(body: any): MarzPayout {
  const root = body?.data ?? body ?? {};
  const t = root.bank_transfer ?? root.transfer ?? root;
  return {
    uuid: t.reference ?? t.transaction_uuid ?? null, refs: String(t.description ?? '').match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi) ?? [],
    status: t.status ?? null, mode: t.mode ?? null, amountRaw: money(t.amount), currency: t.amount?.currency ?? null, chargeUgx: money(t.charge_amount),
  };
}

export async function sendToBank(i: { amountUgx: number; bankName: string; accountNumber: string; accountName: string; reference: string }): Promise<{ outcome: 'started' | 'refused' | 'unknown'; payout: MarzPayout | null; error?: string }> {
  const r = await call('POST', '/bank-transfer', {
    amount: i.amountUgx, description: `DRAIS withdrawal ${i.reference}`, bank_name: i.bankName, bank_account_number: i.accountNumber, bank_account_name: i.accountName, wallet_source: 'main',
  });
  const payout = r.ok ? readBankTransfer(r.json) : null;
  const outcome = startOutcome({ ok: r.ok, status: r.status, bodyStatus: r.json?.status, errorCode: r.json?.error_code, uuid: payout?.uuid });
  if (outcome === 'started') return { outcome, payout };
  return { outcome, payout: null, error: r.json?.error_code === 'PROCESSING_TRANSFER_EXISTS' ? 'MarzPay is still sending another bank transfer. Try again when it has finished.' : failure(r) };
}

export async function getBankTransfer(uuid: string): Promise<MarzPayout | null> {
  if (!/^[0-9a-fA-F-]{20,64}$/.test(uuid)) return null;
  const r = await call('GET', `/bank-transfer/${encodeURIComponent(uuid)}`);
  return r.ok ? readBankTransfer(r.json) : null;
}

/** The MarzPay id of a bank transfer whose reply was lost. Finding nothing does not prove it was not sent. */
export async function findBankTransferId(reference: string): Promise<string | null> {
  const r = await call('GET', '/transactions?per_page=100');
  const list = r.ok ? (r.json?.data?.transactions ?? r.json?.transactions) : null;
  const hit = Array.isArray(list) ? list.find((t: any) => String(t?.description ?? '').includes(reference)) : null;
  return typeof hit?.uuid === 'string' ? hit.uuid : null;
}

/* ── bills, airtime and data ──────────────────────────────────────────── */
/*
 * Documented: the paths, what to send, and the reply of a payment. NOT documented: the layout of the area, package and
 * bundle lists and of an account check. Those are read by field name wherever it stands, and an entry without a code or
 * a whole price is left out, so nothing is ever offered at a guessed price.
 */

type Answer<T> = ({ ok: true } & T) | { ok: false; error: string };
const refusedBody = (j: any): boolean => String(j?.status ?? '').toLowerCase() === 'error' || j?.success === false;
/** Amounts come as { raw } or as a plain number. */
const amountOf = (v: any): number | null => {
  const n = v != null && typeof v === 'object' ? v.raw : v;
  return n == null || n === '' || !Number.isFinite(Number(n)) ? null : Number(n);
};
const text = (v: unknown, max: number): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) || null : null);
const networkName = (v: unknown): string | null => /mtn|airtel|lyca/i.exec(typeof v === 'string' ? v : '')?.[0].toLowerCase() ?? null;

/**
 * Every object in a reply, with the network it stands under. A name counts only on an entry that holds a list: a
 * bundle's own name may mention another network ("Airtel to MTN").
 */
function* objects(v: any, network: string | null = null, depth = 0): Generator<{ o: any; network: string | null }> {
  if (v == null || typeof v !== 'object' || depth > 8) return;
  const net = Array.isArray(v) ? network : networkName(v.network) ?? (Object.values(v).some(Array.isArray) ? networkName(v.code) ?? networkName(v.name) : null) ?? network;
  if (!Array.isArray(v)) yield { o: v, network: net };
  for (const [k, x] of Object.entries(v)) yield* objects(x, networkName(k) ?? net, depth + 1);
}
const first = (body: any, keys: string[], max = 160): string | null => {
  for (const { o } of objects(body)) for (const k of keys) { const v = text(o[k], max); if (v) return v; }
  return null;
};

export interface MarzItem { code: string; name: string; priceUgx: number; network: string | null }
export function readItems(body: any, codeKeys: string[], priceKeys: string[]): MarzItem[] {
  const out = new Map<string, MarzItem>();
  for (const { o, network } of objects(body)) {
    const code = codeKeys.map((k) => text(o[k], 80)).find(Boolean);
    const price = priceKeys.map((k) => amountOf(o[k])).find((n) => n != null);
    if (!code || price == null || !Number.isInteger(price) || price <= 0) continue;
    out.set(code, { code, name: text(o.bouquet_name ?? o.product_name ?? o.name ?? o.description, 160) ?? code, priceUgx: price, network });
  }
  return [...out.values()].sort((a, b) => a.priceUgx - b.priceUgx);
}

export interface BillAccount { customerName: string | null; packageCode: string | null; packageName: string | null; packageUgx: number | null }
/** Whose meter, water account or smartcard this is. Moves nothing. */
export async function checkBill(i: { service: string; meter: string; area: string | null }): Promise<Answer<{ account: BillAccount }>> {
  const r = await call('POST', '/bill-payment/verify', { utility_code: i.service, meter_number: i.meter, ...(i.area ? { area: i.area } : {}) });
  if (!r.ok || refusedBody(r.json)) return { ok: false, error: failure(r) };
  const price = Number(first(r.json, ['bouquet_price']) ?? NaN);
  return { ok: true, account: {
    customerName: first(r.json, ['customer_name', 'account_name'], 120), packageCode: first(r.json, ['bouquet_code'], 80), packageName: first(r.json, ['bouquet_name']),
    packageUgx: Number.isInteger(price) && price > 0 ? price : null,
  } };
}

export async function waterAreas(): Promise<Answer<{ areas: string[] }>> {
  const r = await call('GET', '/bill-payment/nwsc/areas');
  const areas = new Set<string>();
  for (const { o } of objects(r.json?.data ?? r.json)) {
    const own = text(o.area ?? o.area_name ?? o.name, 80);
    if (own) areas.add(own);
    for (const v of Object.values(o)) if (Array.isArray(v)) for (const x of v) if (typeof x === 'string' && x.trim()) areas.add(x.trim().slice(0, 80));
  }
  if (Array.isArray(r.json?.data)) for (const x of r.json.data) if (typeof x === 'string' && x.trim()) areas.add(x.trim().slice(0, 80));
  if (!r.ok || refusedBody(r.json)) return { ok: false, error: failure(r) };
  return areas.size ? { ok: true, areas: [...areas].sort() } : { ok: false, error: 'MarzPay sent no list of water areas' };
}

export async function tvPackages(service: 'DSTV' | 'GOTV'): Promise<Answer<{ items: MarzItem[] }>> {
  const r = await call('GET', `/bill-payment/${service.toLowerCase()}/bouquet-codes`);
  if (!r.ok || refusedBody(r.json)) return { ok: false, error: failure(r) };
  const items = readItems(r.json, ['bouquet_code', 'code'], ['bouquet_price', 'price', 'amount']);
  return items.length ? { ok: true, items } : { ok: false, error: 'MarzPay sent no list of packages with prices' };
}

export async function dataBundles(): Promise<Answer<{ items: MarzItem[] }>> {
  const r = await call('GET', '/airtime-data/catalog');
  if (!r.ok || refusedBody(r.json)) return { ok: false, error: failure(r) };
  const items = readItems(r.json, ['product_id'], ['price']); // not `amount`: for data that could be megabytes
  return items.length ? { ok: true, items } : { ok: false, error: 'MarzPay sent no list of data bundles with prices' };
}

/** mtn, airtel or lyca, as MarzPay itself will route it. */
export async function detectNetwork(phone: string): Promise<Answer<{ network: string }>> {
  const r = await call('GET', `/airtime-data/detect-network?msisdn=${encodeURIComponent(phone.replace('+', ''))}`);
  if (!r.ok || refusedBody(r.json)) return { ok: false, error: failure(r) };
  for (const { o } of objects(r.json)) { const n = networkName(o.network) ?? networkName(o.network?.name ?? o.network?.code) ?? networkName(o.provider); if (n) return { ok: true, network: n }; }
  return { ok: false, error: 'MarzPay did not say which network this number is on' };
}

export interface MarzPurchase extends Omit<MarzPayout, 'currency'> { meter: string | null; token: string | null }
/** The reply to a bill or airtime purchase, a look-up of one, or its callback. */
export function readPurchase(body: any): MarzPurchase {
  const root = body?.data ?? body ?? {};
  const t = root.transaction ?? root;
  const d = root.bill_payment ?? root.airtime_data ?? {};
  return {
    uuid: t.uuid ?? null, refs: [t.uuid, t.reference].filter((x): x is string => typeof x === 'string'),
    status: t.status ?? d.status ?? null, mode: d.mode ?? t.mode ?? null, amountRaw: amountOf(t.amount ?? d.amount), chargeUgx: amountOf(d.charge ?? t.charge),
    meter: text(d.meter_number, 40), token: text(d.uedcl_token, 80),
  };
}

const started = (r: { ok: boolean; status: number; json: any }): { outcome: 'started' | 'refused' | 'unknown'; purchase: MarzPurchase | null; error?: string } => {
  const p = r.ok ? readPurchase(r.json) : null;
  const outcome = startOutcome({ ok: r.ok, status: r.status, bodyStatus: r.json?.status, errorCode: r.json?.error_code, uuid: p?.refs[0] });
  return outcome === 'started' ? { outcome, purchase: p } : { outcome, purchase: null, error: failure(r) };
};

export const payBill = async (i: { reference: string; service: string; meter: string; phone: string; amountUgx: number; area: string | null; packageCode: string | null; customerName: string | null; callbackUrl: string | null }) =>
  started(await call('POST', '/bill-payment', {
    reference: i.reference, utility_code: i.service, meter_number: i.meter, phone_number: i.phone, amount: i.amountUgx,
    ...(i.area ? { area: i.area } : {}), ...(i.packageCode ? { bouquet_code: i.packageCode } : {}), ...(i.customerName ? { customer_name: i.customerName } : {}),
    ...(i.callbackUrl ? { callback_url: i.callbackUrl.slice(0, 255) } : {}),
  }));

/** A bundle is billed at its list price: MarzPay refuses an amount with it. */
export const buyAirtime = async (i: { reference: string; phone: string; amountUgx: number; bundleId: string | null }) =>
  started(await call('POST', '/airtime-data', {
    reference: i.reference, msisdn: i.phone.replace('+', ''), ...(i.bundleId ? { purchase_type: 'bundle', bundle_id: i.bundleId } : { purchase_type: 'airtime', amount: i.amountUgx }),
  }));

/** A purchase looked up by our own reference. Null: no answer, or an answer that is not about this purchase. */
export async function getPurchase(kind: 'bill' | 'airtime', reference: string): Promise<MarzPurchase | null> {
  const r = await call('GET', `/${kind === 'bill' ? 'bill-payment' : 'airtime-data'}/${encodeURIComponent(reference)}`);
  const p = r.ok && !refusedBody(r.json) ? readPurchase(r.json) : null;
  return p?.refs.some((x) => x.toLowerCase() === reference.toLowerCase()) ? p : null;
}

/* ── phone numbers ────────────────────────────────────────────────────── */

/**
 * The name a Ugandan number is registered to. MarzPay charges for each question. `unavailable`: it could not be asked
 * (not subscribed, server not on the whitelist, service down); `unknown`: asked, and the number is not registered.
 */
export async function checkPhone(phone: string): Promise<{ result: 'found'; name: string } | { result: 'unknown' | 'unavailable'; error: string }> {
  const r = await call('POST', '/phone-verification/verify', { phone_number: phone.replace('+', '') });
  const d = r.json?.data;
  if (r.ok && r.json?.success !== false && r.json?.status !== 'error') {
    const name = text(d?.full_name, 120) ?? text([d?.first_name, d?.last_name].filter(Boolean).join(' '), 120);
    return name ? { result: 'found', name } : { result: 'unavailable', error: 'MarzPay gave no name for this number' };
  }
  if (r.status === 403) return { result: 'unavailable', error: 'MarzPay does not check names for this account yet. Subscribe to Phone Number Verification and add the server to the API whitelist in the MarzPay dashboard.' };
  if (r.status === 400 || r.status === 404) return { result: 'unknown', error: 'This number is not registered to anyone' };
  return { result: 'unavailable', error: failure(r) };
}

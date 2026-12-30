/**
 * Electricity, water and TV bills, airtime and data, paid from the MarzPay balance.
 *
 *  - The same ledger, lock and limits as withdrawals (service.ts): recorded before MarzPay is asked, never sent twice.
 *  - Whose account it is, and the price of a TV package or bundle, are asked again here. If either differs from what the
 *    person confirmed, nothing is paid. A price is never taken from the browser.
 */
import { randomUUID } from 'node:crypto';
import { query } from '@/lib/control/db';
import { controlAudit, reauthenticate, type ControlUser } from '@/lib/control/auth';
import { buyAirtime, checkBill, dataBundles, detectNetwork, getBalance, payBill, tvPackages, type BillAccount } from '@/lib/payments/marzpay';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import { audit, getWithdrawal, locked, move, position, recordPurchase, type Withdrawal } from './service';
import { BILL_CHARGE_UGX, cleanMeter, isBill, isService, isTv, MIN_AIRTIME_UGX, MIN_BILL_UGX, refuseWithdrawal, sameOwner, type Service } from './rules';
import { ensureWalletSchema } from './schema';

export interface PurchaseInput {
  service: string; meter: string; area: string; phone: string;
  /** What was chosen for a TV package or data bundle, and the price that was shown. */
  itemCode: string; amountUgx: number;
  /** The customer name that was shown; null when MarzPay gave none. */
  seenName: string | null;
  password: string; code: string; clientKey: string | null; ip: string | null; callbackUrl: string | null;
}
export type PurchaseResult = { ok: true; purchase: Withdrawal } | { ok: false; status: number; error: string };
type No = { ok: false; status: number; error: string };
const no = (status: number, error: string): No => ({ ok: false, status, error });

/** Whose meter, water account or smartcard this is, for showing before anything is paid. */
export async function lookUpBill(service: string, meterRaw: string, area: string): Promise<{ ok: true; meter: string; account: BillAccount } | No> {
  const meter = cleanMeter(meterRaw);
  if (!isBill(service)) return no(400, 'Choose electricity, water or TV');
  if (!meter) return no(400, 'Enter a valid number, digits only');
  if (service === 'NWSC' && !area.trim()) return no(400, 'Choose the water area');
  const r = await checkBill({ service, meter, area: service === 'NWSC' ? area.trim().slice(0, 80) : null });
  return r.ok === true ? { ok: true, meter, account: r.account } : no(502, r.error);
}

export async function bundlesFor(phoneRaw: string): Promise<{ ok: true; network: string; items: Array<{ code: string; name: string; priceUgx: number }> } | No> {
  const phone = normalizeUgPhone(phoneRaw);
  if (!phone) return no(400, 'Enter a valid Ugandan number');
  const net = await detectNetwork(phone);
  if (net.ok === false) return no(502, net.error);
  if (net.network === 'lyca') return no(400, 'MarzPay sells no data bundles for Lyca numbers, only airtime');
  const list = await dataBundles();
  if (list.ok === false) return no(502, list.error);
  const items = list.items.filter((x) => x.network === net.network);
  return items.length ? { ok: true, network: net.network, items } : no(502, `MarzPay listed no bundles for ${net.network.toUpperCase()}`);
}

interface Order { service: Service; meter: string | null; area: string | null; phone: string; name: string | null; itemCode: string | null; itemName: string | null; amountUgx: number; chargeUgx: number }

/** Everything that is about to be paid, from MarzPay's own answers. */
async function readOrder(i: PurchaseInput): Promise<{ ok: true; order: Order } | No> {
  const phone = normalizeUgPhone(i.phone);
  if (!isService(i.service)) return no(400, 'Choose what to pay');
  if (!phone) return no(400, 'Enter a valid Ugandan phone number');
  const service = i.service; const amount = i.amountUgx;
  const priced = (item: { code: string; name: string; priceUgx: number } | undefined, what: string): No | null =>
    !item ? no(409, `MarzPay no longer lists this ${what}. Choose again.`)
      : item.priceUgx !== amount ? no(409, `The price is now UGX ${item.priceUgx.toLocaleString('en-US')}. Nothing was paid. Choose the ${what} again.`) : null;

  if (service === 'airtime') {
    if (!Number.isSafeInteger(amount) || amount < MIN_AIRTIME_UGX) return no(400, `The least airtime you can buy is UGX ${MIN_AIRTIME_UGX}`);
    return { ok: true, order: { service, meter: null, area: null, phone, name: null, itemCode: null, itemName: null, amountUgx: amount, chargeUgx: 0 } };
  }
  if (service === 'bundle') {
    const list = await bundlesFor(phone);
    if (list.ok === false) return list;
    const item = list.items.find((x) => x.code === i.itemCode); const wrong = priced(item, 'bundle');
    return wrong ?? { ok: true, order: { service, meter: null, area: null, phone, name: null, itemCode: item!.code, itemName: item!.name, amountUgx: item!.priceUgx, chargeUgx: 0 } };
  }

  const found = await lookUpBill(service, i.meter, i.area);
  if (found.ok === false) return found;
  const name = found.account.customerName; const seen = i.seenName?.trim() || null;
  if (name === null ? seen !== null : !sameOwner(name, seen ?? '')) return no(409, name ? `MarzPay now says this account belongs to ${name}. Nothing was paid. Check it and try again.` : 'MarzPay no longer says whose account this is. Nothing was paid.');
  const order: Order = { service, meter: found.meter, area: service === 'NWSC' ? i.area.trim().slice(0, 80) : null, phone, name, itemCode: null, itemName: null, amountUgx: amount, chargeUgx: BILL_CHARGE_UGX };
  if (isTv(service)) {
    const list = await tvPackages(service as 'DSTV' | 'GOTV');
    if (list.ok === false) return no(502, list.error);
    const item = list.items.find((x) => x.code === i.itemCode); const wrong = priced(item, 'package');
    if (wrong) return wrong;
    Object.assign(order, { itemCode: item!.code, itemName: item!.name });
  }
  if (!Number.isSafeInteger(order.amountUgx) || order.amountUgx < MIN_BILL_UGX) return no(400, `The least you can pay on a bill is UGX ${MIN_BILL_UGX.toLocaleString('en-US')}`);
  return { ok: true, order };
}

export async function purchase(user: ControlUser, i: PurchaseInput): Promise<PurchaseResult> {
  await ensureWalletSchema();
  const kind = isBill(i.service) ? 'bill' : 'airtime';
  const clientKey = i.clientKey && /^[\w-]{8,64}$/.test(i.clientKey) ? `${user.id}:${i.clientKey}` : null;
  const already = async (): Promise<PurchaseResult | null> => {
    const r = clientKey ? (await query(`SELECT reference FROM wallet_withdrawals WHERE client_key = ? LIMIT 1`, [clientKey]) as any[])[0] : null;
    const w = r ? await getWithdrawal(r.reference) : null;
    return w && { ok: true, purchase: w };
  };
  const first = await already();
  if (first) return first;

  const refuse = async (status: number, error: string): Promise<PurchaseResult> => {
    // A second click that lost the race is refused because of the first one: show that one instead.
    const same = await already();
    if (same) return same;
    const amount = Number.isSafeInteger(i.amountUgx) && i.amountUgx > 0 ? i.amountUgx : 0;
    const service = isService(i.service) ? i.service : null; const meter = kind === 'bill' ? cleanMeter(i.meter) : null;
    await query(`INSERT INTO wallet_withdrawals (reference, user_id, kind, service, meter_number, phone, amount_ugx, status, reason, ip) VALUES (?, ?, ?, ?, ?, ?, ?, 'rejected', ?, ?)`,
      [randomUUID(), user.id, kind, service, meter, normalizeUgPhone(i.phone), amount, error.slice(0, 250), i.ip]);
    await controlAudit(user.id, `${kind}_rejected`, 'wallet', { service, amountUgx: amount, meter, reason: error }, i.ip);
    return { ok: false, status, error };
  };

  const who = await reauthenticate(user, i.password, i.code, i.ip);
  if (who.ok === false) return refuse(who.status, who.reason);
  const read = await readOrder(i);
  if (read.ok === false) return refuse(read.status, read.error);
  const o = read.order;

  const reference = randomUUID();
  let stop: { status: number; error: string } | null;
  try {
    stop = await locked(async (conn) => {
      const got = await getBalance();
      if (got.ok === false) return { status: 502, error: `Could not read the balance, so nothing was paid. ${got.error}` };
      if (got.balance.frozen) return { status: 409, error: `The MarzPay account is frozen${got.balance.freezeReason ? `: ${got.balance.freezeReason}` : ''}` };
      // MarzPay does not say what its sandbox does with bills and airtime.
      if (got.balance.mode === 'sandbox') return { status: 409, error: 'MarzPay is in sandbox mode, so bills and airtime are off' };
      const [open]: any = await conn.query(
        `SELECT id FROM wallet_withdrawals WHERE status IN ('initiated','pending','review') AND service = ? AND amount_ugx = ? AND COALESCE(meter_number, phone) = ? LIMIT 1 FOR UPDATE`, [o.service, o.amountUgx, o.meter ?? o.phone]);
      if (open.length) return { status: 409, error: 'The same payment is already being processed. Wait for its result before paying again.' };
      const pos = await position(user, got.balance.availableUgx, conn);
      const why = refuseWithdrawal(o.amountUgx, o.chargeUgx, pos.effective, 'spend');
      if (why) return { status: 409, error: why };
      await conn.query(
        `INSERT INTO wallet_withdrawals (reference, client_key, user_id, kind, service, payee_name, phone, meter_number, area, item_code, item_name, amount_ugx, charge_ugx, balance_ugx, limit_ugx, limited_by, status, auth_step, ip, next_check_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initiated', ?, ?, DATE_ADD(NOW(), INTERVAL 1 MINUTE))`,
        [reference, clientKey, user.id, kind, o.service, o.name, o.phone, o.meter, o.area, o.itemCode, o.itemName, o.amountUgx, o.chargeUgx, Math.floor(got.balance.availableUgx), pos.effective.maxUgx, pos.effective.by, who.step, i.ip],
      );
      await audit(conn, user.id, `${kind}_started`, `${kind}:${reference}`, {
        service: o.service, amountUgx: o.amountUgx, chargeUgx: o.chargeUgx, customer: o.name, meter: o.meter, area: o.area, phone: o.phone, item: o.itemName, balanceUgx: got.balance.availableUgx, mostAllowedUgx: pos.effective.maxUgx, decidedBy: pos.effective.by,
      }, i.ip);
      return null;
    });
  } catch (e: any) {
    if (e?.code !== 'ER_DUP_ENTRY') throw e;
    return refuse(409, 'That authenticator code was already used. Wait for the next one.');
  }
  if (stop) return refuse(stop.status, stop.error);

  // From here on the purchase exists. Whatever happens, it is followed up, never sent again.
  const sent = kind === 'bill'
    ? await payBill({ reference, service: o.service, meter: o.meter!, phone: o.phone, amountUgx: o.amountUgx, area: o.area, packageCode: o.itemCode, customerName: o.name, callbackUrl: i.callbackUrl })
    : await buyAirtime({ reference, phone: o.phone, amountUgx: o.amountUgx, bundleId: o.itemCode });
  if (sent.outcome === 'refused') await move(reference, 'failed', user.id, { reason: sent.error });
  else {
    await move(reference, 'pending', user.id, { reason: sent.outcome === 'unknown' ? 'MarzPay gave no clear answer. Checking whether it was paid.' : null });
    const w = await getWithdrawal(reference);
    if (sent.purchase && w) await recordPurchase(w, sent.purchase, { by: user.id });
  }
  return { ok: true, purchase: (await getWithdrawal(reference))! };
}

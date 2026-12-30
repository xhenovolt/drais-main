import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanMeter, effectiveLimit, isService, judgePurchase, refuseWithdrawal } from '../rules.ts';
import { readItems, readPurchase } from '../../payments/marzpay.ts';
import { PURCHASE_ALTERS } from '../schema.ts';
import { SUPER_ADMIN_ONLY, canOpenPath, controlCan } from '../../control/permissions.ts';

const REF = '550e8400-e29b-41d4-a716-446655440000';
const TV = [['bouquet_code', 'code'], ['bouquet_price', 'price', 'amount']]; const DATA = [['product_id'], ['price']];

describe('bills, airtime and data', () => {
  it('cleans meter and smartcard numbers', () => {
    assert.equal(cleanMeter(' 1234-5678 901'), '12345678901');
    for (const bad of ['', '12345', 'ABC12345678', '1'.repeat(21), "123456'; --"]) assert.equal(cleanMeter(bad), null, bad);
    assert.ok(isService('LIGHT') && isService('bundle')); assert.equal(isService('UMEME; DROP'), false);
  });

  it('reads the documented reply and callback, code included', () => {
    const reply = readPurchase({ status: 'success', data: { transaction: { uuid: REF, reference: 'BP1234567890', status: 'completed', provider_reference: '1' }, bill_payment: { utility_code: 'LIGHT', meter_number: '12345678901', uedcl_token: '16224946273129303364' } } });
    assert.deepEqual([reply.refs, reply.status, reply.token, reply.meter, reply.amountRaw], [[REF, 'BP1234567890'], 'completed', '16224946273129303364', '12345678901', null]);
    const callback = readPurchase({ event_type: 'bill_payment.completed', transaction: { uuid: 'u', reference: REF, status: 'completed', amount: { raw: 10000 } }, bill_payment: { uedcl_token: null } });
    assert.deepEqual([callback.refs, callback.amountRaw, callback.token], [['u', REF], 10000, null]);
    assert.deepEqual(readPurchase({}).refs, []); assert.deepEqual(readPurchase(null).refs, []);
  });

  it('an answer that is only "success" is not a payment', () => {
    const judge = (o) => judgePurchase({ status: 'completed', mode: null, amountRaw: 5000, expectedUgx: 5000, ...o }).kind;
    for (const s of ['success', 'pending', 'processing', '', null]) assert.equal(judge({ status: s }), 'wait', String(s));
    assert.equal(judge({}), 'completed'); assert.equal(judge({ amountRaw: null }), 'completed'); assert.equal(judge({ status: 'failed' }), 'failed');
    assert.equal(judge({ status: 'sandbox' }), 'failed'); assert.equal(judge({ mode: 'sandbox' }), 'failed');
    assert.match(judgePurchase({ status: 'completed', mode: null, amountRaw: 6200, expectedUgx: 5000 }).reason, /6,200, not UGX 5,000/);
  });

  it('leaves out anything without a clear price, and takes the network from its place in the list', () => {
    const tv = readItems({ data: { bouquets: [{ bouquet_code: 'B', bouquet_name: 'Big', bouquet_price: '320000.00' }, { code: 'A', name: 'Small', price: 50000 }, { code: 'X', name: 'No price' }, { code: 'Y', price: 'ask' }, { code: 'Z', price: 10.5 }, { code: 'Q', price: 0 }] } }, ...TV);
    assert.deepEqual(tv.map((x) => [x.code, x.name, x.priceUgx]), [['A', 'Small', 50000], ['B', 'Big', 320000]]);
    const byField = readItems({ data: { networks: [{ network: 'AIRTEL', bundles: [{ product_id: 'A1', name: 'Airtel to MTN 2GB', price: 7000 }] }] } }, ...DATA);
    const byKey = readItems({ data: { mtn: { bundles: [{ product_id: 'M1', name: 'Airtel gift', price: { raw: 5000 } }] }, lyca: { min_airtime_amount: 500 } } }, ...DATA);
    const own = readItems({ data: [{ product_id: 'M2', network: 'MTN', price: 1000 }] }, ...DATA);
    assert.deepEqual([...byField, ...byKey, ...own].map((x) => [x.code, x.network, x.priceUgx]), [['A1', 'airtel', 7000], ['M1', 'mtn', 5000], ['M2', 'mtn', 1000]]);
    assert.deepEqual(readItems({ data: [{ product_id: 'M3', network: 'MTN', amount: 1024 }] }, ...DATA), [], 'an amount may be megabytes');
    assert.deepEqual(readItems(null, ...TV), []);
  });

  it('uses the withdrawal limits, and the charge must fit too', () => {
    const e = effectiveLimit({ availableUgx: 11_000, reservedUgx: 0, limits: null, unlimitedWithoutLimits: true, usedTodayUgx: 0, usedMonthUgx: 0 });
    assert.equal(refuseWithdrawal(9_800, 1_200, e, 'spend'), null); assert.match(refuseWithdrawal(9_801, 1_200, e, 'spend'), /does not cover/); assert.match(refuseWithdrawal(12_000, 0, e, 'spend'), /can spend at most/);
  });

  it('has a permission of its own', () => {
    const op = (permissions) => ({ role: 'XHENVOLT_OPERATOR', permissions, schoolScope: null });
    assert.equal(controlCan(op(['wallet.view', 'wallet.withdraw']), 'bills.pay'), false); assert.equal(controlCan(op(['bills.view', 'bills.pay']), 'wallet.withdraw'), false);
    assert.equal(canOpenPath(op(['wallet.view']), '/control/bills'), false); assert.equal(SUPER_ADMIN_ONLY.includes('bills.pay'), false);
  });

  it('money pages and settings are never given by default, nor to someone limited to some schools', () => {
    for (const p of ['payments.view', 'wallet.view', 'bills.view', 'bills.pay', 'settings.view']) {
      for (const role of ['XHENVOLT_OPERATOR', 'XHENVOLT_VIEWER']) assert.equal(controlCan({ role, permissions: null, schoolScope: null }, p), false, `${role} ${p}`);
      assert.equal(controlCan({ role: 'XHENVOLT_OPERATOR', permissions: [p], schoolScope: [1] }, p), false, p);
    }
    assert.equal(controlCan({ role: 'XHENVOLT_OPERATOR', permissions: ['settings.edit'], schoolScope: null }, 'settings.edit'), false);
  });

  it('checks the person, then the order, then decides under the lock, and records it before MarzPay is asked', () => {
    const svc = readFileSync(new URL('../purchases.ts', import.meta.url), 'utf8'); const f = svc.slice(svc.indexOf('export async function purchase('));
    const order = ['await reauthenticate(', 'await readOrder(i)', 'await locked(', 'await getBalance()', 'await position(user, got.balance.availableUgx, conn)', 'refuseWithdrawal(', "'initiated', ?", '_started`', 'await payBill('].map((x) => f.indexOf(x));
    assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), order.join());
  });

  it('the migration and the runtime changes are the same', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/070_bills_airtime.sql', import.meta.url), 'utf8');
    assert.deepEqual(sql.match(/^ALTER[^;]+/gm).map((x) => x.replace('IF NOT EXISTS ', '')), PURCHASE_ALTERS);
  });
});

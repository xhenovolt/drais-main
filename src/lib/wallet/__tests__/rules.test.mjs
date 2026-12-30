import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveLimit, refuseWithdrawal, validateLimits, kampalaPeriods, judgePayout, canMoveWithdrawal, countsTowardLimits, isReserved, WITHDRAWAL_STATUSES } from '../rules.ts';
import { matchTotpStep, totpCode, generateTotpSecret } from '../../control/totp.ts';
import { readPayout } from '../../payments/marzpay.ts';
import { controlCan, permissionsFor, sanitizePermissions } from '../../control/permissions.ts';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const L = { maxUgx: 500_000, maxPercent: 30, dailyUgx: 1_000_000, monthlyUgx: 5_000_000 };
const at = (o = {}) => effectiveLimit({ availableUgx: 10_000_000, reservedUgx: 0, limits: L, unlimitedWithoutLimits: false, usedTodayUgx: 0, usedMonthUgx: 0, ...o });

describe('the most a person can withdraw', () => {
  it('the flat amount applies when it is lower than the share of the balance', () => assert.deepEqual(at(), { maxUgx: 500_000, by: 'per_withdrawal', freeUgx: 10_000_000 }));
  it('the share applies when it is lower than the flat amount', () => assert.deepEqual(at({ availableUgx: 1_000_000 }), { maxUgx: 300_000, by: 'percent', freeUgx: 1_000_000 }));
  it('what is left of the day and the month applies', () => {
    assert.equal(at({ usedTodayUgx: 900_000 }).maxUgx, 100_000); assert.equal(at({ usedTodayUgx: 900_000 }).by, 'daily');
    assert.equal(at({ usedMonthUgx: 4_950_000 }).maxUgx, 50_000); assert.equal(at({ usedMonthUgx: 4_950_000 }).by, 'monthly');
    assert.equal(at({ usedTodayUgx: 2_000_000 }).maxUgx, 0);
  });
  it('money already on its way out is not available again, and shrinks the share', () => {
    assert.equal(at({ availableUgx: 1_000_000, reservedUgx: 400_000 }).maxUgx, 180_000);
    assert.equal(at({ availableUgx: 100, reservedUgx: 400_000 }).maxUgx, 0);
  });
  it('rounds the share down, never up', () => assert.equal(at({ availableUgx: 9_999, limits: { ...L, maxPercent: 33.33 } }).maxUgx, 3332));
  it('below the minimum means nothing', () => assert.equal(at({ availableUgx: 1_600 }).maxUgx, 0));
  it('an operator without limits cannot withdraw; a super admin is held back by the balance', () => {
    assert.deepEqual(at({ limits: null }), { maxUgx: 0, by: 'none_set', freeUgx: 10_000_000 });
    assert.equal(at({ limits: null, unlimitedWithoutLimits: true, availableUgx: 700_000 }).maxUgx, 700_000);
    assert.equal(at({ limits: null, unlimitedWithoutLimits: true, availableUgx: 90_000_000 }).maxUgx, 10_000_000);
  });
  it('limits set on a super admin do apply', () => assert.equal(at({ unlimitedWithoutLimits: true }).maxUgx, 500_000));
});

describe('refusing', () => {
  it('allows exactly the limit and refuses one more', () => {
    assert.equal(refuseWithdrawal(500_000, 1_000, at()), null);
    assert.match(refuseWithdrawal(500_001, 1_000, at()), /at most UGX 500,000/);
  });
  it('the fee must fit too', () => {
    const e = at({ limits: null, unlimitedWithoutLimits: true, availableUgx: 100_000 });
    assert.match(refuseWithdrawal(100_000, 500, e), /does not cover/);
    assert.equal(refuseWithdrawal(99_500, 500, e), null);
  });
  it('refuses zero, negative, fractions and text', () => { for (const n of [0, -5000, 499, 1000.5, NaN, '1000']) assert.ok(refuseWithdrawal(n, 0, at()), String(n)); });
});

it('limits must make sense', () => {
  assert.equal(validateLimits(L), null);
  for (const bad of [{ maxUgx: 0 }, { maxUgx: 10_000_001 }, { maxUgx: 1000.5 }, { maxPercent: 0 }, { maxPercent: 101 }, { maxPercent: NaN }, { dailyUgx: NaN }, { monthlyUgx: 999_999 }]) assert.ok(validateLimits({ ...L, ...bad }), JSON.stringify(bad));
});

it('days and months start at midnight in Uganda', () => {
  const p = kampalaPeriods(Date.parse('2027-01-31T21:30:00Z'));   // 00:30 on 1 February in Kampala
  assert.equal(p.dayStart, Date.parse('2027-01-31T21:00:00Z') / 1000); assert.equal(p.monthStart, p.dayStart);
  assert.equal(kampalaPeriods(Date.parse('2027-01-31T20:59:00Z')).monthStart, Date.parse('2026-12-31T21:00:00Z') / 1000);
});

describe('status rules', () => {
  it('sent and refused are final', () => { for (const to of WITHDRAWAL_STATUSES) { assert.equal(canMoveWithdrawal('completed', to), false); assert.equal(canMoveWithdrawal('rejected', to), false); } });
  it('only refused and unsent withdrawals give the limit back; unknown ones keep it', () => {
    assert.deepEqual(WITHDRAWAL_STATUSES.filter((s) => !countsTowardLimits(s)), ['rejected', 'failed']);
    assert.deepEqual(WITHDRAWAL_STATUSES.filter(isReserved), ['initiated', 'pending', 'review']);
  });
  it('reads MarzPay honestly', () => {
    const p = { status: 'completed', mode: 'live', amountRaw: 1000, currency: 'UGX', expectedUgx: 1000 };
    assert.equal(judgePayout(p).kind, 'completed'); assert.equal(judgePayout({ ...p, amountRaw: 900 }).kind, 'review');
    assert.equal(judgePayout({ ...p, status: 'processing' }).kind, 'wait'); assert.equal(judgePayout({ ...p, status: null }).kind, 'wait');
    assert.equal(judgePayout({ ...p, status: 'cancelled' }).kind, 'failed'); assert.equal(judgePayout({ ...p, mode: 'sandbox' }).kind, 'failed');
  });
  it('finds our reference wherever MarzPay puts it', () => {
    assert.deepEqual(readPayout({ transaction: { uuid: 'u', reference: 'theirs', provider_reference: 'ours', status: 'completed', amount: { raw: 5, currency: 'UGX' } }, disbursement: {} }).refs, ['theirs', 'ours']);
    assert.equal(readPayout({ data: { transaction: { uuid: 'u' }, withdrawal: { amount: { raw: 7, currency: 'UGX' }, charge: { raw: 2 } } } }).chargeUgx, 2);
  });
});

it('an authenticator code belongs to one step, so it can be refused the second time', () => {
  const s = generateTotpSecret(); const now = 1_800_000_010_000;
  assert.equal(matchTotpStep(s, totpCode(s, now), now), Math.floor(now / 30_000));
  assert.equal(matchTotpStep(s, totpCode(s, now), now + 25_000), Math.floor(now / 30_000));
  assert.equal(matchTotpStep(s, totpCode(s, now), now + 120_000), null);
});

describe('who may do what', () => {
  it('setting limits can never be granted to an operator', () => {
    assert.deepEqual(sanitizePermissions(['wallet.limits', 'wallet.withdraw']), ['wallet.withdraw']);
    assert.equal(controlCan({ role: 'XHENVOLT_OPERATOR', permissions: ['wallet.limits'] }, 'wallet.limits'), false);
  });
  it('operators from before this page do not get it, nor do operators limited to some schools', () => {
    for (const role of ['XHENVOLT_OPERATOR', 'XHENVOLT_VIEWER']) assert.ok(!permissionsFor(role).some((p) => p.startsWith('wallet.')), role);
    assert.equal(controlCan({ role: 'XHENVOLT_OPERATOR', permissions: ['wallet.view'], schoolScope: [1] }, 'wallet.view'), false);
  });
});

describe('safe by construction', () => {
  const svc = read('lib/wallet/service.ts');
  it('everything is decided under the lock with a fresh balance, and written down before money is sent', () => {
    const f = svc.slice(svc.indexOf('export async function withdraw('));
    const order = ['await reauthenticate(', 'await locked(', 'await getBalance()', 'await position(user, got.balance.availableUgx, conn)', 'refuseWithdrawal(', "'initiated', ?", '${kind}_started`', 'await sendMoney('].map((x) => f.indexOf(x));
    assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), order.join());
  });
  it('money is sent from exactly one place', () => assert.equal(svc.split('sendMoney(').length, 2));
  it('nobody sets their own limits', () => assert.match(svc, /targetId === user\.id\) return no\(403/));
  it('the migration and the runtime tables are the same', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/065_wallet_withdrawals.sql', import.meta.url), 'utf8');
    const flat = (s) => (s.replace(/--.*$/gm, '').match(/CREATE TABLE[\s\S]*?utf8mb4|INSERT IGNORE[^;`]*/g) || []).map((x) => x.replace(/\s+/g, ' ').trim());
    assert.equal(flat(sql).length, 5); assert.deepEqual(flat(read('lib/wallet/schema.ts').split('export const PAY_TABLES')[0]), flat(sql));
  });
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isPurchase, payBalance, refuseSalary } from '../rules.ts';
import { PAY_ALTERS, PAY_TABLES } from '../schema.ts';

describe('staff pay', () => {
  const t = (amountUgx, status) => ({ amountUgx, status });
  it('what is owed: money that left or may have left is taken off, refused and unsent money is not', () => {
    assert.equal(payBalance([], []), 0);
    assert.equal(payBalance([500_000, 100_000], [t(50_000, 'completed'), t(20_000, 'pending'), t(10_000, 'initiated'), t(5_000, 'review'), t(99_000, 'failed'), t(99_000, 'rejected')]), 515_000);
  });
  it('nobody takes more than they are owed, and the company pays the fee', () => {
    assert.equal(refuseSalary(100_000, 1_500, 100_000, 101_500), null);
    assert.match(refuseSalary(100_001, 1_500, 100_000, 1_000_000), /at most UGX 100,000/);
    assert.match(refuseSalary(100_000, 1_500, 100_000, 101_499), /company account/);
    assert.match(refuseSalary(10_000_001, 0, 20_000_000, 20_000_000), /at a time/);
    for (const bad of [0, -5, 499, 1000.5, NaN]) assert.ok(refuseSalary(bad, 0, 1e6, 1e6), String(bad));
    assert.match(refuseSalary(1_000, 0, -500, 1e6), /at most UGX 0/);
  });
  it('pay is followed up as a payout, not as a purchase', () => assert.deepEqual(['withdrawal', 'salary', 'bill', 'airtime'].map(isPurchase), [false, false, true, true]));
  it('the migration and the runtime changes are the same', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/071_staff_pay.sql', import.meta.url), 'utf8');
    assert.deepEqual(sql.match(/^(CREATE|ALTER)[^;]+/gm).map((x) => x.replace('COLUMN IF NOT EXISTS ', 'COLUMN ')), [...PAY_TABLES, ...PAY_ALTERS]);
  });
});

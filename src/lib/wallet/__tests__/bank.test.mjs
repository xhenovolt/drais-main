import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bankFeeUgx, cleanAccountNumber, judgePayout, phoneFeeUgx, sameOwner } from '../rules.ts';
import { readBankTransfer } from '../../payments/marzpay.ts';
import { WALLET_ALTERS } from '../schema.ts';

const REF = 'b0faa118-3e00-40ee-9513-67e371f9a32f'; const OURS = '123e4567-e89b-12d3-a456-426614174000';

describe('withdrawing to a bank', () => {
  it("uses MarzPay's published fees", () => {
    assert.deepEqual([2500, 250000, 250001, 500000, 500001, 1000000, 1000001, 2000000, 2000001].map(bankFeeUgx), [5000, 5000, 6000, 6000, 9000, 9000, 13500, 13500, 16500]);
    assert.deepEqual([500, 50000, 50001, 300000, 300001, 750000, 750001].map(phoneFeeUgx), [1000, 1000, 1500, 1500, 2800, 2800, 5000]);
  });
  it('cleans account numbers', () => {
    assert.equal(cleanAccountNumber(' 6000-1256 421'), '60001256421');
    for (const bad of ['', '123', 'ACCOUNT', "1234567'; --", 'x'.repeat(40)]) assert.equal(cleanAccountNumber(bad), null, bad);
  });
  it('knows the same owner written another way, and never accepts another owner', () => {
    assert.ok(sameOwner('XHENVOLT LTD', 'Xhenvolt  Ltd.')); assert.ok(sameOwner('OKELLO JOHN PAUL', 'John Paul Okello')); assert.ok(sameOwner("NAKATO O'BRIEN", 'Nakato OBrien'));
    for (const [a, b] of [['XHENVOLT LTD', 'XHENVOLT SMC LTD'], ['JOHN OKELLO', 'JOHN OKELO'], ['', ''], ['...', '-'], ['JOHN OKELLO', '']]) assert.equal(sameOwner(a, b), false, `${a} / ${b}`);
  });
  it('reads the documented reply, and our reference from the description', () => {
    const p = readBankTransfer({ status: 'success', data: { bank_transfer: { reference: REF, description: `DRAIS withdrawal ${OURS}`, status: 'completed', amount: { raw: 100000, currency: 'UGX' }, charge_amount: { raw: 5000, currency: 'UGX' } } } });
    assert.deepEqual([p.uuid, p.refs, p.chargeUgx], [REF, [OURS], 5000]);
    assert.equal(judgePayout({ ...p, expectedUgx: 100000 }).kind, 'completed'); assert.equal(judgePayout({ ...p, expectedUgx: 90000 }).kind, 'review');
    for (const s of ['pending', 'processing', null]) assert.equal(judgePayout({ ...p, status: s, expectedUgx: 100000 }).kind, 'wait');
    assert.deepEqual(readBankTransfer({}).refs, []);
  });
  it('the migration and the runtime changes are the same', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/067_wallet_bank_withdrawals.sql', import.meta.url), 'utf8');
    assert.deepEqual(sql.match(/^ALTER[^;]+/gm).map((x) => x.replace('IF NOT EXISTS ', '')), WALLET_ALTERS);
  });
});

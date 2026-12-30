import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canMove, isOpen, nextCheckMinutes, ugNetwork, startOutcome, receiptNumber, isReference, PAYMENT_STATUSES } from '../rules.ts';
import { normalizeUgPhone } from '../../sms/topup-math.ts';
import { PAYMENT_ALTERS } from '../schema.ts';
import { payPage } from '../marzpay.ts';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

describe('payment status changes', () => {
  it('nothing leaves successful, so a payment can only ever deliver once', () => {
    for (const to of PAYMENT_STATUSES) assert.equal(canMove('successful', to), false, to);
  });
  it('no status moves to itself: a repeated callback changes nothing', () => {
    for (const s of PAYMENT_STATUSES) assert.equal(canMove(s, s), false, s);
  });
  it('money that arrives late is still honoured', () => {
    assert.ok(canMove('expired', 'successful'));
    assert.ok(canMove('failed', 'successful'));
    assert.ok(canMove('review', 'successful'));
  });
  it('never goes backwards to waiting', () => {
    for (const s of ['successful', 'failed', 'expired', 'review']) { assert.equal(canMove(s, 'pending'), false); assert.equal(canMove(s, 'initiated'), false); }
  });
  it('an expired payment keeps being checked; a failed one is not', () => {
    assert.ok(isOpen('expired')); assert.ok(isOpen('pending')); assert.ok(isOpen('initiated'));
    assert.equal(isOpen('failed'), false); assert.equal(isOpen('successful'), false); assert.equal(isOpen('review'), false);
  });
});

describe('how a start is read', () => {
  it('only a clear refusal counts as not started', () => {
    assert.equal(startOutcome({ ok: false, status: 422 }), 'refused');
    assert.equal(startOutcome({ ok: true, status: 200, bodyStatus: 'error' }), 'refused');
  });
  it('a timeout, server error or missing id stays open, because the prompt may be on the phone', () => {
    for (const status of [0, 408, 500, 502, 504]) assert.equal(startOutcome({ ok: false, status }), 'unknown', String(status));
    assert.equal(startOutcome({ ok: true, status: 200, bodyStatus: 'success', uuid: null }), 'unknown');
  });
  it('a duplicate reference means an earlier try got through', () => assert.equal(startOutcome({ ok: false, status: 422, errorCode: 'DUPLICATE_REFERENCE' }), 'unknown'));
  it('an id means started', () => assert.equal(startOutcome({ ok: true, status: 201, bodyStatus: 'success', uuid: 'x' }), 'started'));
});

describe('automatic checks', () => {
  it('slow down with age and stop after three days', () => {
    assert.deepEqual([0, 9, 10, 59, 60, 1439, 1440, 4319, 4320].map(nextCheckMinutes), [1, 1, 5, 5, 30, 30, 180, 180, null]);
  });
});

describe('Ugandan numbers', () => {
  it('finds the network however the number is written', () => {
    for (const n of ['0772123456', '256782123456', '+256 762 123 456', '0790123456', '0392123456']) assert.equal(ugNetwork(normalizeUgPhone(n)), 'mtn', n);
    for (const n of ['0752123456', '256702123456', '0742123456']) assert.equal(ugNetwork(normalizeUgPhone(n)), 'airtel', n);
  });
  it('refuses other networks, foreign and malformed numbers', () => {
    for (const n of ['0712123456', '0720123456', '+254722123456', '077212345', '', null]) assert.equal(ugNetwork(normalizeUgPhone(n)), null, String(n));
  });
});

it('receipt numbers and references', () => {
  assert.equal(receiptNumber(42), 'DR-000042');
  assert.ok(isReference('8c1f0a4e-1111-4222-8333-444455556666'));
  assert.equal(isReference("x' OR 1=1"), false); assert.equal(isReference(7), false);
});

describe('safe by construction', () => {
  const svc = read('lib/payments/service.ts');
  it('delivery, status and history share one transaction under a row lock', () => {
    const m = svc.slice(svc.indexOf('async function move('), svc.indexOf('finding out what really happened'));
    const order = ['beginTransaction()', 'FOR UPDATE', 'canMove(', '.fulfil(conn, p)', 'UPDATE online_payments SET status', 'conn.query(EVENT', 'conn.commit()'].map((x) => m.indexOf(x));
    assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), order.join());
    assert.match(m, /rollback\(\)/);
  });
  it('only the service delivers, and only after an authenticated lookup', () => {
    assert.equal(svc.split('.fulfil(').length, 2);
    assert.equal(svc.split("'successful', source").length, 2);
    assert.match(svc, /verdict\.kind === 'pay'/);
  });
  it('an id from outside is used only if MarzPay ties it to our reference', () => assert.match(svc, /seen\?\.tx\?\.reference === reference/));
  it('a page cannot make us ask MarzPay more often than it allows', () => {
    assert.match(svc, /if \(source === 'page'\)[\s\S]{0,260}MIN_SECONDS_BETWEEN_CHECKS\]\);\s*if \(!turn\?\.affectedRows\) return p;/);
  });
  it('the callback cannot deliver', () => assert.doesNotMatch(read('app/api/webhooks/marzpay/route.ts'), /fulfil|UPDATE |INSERT |allocations/));
  it('the scheduled check refuses to run without a secret', () => assert.match(read('app/api/cron/payments/route.ts'), /if \(!expected \|\| given !== expected\)/));
  it('a school reads only its own payments', () => assert.match(read('app/api/payments/[reference]/route.ts'), /getPayment\(reference, s\.schoolId\)/));
  it('payment records outlive a deleted school', () => assert.match(read('lib/control/school-hard-delete.ts'), /KEPT_TABLES = \['online_payments', 'subscription_periods'\]/));
  it('the migration and the runtime tables are the same', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/064_online_payments.sql', import.meta.url), 'utf8');
    const flat = (s) => (s.replace(/--.*$/gm, '').match(/CREATE TABLE[\s\S]*?utf8mb4/g) || []).map((x) => x.replace(/\s+/g, ' ').replace(/\( /g, '(').replace(/ \)/g, ')'));
    assert.equal(flat(sql).length, 2);
    assert.deepEqual(flat(read('lib/payments/schema.ts')), flat(sql));
  });
});

describe('card payments', () => {
  it('sends the payer only to a real https page', () => {
    assert.equal(payPage('https://wallet.wearemarz.com/pay/card-gateway?reference=a'), 'https://wallet.wearemarz.com/pay/card-gateway?reference=a');
    for (const bad of [null, undefined, '', '/pay', 'javascript:alert(1)', 'http://wallet.wearemarz.com/pay', 'data:text/html,x']) assert.equal(payPage(bad), null, String(bad));
  });
  it('the migration and the runtime schema add the same column', () => {
    const sql = readFileSync(new URL('../../../../database/migrations/tidb/069_card_payments.sql', import.meta.url), 'utf8');
    for (const a of PAYMENT_ALTERS) assert.ok(sql.includes(a.replace('ADD COLUMN', 'ADD COLUMN IF NOT EXISTS')), a);
  });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { toFeePosition } from '../fee-position.ts';
import { feeReminderText } from '../fee-reminder-text.ts';
import { shareOut, planMatch } from '../share-out.ts';

test('a balance is what was charged minus what was paid', () => {
  assert.deepEqual(toFeePosition({ expected: '500000.00', paid: '200000.00' }), { expected: 500000, paid: 200000, balance: 300000 });
});

test('an unknown amount stays unknown, never zero', () => {
  assert.equal(toFeePosition(undefined).balance, null);
  assert.equal(toFeePosition({ expected: 100, paid: null }).balance, null);
});

test('a reminder is one SMS with the full amount, even with long names', () => {
  const text = feeReminderText('Nakato '.repeat(10), 1234567, 'A Very Long School Name For Boys And Girls In Kampala District');
  assert.ok(text.length <= 160, String(text.length));
  assert.match(text, /UGX 1,234,567/);
});

test('no screen or route reads the retired fee_payments table for a balance', () => {
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const bad = walk('src/app/api').filter((f) => f.endsWith('.ts') && /SUM\([^)]*amount[^)]*\)[^;`]{0,60}FROM fee_payments/i.test(readFileSync(f, 'utf8')));
  assert.deepEqual(bad, []);
});

test('a payment fills its own term first, then the oldest item, and never more than is owed', () => {
  const items = [{ id: 1, termId: 1, owed: 100 }, { id: 2, termId: 2, owed: 50.5 }, { id: 3, termId: 1, owed: 30 }, { id: 4, termId: 1, owed: -20 }];
  assert.deepEqual(shareOut(items, 120, 2), [{ student_fee_item_id: 2, amount: 50.5 }, { student_fee_item_id: 1, amount: 69.5 }]);
  assert.equal(shareOut(items, 1000).reduce((n, x) => n + x.amount, 0), 180.5);
  assert.deepEqual(shareOut([], 100), []);
});

test('old payments are matched only for what no fee item shows yet', () => {
  const items = [{ id: 1, termId: 1, owed: 300, paid: 0 }, { id: 2, termId: 2, owed: 150, paid: 50 }];
  const r = planMatch([{ amount: 50, termId: 2 }, { amount: 100, termId: 2 }, { amount: 100, termId: null }], items);
  assert.equal(r.amount, 200);
  assert.deepEqual(r.parts, [{ student_fee_item_id: 2, amount: 150 }, { student_fee_item_id: 1, amount: 50 }]);
  assert.equal(items[0].owed, 300, 'the input is not changed');
});

test('once matched, a second run finds nothing; extra money stays as credit', () => {
  const r = planMatch([{ amount: 500, termId: null }], [{ id: 1, termId: 1, owed: 300, paid: 0 }]);
  assert.deepEqual([r.amount, r.credit], [300, 200]);
  const again = planMatch([{ amount: 500, termId: null }], [{ id: 1, termId: 1, owed: 0, paid: 300 }]);
  assert.deepEqual([again.amount, again.credit, again.parts.length], [0, 200, 0]);
});

test('items showing more than was paid are left for a person to check', () => {
  const r = planMatch([{ amount: 100, termId: 1 }], [{ id: 1, termId: 1, owed: 50, paid: 250 }]);
  assert.deepEqual([r.amount, r.over, r.parts.length], [0, 150, 0]);
});

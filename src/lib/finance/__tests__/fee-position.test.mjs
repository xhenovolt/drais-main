import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { toFeePosition } from '../fee-position.ts';
import { feeReminderText } from '../fee-reminder-text.ts';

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

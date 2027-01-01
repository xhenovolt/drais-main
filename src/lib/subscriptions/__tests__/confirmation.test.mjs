import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIRMATION_TABLE, confirmationText } from '../confirmation.ts';

test('the migration makes the same table as the program', () => {
  const sql = readFileSync(new URL('../../../../database/migrations/tidb/076_subscription_confirmations.sql', import.meta.url), 'utf8');
  assert.ok(sql.includes(CONFIRMATION_TABLE));
});
test('the message is one plain SMS, with the plan and the last day', () => {
  assert.equal(confirmationText('Test School', 'Standard', '2027-12-31'), 'Test School: your DRAIS Standard subscription is active until 31/12/2027. Thank you - DRAIS');
  assert.equal(confirmationText('Test School', null, null), 'Test School: your DRAIS subscription is active. Thank you - DRAIS');
  assert.ok(confirmationText('A'.repeat(200), 'Standard', '2027-12-31').length <= 160);
});

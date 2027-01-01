import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyLine, plainName, readDetails } from '../school-record.ts';

test('only the details that were sent are changed, and bad ones are refused', () => {
  assert.deepEqual(readDetails({ name: '  New   Name ', district: '', role: 'x' }), { ok: true, set: { name: 'New Name', district: null } });
  for (const bad of [{}, { name: ' ' }, { email: 'a@b' }, { phone: 'call me' }, { phone: '12' }, { name: 'x'.repeat(151) }]) assert.equal(readDetails(bad).ok, false, JSON.stringify(bad));
  assert.equal(readDetails({ phone: '0700 000001 / 0750-000002' }).ok, true);
});
test('the same name is found whatever its dots, capitals and spaces', () => {
  assert.equal(plainName("St. Mary's  High-School"), plainName('st marys high school'));
  assert.notEqual(plainName('Kampala High'), plainName('Kampala High 2'));
  assert.ok(plainName('مدرسة النور'));
});
test('history is in words, and other actions stay out', () => {
  assert.equal(historyLine('subscription_renewed', '{"new":{"subscription_end_date":"2027-12-31"}}'), 'Renewed, until 2027-12-31');
  assert.equal(historyLine('school_suspended', { reason: 'unpaid' }), 'Suspended: unpaid');
  assert.equal(historyLine('viewed_school', null), null);
  assert.equal(historyLine('plan_assigned', 'not json'), 'plan assigned');
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { maySend, recoveryPhone } from '../password-recovery.ts';
const none = { lastMinute: 0, lastHour: 0, lastDay: 0, ipHour: 0 };
describe('sending recovery codes', () => {
  it('stops floods', () => {
    assert.ok(maySend(none)); assert.ok(maySend({ ...none, lastHour: 2, lastDay: 5, ipHour: 29 }));
    for (const x of [{ lastMinute: 1 }, { lastHour: 3 }, { lastDay: 6 }, { ipHour: 30 }]) assert.equal(maySend({ ...none, ...x }), false);
  });
  it('uses the account number, then the number on the same person', () => {
    assert.equal(recoveryPhone('0772 123456', '0700000000'), '+256772123456');
    assert.equal(recoveryPhone('', '0700000000'), '+256700000000'); assert.equal(recoveryPhone('123', '0700000000'), '+256700000000');
    assert.equal(recoveryPhone(null, undefined), null);
  });
});

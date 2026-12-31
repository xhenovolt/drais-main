import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { demoTile, parseDemo } from '../demo-students.ts';
describe('demo totals', () => {
  it('accepts whole numbers from 1 to 10 million only', () => {
    assert.equal(parseDemo('1500'), 1500); assert.equal(parseDemo(10_000_000), 10_000_000);
    for (const x of [null, '', '0', '-5', '1.5', 1.5, 'abc', 10_000_001]) assert.equal(parseDemo(x), null);
  });
  it('sends the real number to a super admin only', () => {
    assert.deepEqual(demoTile(40, 1500, true), { value: 1500, demo: true, real: 40 });
    assert.deepEqual(demoTile(40, 1500, false), { value: 1500, demo: true });
  });
  it('shows everyone the real number when off', () => assert.deepEqual(demoTile(40, null, true), { value: 40, demo: false }));
});

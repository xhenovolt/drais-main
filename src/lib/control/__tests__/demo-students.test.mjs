import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { learnersFor, parseDemo } from '../demo-students.ts';
describe('demo student total', () => {
  it('accepts whole numbers from 1 to 10 million only', () => {
    assert.equal(parseDemo('1500'), 1500); assert.equal(parseDemo(10_000_000), 10_000_000);
    for (const x of [null, '', '0', '-5', '1.5', 1.5, 'abc', 10_000_001]) assert.equal(parseDemo(x), null);
  });
  it('labels every demo number and sends the real one to a super admin only', () => {
    assert.deepEqual(learnersFor(40, 1500, true), { learners: 1500, learners_demo: true, learners_real: 40 });
    assert.deepEqual(learnersFor(40, 1500, false), { learners: 1500, learners_demo: true });
  });
  it('shows everyone the real number when off', () => assert.deepEqual(learnersFor(40, null, false), { learners: 40 }));
});

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildClassCounts } from '../insights/class-counts.ts';

const row = (classId, streamId, sex, bucket, n) => ({ classId, className: classId && `P${classId}`, streamId, streamName: streamId && `S${streamId}`, sex, bucket, n });

describe('class counts', () => {
  const r = buildClassCounts([
    row(1, 1, 'male', 'present', 10), row(1, 1, 'female', 'present', 12), row(1, 2, 'male', 'late', 3),
    row(1, 2, 'female', 'absent', 2), row(1, 2, 'unknown', 'absent', 1),
    row(2, null, 'male', 'waiting', 4), row(2, null, 'female', 'off', 5), row(2, null, 'male', 'noRecord', 7),
    row(null, null, 'female', 'present', 1),
  ]);
  it('splits present / late / absent into boys, girls and total', () => {
    const c = r.classes[0];
    assert.deepEqual(c.present, { boys: 10, girls: 12, total: 22 });
    assert.deepEqual(c.late, { boys: 3, girls: 0, total: 3 });
  });
  it('keeps learners with no gender in the total only', () => {
    assert.deepEqual(r.classes[0].absent, { boys: 0, girls: 2, total: 3 });
    assert.equal(r.unknownGender, 1);
  });
  it('streams add up to their class, classes add up to the school', () => {
    for (const k of ['present', 'late', 'absent', 'waiting', 'learners']) for (const p of ['boys', 'girls', 'total']) {
      for (const c of r.classes) assert.equal(c.streams.reduce((a, s) => a + s[k][p], 0), c[k][p]);
      assert.equal(r.classes.reduce((a, c) => a + c[k][p], 0), r.totals[k][p]);
    }
  });
  it('never counts "not yet recorded", holidays or missing records as absent', () => {
    const c = r.classes[1];
    assert.equal(c.absent.total, 0);
    assert.equal(c.waiting.total, 4);
    assert.equal(c.learners.total, 4);
    assert.equal(r.offDay, 5);
  });
  it('shows learners without a class instead of dropping them', () => assert.equal(r.classes[2].id, null));
  it('handles no rows', () => assert.equal(buildClassCounts([]).classes.length, 0));
});

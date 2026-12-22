import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCounts } from '../insights/class-counts.ts';

const row = (g, s, sex, residence, bucket, n) => ({ groupKey: g, groupName: g || null, subKey: s, subName: s || null, sex, residence, bucket, n });

describe('attendance counts', () => {
  const r = buildCounts([
    row('P1', 'A', 'male', 'day', 'present', 10), row('P1', 'A', 'female', 'boarding', 'present', 12), row('P1', 'B', 'male', 'boarding', 'late', 3),
    row('P1', 'B', 'female', 'day', 'absent', 2), row('P1', 'B', 'unknown', 'boarding', 'absent', 1),
    row('P2', '', 'male', 'day', 'waiting', 4), row('P2', '', 'female', 'day', 'off', 5), row('P2', '', 'male', 'day', 'noRecord', 7),
    row('', '', 'female', 'day', 'present', 1),
  ]);
  it('splits present / late / absent by gender, residence and total', () => {
    const c = r.groups[0];
    assert.deepEqual(c.present, { boys: 10, girls: 12, day: 10, boarding: 12, total: 22 });
    assert.deepEqual(c.late, { boys: 3, girls: 0, day: 0, boarding: 3, total: 3 });
  });
  it('keeps people with no gender out of boys/girls but in day/boarding and total', () => {
    assert.deepEqual(r.groups[0].absent, { boys: 0, girls: 2, day: 2, boarding: 1, total: 3 });
    assert.equal(r.unknownGender, 1);
  });
  it('subs add up to their group, groups to the school, day + boarding to the total', () => {
    for (const k of ['present', 'late', 'absent', 'waiting', 'people']) {
      for (const c of [r.totals, ...r.groups]) assert.equal(c[k].day + c[k].boarding, c[k].total);
      for (const p of ['boys', 'girls', 'day', 'boarding', 'total']) {
        for (const c of r.groups) assert.equal(c.subs.reduce((a, s) => a + s[k][p], 0), c[k][p]);
        assert.equal(r.groups.reduce((a, c) => a + c[k][p], 0), r.totals[k][p]);
      }
    }
  });
  it('never counts "not yet recorded", holidays or missing records as absent', () => {
    const c = r.groups[1];
    assert.equal(c.absent.total, 0);
    assert.equal(c.waiting.total, 4);
    assert.equal(c.people.total, 4);
    assert.equal(r.offDay, 5);
  });
  it('shows learners without a class instead of dropping them', () => assert.equal(r.groups[2].name, null));
  it('staff have no residence, so neither day nor boarding is filled', () => {
    const s = buildCounts([row('Science', 'Teacher', 'female', null, 'present', 6)]).groups[0].present;
    assert.deepEqual(s, { boys: 0, girls: 6, day: 0, boarding: 0, total: 6 });
  });
  it('handles no rows', () => assert.equal(buildCounts([]).groups.length, 0));
});

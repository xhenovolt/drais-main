/** What leaves the server for a parent, or for somebody who scans the code on the paper. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pruneToLearners } from '../prune.ts';

const snap = () => ({
  classes: [{ className: 'A', students: [{ studentDbId: '1' }, { studentDbId: '2' }] }, { className: 'B', students: [{ studentDbId: 3 }] }],
  fees: { 1: { balance: 5 }, 2: { balance: 7 } }, attendance: { 1: {}, 2: {} }, exams: { 1: {}, 2: {} }, customValues: { 1: {}, 2: {} },
  setup: { profiles: { p: {} }, learners: { 1: {}, 2: {} } }, audit: { secret: true },
});

test('only the learner asked for is left, in every part', () => {
  const s = snap(); pruneToLearners(s, new Set([1]), { fees: true });
  assert.deepEqual(s.classes.map(c => c.students.map(x => x.studentDbId)), [['1']]);
  for (const k of ['fees', 'attendance', 'exams', 'customValues']) assert.deepEqual(Object.keys(s[k]), ['1'], k);
  assert.deepEqual(Object.keys(s.setup.learners), ['1']);
  assert.equal(s.audit, undefined);
});
test('a code printed on paper never carries fees', () => {
  const s = snap(); pruneToLearners(s, new Set([1]), { fees: false });
  assert.equal(s.fees, undefined);
});

/** Report setup: which rules a learner follows, and what the rules do to marks. All learners here are made up. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bandFor, cleanSetup, combineMarks, newProfile, outcomeFor, profileFor, showsSubject } from '../report-setup.ts';
import { REPORT_PRESETS } from '../report-presets.ts';
import { SetupAtWork, examsFor } from '../../snapshots/apply-setup.ts';

const SCALE = [['A', 80, 100, 5], ['B', 65, 79.99, 4], ['C', 50, 64.99, 3], ['D', 40, 49.99, 2], ['E', 0, 39.99, 1]].map(([code, min, max, points]) => ({ code, label: code, descriptor: '', min, max, points, passes: true }));
const setup = profiles => ({ version: 1, profiles, extras: { fees: false, attendance: false } });
// As the database driver really sends them: big ids are text.
const row = (o) => ({ student_id: '1', class_id: '701', stream_id: null, program_id: null, curriculum_id: null, subject_id: '11', score: '60.00', grade: null, remarks: '', ...o });
const mark = (o) => ({ classId: 701, studentId: 1, subjectId: 11, resultTypeId: 1, name: 'End of Term', score: 60, grade: null, ...o });

test('without profiles every row comes back untouched', () => {
  const rows = [row({}), row({ subject_id: '12' })];
  assert.equal(new SetupAtWork(setup([]), {}, 'secular', 1).rows(rows, [], []), rows);
});

test('ids sent as text by the database still find their profile', () => {
  const p = newProfile({ id: 'a', name: 'P.5', match: { classIds: [701] } });
  const at = { type: 'secular', classId: '701', streamId: null, programId: null, curriculumId: null, resultTypeId: 1 };
  assert.equal(profileFor(setup([p]), at)?.id, 'a');
  assert.equal(profileFor(setup([p]), { ...at, classId: '702' }), null);
  assert.equal(showsSubject({ ...p, subjects: { mode: 'only', ids: [11] } }, '11'), true);
  assert.equal(showsSubject({ ...p, subjects: { mode: 'except', ids: [11] } }, '11'), false);
});

test('the most exact profile wins, and a switched off one never applies', () => {
  const all = newProfile({ id: 'all', name: 'All' }), cls = newProfile({ id: 'cls', name: 'Class', match: { classIds: [701] } });
  const at = { type: 'secular', classId: 701, streamId: null, programId: null, curriculumId: null, resultTypeId: 1 };
  assert.equal(profileFor(setup([all, cls]), at).id, 'cls');
  assert.equal(profileFor(setup([all, { ...cls, active: false }]), at).id, 'all');
});

test('each class gets its own subjects and its own grades', () => {
  const p5 = newProfile({ id: 'p5', name: 'P.5', match: { classIds: [701] }, subjects: { mode: 'except', ids: [12] } });
  const s1 = newProfile({ id: 's1', name: 'S.1', match: { classIds: [702] }, scoringModelId: 9, regrade: true });
  const w = new SetupAtWork(setup([p5, s1]), { 9: SCALE }, 'secular', 1);
  const out = w.rows([row({ grade: 'C4' }), row({ subject_id: '12' }), row({ student_id: '2', class_id: '702', grade: 'C4' }), row({ student_id: '2', class_id: '702', subject_id: '12' })], [], []);
  assert.deepEqual(out.map(r => [r.class_id, r.subject_id, r.grade]), [['701', '11', 'C4'], ['702', '11', 'C'], ['702', '12', 'C']]);
});

test('20% and 80% are joined, and a missing exam gives no mark instead of a low one', () => {
  const p = newProfile({ id: 'j', name: 'Joined', match: { classIds: [701] }, scoringModelId: 9, combine: [{ resultTypeId: 2, weight: 20 }, { resultTypeId: 1, weight: 80 }] });
  assert.equal(combineMarks(p, new Map([[2, 50], [1, 90]])), 82);
  assert.equal(combineMarks(p, new Map([[2, 50]])), null);
  assert.equal(combineMarks({ ...p, combineMissing: 'rest' }, new Map([[2, 50]])), 50);
  const w = new SetupAtWork(setup([p]), { 9: SCALE }, 'secular', 1);
  const [full, half] = w.rows([row({}), row({ subject_id: '12' })], [mark({ resultTypeId: 2, score: 50 }), mark({ score: 90 }), mark({ subjectId: 12, resultTypeId: 2, score: 50 })], []);
  assert.deepEqual([full.score, full.grade], [82, 'A']);
  assert.deepEqual([half.score, half.grade], [null, '']);
});

test('a subject with no mark entered is shown empty, never as zero', () => {
  const p = newProfile({ id: 'm', name: 'M', match: { classIds: [701] }, scoringModelId: 9, subjects: { mode: 'only', ids: [11, 12] }, missing: { label: 'AB', showUnentered: true } });
  const out = new SetupAtWork(setup([p]), { 9: SCALE }, 'secular', 1).rows([row({})], [], [{ subject_id: '12', subject_name: 'Science' }]);
  assert.equal(out.length, 2);
  assert.deepEqual([out[1].subject_name, out[1].score, out[1].grade], ['Science', null, '']);
});

test('a real zero stays a zero', () => {
  const p = newProfile({ id: 'z', name: 'Z', match: { classIds: [701] }, scoringModelId: 9, regrade: true });
  const [r] = new SetupAtWork(setup([p]), { 9: SCALE }, 'secular', 1).rows([row({ score: '0.00' })], [], []);
  assert.deepEqual([r.score, r.grade], [0, 'E']);
});

test('points: the best subjects count, or nothing when one is missing and the school asks so', () => {
  const p = newProfile({ id: 'pt', name: 'Points', aggregate: { mode: 'best', count: 2, higherIsBetter: true, outcome: 'none' } });
  const rows = [['A', 1], ['C', 2], ['B', 3]].map(([grade, subjectId]) => ({ subjectId, grade, score: 70, core: true }));
  assert.equal(outcomeFor(p, SCALE, rows).aggregate, 9);
  const strict = newProfile({ id: 's', name: 'S', aggregate: { mode: 'sum', incomplete: 'hide', outcome: 'none' } });
  assert.equal(outcomeFor(strict, SCALE, [...rows, { subjectId: 4, grade: '', score: null, core: true }]).aggregate, null);
});

test('anything wrong in the stored setup is cleaned, not obeyed', () => {
  const c = cleanSetup({ profiles: [{ name: 'X', match: { classIds: ['701', 'drop table', -4] }, subjects: { mode: 'weird', ids: 'no' } }, null], extras: { fees: 'yes' } });
  assert.deepEqual(c.profiles[0].match.classIds, [701]);
  assert.equal(c.profiles[0].subjects.mode, 'all');
  assert.deepEqual(cleanSetup(undefined).profiles, []);
});

test('every ready preset is well formed and its grades leave no gap', () => {
  for (const r of REPORT_PRESETS) {
    const p = cleanSetup(setup([newProfile({ id: 'x', ...r.profile() })])).profiles[0];
    assert.ok(p.name, r.key);
    const bands = r.scale?.bands; if (!bands) continue;
    for (let n = 0; n <= 100; n++) assert.ok(bands.some(b => n >= b.min && n <= b.max), `${r.key}: no grade for ${n}`);
  }
});

test('other exams become columns only for the learner who sat them', () => {
  const classes = [{ classId: '701', students: [{ studentDbId: '1', results: [{ subjectId: '11' }] }] }];
  const out = examsFor(classes, [mark({}), mark({ resultTypeId: 2, name: 'Mid Term', score: 44 }), mark({ studentId: 5 })], 1);
  assert.deepEqual(out, { 1: { 11: { end_of_term: { score: 60, grade: null }, mid_term: { score: 44, grade: null } } } });
});

test('a class on Primary rules keeps theology rules for its theology report', () => {
  const made = Object.fromEntries(REPORT_PRESETS.map(r => [r.key, newProfile({ id: r.key, ...r.profile() })]));
  const s = setup([{ ...made.primary, match: { ...made.primary.match, classIds: [701] } }, made.theology]);
  const at = type => profileFor(s, { type, classId: '701', streamId: null, programId: null, curriculumId: null, resultTypeId: 1 })?.id;
  assert.deepEqual([at('secular'), at('mixed'), at('theology')], ['primary', 'primary', 'theology']);
});

test('a mark between two bands still gets a grade', () => {
  const b = REPORT_PRESETS.find(r => r.key === 'primary').scale.bands;
  assert.equal(bandFor(b, 89.5)?.code, 'D2');
});

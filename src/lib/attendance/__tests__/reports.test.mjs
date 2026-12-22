import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceAndMarks, certificates, chronicAbsence, lostTime, staffPunctuality, suddenChanges, weeklySummary } from '../insights/reports.ts';

let id = 0;
const t = (present = 0, late = 0, absent = 0, o = {}) => ({ present, late, absent, lateMinutes: 0, arrivalSum: 0, arrivalDays: 0, ...o });
const p = (now, before = t(), o = {}) => { id++; return { personId: id, studentId: id, name: `P${id}`, group: 'P.1', now, before, ...o }; };

describe('chronic absence', () => {
  it('lists 10%+ of counted days missed, worst first, and marks 20%+ as severe', () => {
    const r = chronicAbsence([p(t(9, 0, 1), t(), { name: 'ten' }), p(t(19, 0, 1)), p(t(5, 3, 2), t(20), { name: 'twenty' })]);
    assert.equal(r.checked, 3);
    assert.deepEqual(r.list.map((x) => [x.name, x.missed, x.severe, x.before]), [['twenty', 20, true, 0], ['ten', 10, false, null]]);
  });
  it('does not judge a newcomer on a few days', () => assert.deepEqual(chronicAbsence([p(t(1, 0, 8))]), { checked: 0, list: [] }));
});

describe('attendance and marks', () => {
  const many = (n, now, mark, marks) => Array.from({ length: n }, () => { const x = p(now); marks.set(x.studentId, mark); return x; });
  it('compares learners at 90%+ with the rest', () => {
    const m = new Map(), rows = [...many(5, t(20), 70, m), ...many(5, t(18, 0, 2), 60, m), ...many(5, t(14, 0, 6), 45, m)];
    const r = attendanceAndMarks(rows, m);
    assert.deepEqual(r.gap, { high: 65, low: 45 });
    assert.deepEqual(r.bands.map((b) => [b.from, b.learners, b.average]), [[95, 5, 70], [90, 5, 60], [80, 0, null], [0, 5, 45]]);
  });
  it('says nothing from too few learners, and leaves out those without marks', () => {
    const m = new Map(), r = attendanceAndMarks([...many(4, t(20), 90, m), ...many(9, t(10, 0, 10), 30, m), p(t(20))], m);
    assert.equal(r.gap, null); assert.equal(r.learners.length, 13); assert.equal(r.bands[0].average, null);
  });
});

describe('staff punctuality', () => {
  it('measures on-time arrivals out of days attended, least punctual department first', () => {
    const r = staffPunctuality([
      p(t(8, 2, 5, { lateMinutes: 30, arrivalSum: 4500, arrivalDays: 10 }), t(5, 5), { group: 'Science' }), p(t(10), t(), { group: 'Arts' }), p(t(), t(5), { group: 'Arts' }),
    ]);
    assert.deepEqual(r.departments.map((d) => [d.name, d.people, d.onTime, d.before, d.avgLate, d.avgArrival]), [['Science', 1, 80, 50, 15, 450], ['Arts', 1, 100, null, null, null]]);
  });
});

describe('lost learning time', () => {
  it('adds missed days and late minutes', () => {
    const r = lostTime([p(t(8, 1, 1, { lateMinutes: 30 })), p(t(10))], 480);
    assert.deepEqual([r.total.hours, r.total.hoursEach, r.total.learners], [8.5, 4.3, 2]);
    assert.equal(r.learners.length, 1);
  });
  it('gives no hours when the length of the school day is unknown', () => assert.equal(lostTime([p(t(8, 0, 2))], null).total.hours, null));
  it('has no total without data', () => assert.equal(lostTime([], 480).total, null));
});

describe('certificates', () => {
  it('gives each person one award', () => {
    const r = certificates([p(t(20), t(10, 0, 10), { name: 'a' }), p(t(18, 2), t(), { name: 'b' }), p(t(18, 0, 2), t(12, 0, 8), { name: 'c' }), p(t(18, 0, 2), t(17, 0, 3), { name: 'd' })], 20);
    assert.deepEqual(r.map((x) => [x.name, x.award]), [['a', 'perfect'], ['b', 'full'], ['c', 'improved'], ['d', 'improved']]);
  });
  it('needs a 5-point gain, and half of the school days', () => {
    assert.deepEqual(certificates([p(t(37, 0, 3), t(18, 0, 2)), p(t(12))], 40), []);
  });
  it('awards at most 10 for improvement', () => assert.equal(certificates(Array.from({ length: 15 }, () => p(t(18, 0, 2), t(10, 0, 10))), 20).length, 10));
});

describe('weekly class summary', () => {
  it('compares with last week and names those absent or late twice', () => {
    const [c] = weeklySummary([p(t(3, 0, 2), t(5), { name: 'x' }), p(t(3, 2), t(4, 0, 1), { name: 'y' }), p(t(5), t(5)), p(t())]);
    assert.deepEqual([c.learners, c.rate, c.before, c.absences, c.lates, c.perfect], [3, 86.7, 93.3, 2, 2, 1]);
    assert.deepEqual([c.absentOften.map((x) => x.name), c.lateOften.map((x) => x.name)], [['x'], ['y']]);
  });
});

describe('sudden changes', () => {
  it('flags someone far from their own usual, not someone who is always like that', () => {
    const r = suddenChanges([p(t(2, 0, 3), t(19, 0, 1), { name: 'new' }), p(t(2, 0, 3), t(8, 0, 12), { name: 'always' }), p(t(1, 4), t(20), { name: 'late' }), p(t(3, 0, 2), t(20)), p(t(0, 0, 5), t(5))]);
    assert.deepEqual(r.people.map((x) => [x.name, x.what, x.recent, x.usual]), [['new', 'absent', 3, 5], ['late', 'late', 4, 0]]);
  });
  it('flags a class of 10 or more that drops 10 points', () => {
    const cls = (n, group) => Array.from({ length: n }, () => p(t(4, 0, 1), t(20), { group }));
    assert.deepEqual(suddenChanges([...cls(10, 'P.5'), ...cls(9, 'P.6')]).classes, [{ name: 'P.5', now: 80, before: 100 }]);
  });
});

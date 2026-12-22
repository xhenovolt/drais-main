import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyFilter, breakdown, findings, patterns, rates, review, specialDays } from '../insights/group.ts';

const row = (date, present, absent, o = {}) => ({ date, classId: 1, className: 'P.1', streamId: null, streamName: null, sex: 'male', boarding: false, present, late: 0, absent, ...o });
/** n school days (Mon–Fri) from a Monday */
const days = (from, n) => Array.from({ length: n * 2 }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10)).filter((d) => ![0, 6].includes(new Date(d).getUTCDay())).slice(0, n);
const cal = (o = {}) => ({ days: [], holidays: [], terms: [], exams: new Set(), today: '2026-12-22', ...o });

describe('rates and filters', () => {
  it('late counts as attending', () => assert.deepEqual(rates([row('2026-10-05', 7, 2, { late: 1 })]), { days: 1, counted: 10, rate: 80, late: 10, absent: 20 }));
  it('has no rate without data', () => assert.equal(rates([]).rate, null));
  it('filters by class and gender', () => {
    const rows = [row('2026-10-05', 1, 0), row('2026-10-05', 1, 0, { classId: 2 }), row('2026-10-05', 1, 0, { sex: 'female' })];
    assert.equal(applyFilter(rows, { classId: 1, sex: 'male' }).length, 1);
  });
});

describe('breakdown and review', () => {
  const cls = (id, p, a, ds) => ds.map((d) => row(d, p, a, { classId: id, className: `P.${id}` }));
  const now = days('2026-10-05', 5), old = days('2026-06-01', 5);
  const groups = breakdown('class', [...cls(1, 9, 1, now), ...cls(2, 6, 4, now), ...cls(3, 8, 2, now), ...cls(4, 1, 1, now)], [...cls(1, 7, 3, old), ...cls(2, 9, 1, old), ...cls(3, 8, 2, old)], []);
  it('compares each class with its own previous period', () => {
    assert.deepEqual(groups.map((g) => [g.name, g.learners, g.now.rate, g.before, g.change]), [['P.1', 10, 90, 70, 20], ['P.2', 10, 60, 90, -30], ['P.3', 10, 80, 80, 0], ['P.4', 2, 50, null, null]]);
  });
  it('names best, worst, improved and declined, leaving out tiny classes', () => {
    const r = review(groups);
    assert.deepEqual([r.best.name, r.worst.name, r.improved.name, r.declined.name], ['P.1', 'P.2', 'P.1', 'P.2']);
  });
  it('names nobody when there is one group, or all are equal', () => {
    assert.equal(review(breakdown('class', cls(1, 9, 1, now), [], [])).best, null);
    assert.equal(review(breakdown('class', [...cls(1, 9, 1, now), ...cls(2, 9, 1, now)], [], [])).worst, null);
  });
  it('keeps streams of different classes apart', () => {
    const g = breakdown('stream', [row('2026-10-05', 1, 0, { streamId: 5, streamName: 'Blue' }), row('2026-10-05', 1, 0, { classId: 2, className: 'P.2', streamId: 6, streamName: 'Blue' })], [], []);
    assert.deepEqual(g.map((x) => x.name), ['P.1 Blue', 'P.2 Blue']);
  });
});

describe('special days', () => {
  it('finds the days around a holiday, across a weekend but not across a term break', () => {
    const s = specialDays(cal({ days: ['2026-10-08', '2026-10-12', '2026-12-04'], holidays: ['2026-10-09', '2026-12-25'] }));
    assert.deepEqual([[...s.beforeHoliday], [...s.afterHoliday]], [['2026-10-08'], ['2026-10-12']]);
  });
  it('finds the first and last calendar week of a term, the last only once the term is over', () => {
    const ds = days('2026-09-14', 60), term = [{ start: '2026-09-14', end: '2026-12-04' }];
    const s = specialDays(cal({ days: ds, terms: term }));
    assert.deepEqual([[...s.firstWeek], [...s.lastWeek]], [days('2026-09-14', 5), days('2026-11-30', 5)]);
    assert.equal(specialDays(cal({ days: ds, terms: term, today: '2026-12-01' })).lastWeek.size, 0);
  });
  it('counts an exam only for the class that sat it', () => {
    const p = patterns([row('2026-10-05', 10, 0), row('2026-10-05', 0, 10, { classId: 2 })], cal({ days: ['2026-10-05'], exams: new Set(['2026-10-05|1']) }));
    assert.deepEqual(p.events.map((e) => [e.key, e.absent]), [['exam', 0]]); assert.equal(p.ordinary.absent, 100);
  });
});

describe('findings', () => {
  const ds = days('2026-10-05', 20);
  const run = (rows, before = null, o = {}) => findings(rates(rows), before, patterns(rows, cal({ days: ds, ...o })), breakdown('gender', rows, [], []));
  it('says what changed, the worst weekday, and the gap between boys and girls', () => {
    const rows = ds.flatMap((d) => { const mon = new Date(d).getUTCDay() === 1; return [row(d, mon ? 10 : 18, mon ? 10 : 2), row(d, 20, 0, { sex: 'female' })]; });
    assert.deepEqual(run(rows, { days: 20, counted: 800, rate: 97, late: 0, absent: 3 }), [
      { code: 'fell', now: 91, before: 97 }, { code: 'weekday', key: '0', now: 25, before: 9 }, { code: 'gender', key: 'male', now: 82, before: 100 }]);
  });
  it('mentions holidays only when two of them show it', () => {
    const rows = ds.map((d) => row(d, d === '2026-10-08' || d === '2026-10-22' ? 5 : 10, d === '2026-10-08' || d === '2026-10-22' ? 5 : 0));
    assert.ok(run(rows, null, { holidays: ['2026-10-09', '2026-10-23'] }).some((f) => f.code === 'event' && f.key === 'beforeHoliday'));
    assert.ok(!run(rows, null, { holidays: ['2026-10-09'] }).some((f) => f.code === 'event'));
  });
  it('says so when there is too little data', () => assert.deepEqual(run([row('2026-10-05', 5, 5)]), [{ code: 'notEnough' }]));
});

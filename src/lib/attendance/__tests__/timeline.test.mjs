import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDays, commonWeekday, describe as say, nextAnchor, periodFor, previousPeriod, sameTermLastYear, summarize } from '../insights/timeline.ts';

const T = (id, start, end) => ({ id, name: `T${id}`, start, end });
const terms = [T(1, '2025-09-15', '2025-12-05'), T(2, '2026-02-10', '2026-05-01'), T(3, '2026-05-25', '2026-08-21'), T(4, '2026-09-14', '2026-12-04')];
const span = (p) => [p.from, p.to];
const day = (date, kind, arrivalMin = null) => ({ date, kind, arrivalMin });

describe('periods', () => {
  it('weeks start on Monday, months handle leap years', () => {
    assert.deepEqual(span(periodFor('week', '2026-10-11', terms)), ['2026-10-05', '2026-10-11']);
    assert.deepEqual(span(periodFor('month', '2028-02-10', terms)), ['2028-02-01', '2028-02-29']);
  });
  it('during a break, "term" is the one just finished', () => assert.equal(periodFor('term', '2026-12-22', terms).termName, 'T4'));
  it('steps back and forward', () => {
    const t4 = periodFor('term', '2026-10-01', terms);
    assert.equal(previousPeriod(t4, terms).termName, 'T3');
    assert.equal(previousPeriod(periodFor('term', '2025-10-01', terms), terms), null);
    assert.equal(nextAnchor(t4, terms, '2026-12-22'), null);
    assert.equal(nextAnchor(periodFor('term', '2026-06-01', terms), terms, '2026-12-22'), '2026-09-14');
    assert.equal(nextAnchor(periodFor('month', '2026-12-01', terms), terms, '2026-12-22'), null);
  });
  it('finds the same term last year only when it exists', () => {
    assert.equal(sameTermLastYear(periodFor('term', '2026-10-01', terms), terms).termName, 'T1');
    assert.equal(sameTermLastYear(periodFor('term', '2026-06-01', terms), terms), null);
  });
  it('has no term without term dates', () => assert.equal(periodFor('term', '2026-10-01', []), null));
});

describe('summary', () => {
  it('counts late as attended, averages known arrivals, carries absences across a weekend', () => {
    const s = summarize([day('2026-10-01', 'late', 500), day('2026-10-02', 'absent'), day('2026-10-03', 'off'), day('2026-10-04', 'off'), day('2026-10-05', 'absent'), day('2026-10-06', 'present', 440), day('2026-10-07', 'present'), day('2026-10-09', 'holiday')]);
    assert.deepEqual([s.days, s.present, s.late, s.absent, s.rate, s.avgArrivalMin, s.longestAbsence], [5, 2, 1, 2, 60, 470, 2]);
    assert.equal(s.absentByWeekday[4], 1); // Friday
  });
  it('has no rate without data', () => assert.equal(summarize([]).rate, null));
  it('names a common weekday only when it is clear', () => {
    assert.equal(commonWeekday([4, 1, 1, 0, 0, 0, 0]), 0);
    assert.equal(commonWeekday([2, 0, 0, 0, 0, 0, 0]), null); // too few
    assert.equal(commonWeekday([2, 2, 0, 0, 0, 0, 0]), null); // tie
    assert.equal(commonWeekday([2, 1, 1, 1, 1, 0, 0]), null); // spread out
  });
});

describe('plain-language notes', () => {
  const s = (present, absent, wd = [0, 0, 0, 0, 0, 0, 0]) => ({ days: present + absent, present, late: 0, absent, rate: Math.round((present / (present + absent)) * 1000) / 10, avgArrivalMin: null, longestAbsence: 0, absentByWeekday: wd, lateByWeekday: Array(7).fill(0) });
  const codes = (...a) => say(...a).map((n) => n.code);
  it('says what fell, from what to what, and on which day', () => {
    assert.deepEqual(say(s(81, 19, [15, 1, 1, 1, 1, 0, 0]), s(94, 6), 'term'), [{ code: 'fell', now: 81, before: 94 }, { code: 'absentDay', weekday: 0 }]);
  });
  it('ignores tiny changes', () => assert.deepEqual(codes(s(945, 55), s(94, 6), 'term'), ['steady']));
  it('does not compare with too little data', () => {
    assert.deepEqual(codes(s(3, 1), s(90, 10), 'term'), ['notEnough']);
    assert.deepEqual(codes(s(18, 2), s(3, 1), 'term'), ['only']);
    assert.deepEqual(codes(s(18, 2), null, 'term'), ['only']);
  });
  it('praises a perfect record', () => assert.deepEqual(codes(s(20, 0), s(15, 5), 'term'), ['rose', 'perfect']));
});

describe('calendar days', () => {
  const ctx = (o = {}) => ({
    today: '2026-10-14', joined: null, holidays: new Map([['2026-10-09', { name: 'Independence Day', key: 'independence' }]]),
    isBreak: () => false, isWorkingDay: (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()), ranOn: (d) => d !== '2026-10-06', ...o,
  });
  const rec = (date, status, arrivalMin = null, lateMinutes = 0) => ({ date, status, arrivalMin, lateMinutes });
  const kinds = (recs, o, from = '2026-10-05', to = '2026-10-16') => Object.fromEntries(buildDays(from, to, recs, ctx(o)).map((d) => [d.date.slice(8), d.kind]));
  it('marks each kind of day', () => {
    const k = kinds([rec('2026-10-05', 'present', 440), rec('2026-10-06', 'absent'), rec('2026-10-07', 'late', 500, 20), rec('2026-10-08', 'absent'), rec('2026-10-09', 'absent'), rec('2026-10-12', 'half_day', 450)]);
    assert.deepEqual(k, { '05': 'present', '06': 'off' /* devices down */, '07': 'late', '08': 'absent', '09': 'holiday', 10: 'off', 11: 'off', 12: 'present', 13: 'none', 14: 'none', 15: 'future', 16: 'future' });
  });
  it('shows someone who came in on a holiday', () => assert.deepEqual(kinds([rec('2026-10-09', 'late', 500, 5)], {}, '2026-10-09', '2026-10-09'), { '09': 'late' }));
  it('does not blame a mid-term joiner for days before joining', () => {
    assert.deepEqual(kinds([rec('2026-10-07', 'absent'), rec('2026-10-08', 'absent')], { joined: '2026-10-08' }, '2026-10-07', '2026-10-08'), { '07': 'off', '08': 'absent' });
  });
  it('counts nothing during a break, but keeps Saturday attendance', () => {
    assert.deepEqual(kinds([rec('2026-10-08', 'absent')], { isBreak: () => true }, '2026-10-08', '2026-10-08'), { '08': 'off' });
    assert.deepEqual(kinds([rec('2026-10-10', 'present', 480)], {}, '2026-10-10', '2026-10-10'), { 10: 'present' });
  });
});

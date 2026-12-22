import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRecap, greetingFor, holidayState, mostImproved } from '../insights/holiday.ts';
import { likelyReopening } from '../insights/school-calendar.ts';

const T3 = { id: 3, name: 'Term 3', start: '2026-09-14', end: '2026-12-04' }; // Mon – Fri
const T1 = { id: 4, name: 'Term 1', start: '2027-02-01', end: '2027-04-30' }; // Monday
const st = (day, terms = [T3, T1], hol = [], mask = 31) => holidayState(day, terms, hol, mask);
const h = (date, name) => ({ date, name });

describe('holiday state', () => {
  it('is on between terms and counts down to the first day of next term', () => {
    const s = st('2026-12-22');
    assert.deepEqual([s.kind, s.reopens, s.daysLeft, s.lastTerm.id], ['break', '2027-02-01', 41, 3]);
  });
  it('is off during term, on its first and last day, and on term-time weekends', () => {
    for (const d of ['2026-09-14', '2026-12-04', '2026-10-10', '2027-02-01']) assert.equal(st(d).kind, 'none');
  });
  it('starts the day after term ends and says 1 day left on the eve of reopening', () => {
    assert.equal(st('2026-12-05').kind, 'break');
    assert.equal(st('2027-01-31').daysLeft, 1);
  });
  it('a holiday during term reopens on the next school day, skipping weekends and more holidays', () => {
    assert.equal(st('2026-10-09', [T3, T1], [h('2026-10-09', 'Independence Day')]).reopens, '2026-10-12'); // Friday
    const s = st('2026-10-09', [T3, T1], [h('2026-10-09', 'Independence Day'), h('2026-10-12', 'Extra')]);
    assert.deepEqual([s.kind, s.reopens, s.greeting], ['holiday', '2026-10-13', 'independence']);
  });
  it('respects schools that work on Saturday', () => assert.equal(st('2026-10-09', [T3], [h('2026-10-09', 'X')], 63).reopens, '2026-10-10'));
  it('a holiday on the last day of term reopens next term', () => {
    assert.equal(st('2026-12-04', [T3, T1], [h('2026-12-04', 'X')]).reopens, '2027-02-01');
  });
  it('skips a holiday or weekend at the start of next term', () => {
    assert.equal(st('2026-12-22', [T3, T1], [h('2027-02-01', 'X')]).reopens, '2027-02-02');
    assert.equal(st('2026-12-22', [T3, { ...T1, start: '2027-01-30' }]).reopens, '2027-02-01');
  });
  it('does not invent a reopening date when next term has none', () => {
    const s = st('2026-12-22', [T3]);
    assert.deepEqual([s.kind, s.reopens, s.daysLeft], ['break', null, null]);
  });
  it('stays off when term dates were never entered or are long out of date', () => {
    assert.equal(st('2026-12-22', []).kind, 'none');
    assert.equal(st('2027-06-01', [T3]).kind, 'none');
    assert.equal(st('2026-12-22', [{ ...T3, end: '2026-05-01', start: '2026-02-01' }, T1]).kind, 'none');
  });
  it('uses the general greeting unless the school named the holiday', () => {
    assert.equal(st('2026-12-25').greeting, 'general');
    assert.equal(st('2026-12-25', [T3, T1], [h('2026-12-25', 'Christmas Day')]).greeting, 'christmas');
    assert.equal(greetingFor('Eid al-Fitr'), 'eid');
    assert.equal(greetingFor('Idd el Fitri'), 'eid');
    assert.equal(greetingFor('President visit'), 'general');
  });
});

const p = (name, className, a1, n1, a2, n2, current = true) => ({ name, className, current, attended1: a1, expected1: n1, attended2: a2, expected2: n2 });
describe('last term recap', () => {
  it('needs 10 days in each half and a 5-point gain, and leaves out people who left', () => {
    const r = mostImproved([p('Big', 'A', 5, 10, 10, 10), p('Small', 'A', 9, 10, 18, 20), p('Short', 'A', 0, 9, 10, 10), p('Left', 'A', 0, 10, 10, 10, false), p('Mid', 'B', 7, 10, 9, 10)]);
    assert.deepEqual(r.map((x) => [x.name, x.from, x.to]), [['Big', 50, 100], ['Mid', 70, 90]]);
  });
  it('rates by days, not by averaging people, and ranks only classes of 5 or more', () => {
    const five = (c, a) => Array.from({ length: 5 }, (_, i) => p(`${c}${i}`, c, a, 10, a, 10));
    const r = buildRecap([...five('P.1', 8), ...five('P.2', 9), p('Solo', 'Tiny', 10, 10, 10, 10)]);
    assert.equal(r.rate, 86.4); // 190 of 220
    assert.deepEqual(r.bestClasses, [{ name: 'P.2', rate: 90 }, { name: 'P.1', rate: 80 }]);
  });
  it('gives nothing when there is no data', () => assert.equal(buildRecap([]), null));
});

describe('most likely reopening', () => {
  const likely = (terms, ug = true) => (end) => likelyReopening(end, terms, ug);
  it("uses the school's own date first", () => {
    const own = { ...T1, start: '2027-02-08' };
    const s = holidayState('2026-12-22', [T3, own], [], 31, likely([T3, own]));
    assert.deepEqual([s.reopens, s.reopenSource], ['2027-02-08', 'system']);
  });
  it('then the published Ministry calendar', () => {
    const s = holidayState('2026-12-22', [T3], [], 31, likely([T3]));
    assert.deepEqual([s.reopens, s.reopenSource, s.daysLeft], ['2027-02-01', 'ministry', 41]);
    assert.equal(likelyReopening('2027-04-30', [], true).date, '2027-05-24');
    assert.equal(likelyReopening('2027-08-20', [], true).date, '2027-09-13');
  });
  it('then the usual pattern, which matches the 2025 and 2026 calendars', () => {
    assert.deepEqual(['2025-05-02', '2025-08-22', '2025-12-05', '2026-05-01', '2026-08-21'].map((e) => likelyReopening(e, [], true).date),
      ['2025-05-26', '2025-09-15', '2026-02-02', '2026-05-25', '2026-09-14']);
  });
  it("prefers this school's own habit over the general pattern when nothing is published", () => {
    assert.deepEqual(likelyReopening('2027-12-03', [{ ...T1, start: '2027-02-08' }], true), { date: '2028-02-07', source: 'estimate' });
  });
  it('outside Uganda relies on past terms only', () => {
    assert.equal(likelyReopening('2026-12-04', [T3], false), null);
    assert.equal(likelyReopening('2026-12-04', [{ ...T1, start: '2026-01-12' }], false).date, '2027-01-11');
  });
  it('says nothing once the likely date has passed', () => assert.equal(holidayState('2027-02-05', [T3], [], 31, likely([T3])).reopens, null));
});

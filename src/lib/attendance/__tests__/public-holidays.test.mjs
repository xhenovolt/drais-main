import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOpenHolidays } from '../insights/open-holidays.ts';
import { publicHolidays, publicHolidaysBetween, publicKeyOf } from '../insights/public-holidays.ts';
import { holidayState, isBetweenTerms } from '../insights/holiday.ts';

const on = (y, key) => publicHolidays(y).find((h) => h.key === key);
describe('Uganda public holidays', () => {
  it('has the 14 public holidays of 2026 and 2027, in date order', () => {
    for (const y of [2026, 2027]) {
      const l = publicHolidays(y);
      assert.equal(new Set(l.map((h) => h.key)).size, 14);
      assert.deepEqual(l.map((h) => h.date), l.map((h) => h.date).sort());
    }
  });
  it('moves Good Friday and Easter Monday correctly', () => {
    for (const [y, fri, mon] of [[2024, '03-29', '04-01'], [2025, '04-18', '04-21'], [2026, '04-03', '04-06'], [2027, '03-26', '03-29'], [2038, '04-23', '04-26']]) {
      assert.equal(on(y, 'goodFriday').date, `${y}-${fri}`); assert.equal(on(y, 'easterMonday').date, `${y}-${mon}`);
    }
  });
  it('expects both Eids of 2026 on the published dates, marked as expected', () => {
    assert.deepEqual([on(2026, 'eidFitr').date, on(2026, 'eidFitr').expected], ['2026-03-20', true]);
    assert.equal(on(2026, 'eidAdha').date, '2026-05-27');
    assert.equal(on(2026, 'independence').expected, false);
  });
  it("lets the school's confirmed Eid replace the expected one, and its own entry replace the same day", () => {
    const l = publicHolidaysBetween('2026-01-01', '2026-12-31', [{ date: '2026-03-21', name: 'Idd el-Fitr' }, { date: '2026-10-09', name: 'Uhuru' }]);
    assert.ok(!l.some((h) => h.key === 'eidFitr') && !l.some((h) => h.key === 'independence') && l.some((h) => h.key === 'eidAdha'));
  });
  it('covers ranges across two years', () => {
    assert.deepEqual(publicHolidaysBetween('2026-12-20', '2027-01-05', []).map((h) => h.key), ['christmas', 'boxing', 'newYear']);
  });
  it('gives the banner the right greeting and the next school day', () => {
    const term = [{ id: 1, name: 'T3', start: '2026-09-14', end: '2026-12-04' }];
    const s = holidayState('2026-10-09', term, publicHolidays(2026), 31);
    assert.deepEqual([s.kind, s.publicKey, s.greeting, s.reopens], ['holiday', 'independence', 'independence', '2026-10-12']);
  });
  it('knows a break between terms from a term, and from badly kept dates', () => {
    const t = [{ id: 1, name: '', start: '2026-05-25', end: '2026-08-21' }, { id: 2, name: '', start: '2026-09-14', end: '2026-12-04' }];
    assert.deepEqual(['2026-08-30', '2026-09-14', '2026-12-10', '2026-05-01'].map((d) => isBetweenTerms(d, t)), [true, false, false, false]);
  });
});

describe('staying open on a holiday', () => {
  it("links a school's own entry to the public holiday it stands for", () => {
    assert.equal(publicKeyOf({ date: '2026-03-21', name: 'Idd el-Fitr' }), 'eidFitr');
    assert.equal(publicKeyOf({ date: '2026-05-28', name: 'Eid' }), 'eidAdha');
    assert.equal(publicKeyOf({ date: '2026-10-09', name: 'Uhuru' }), 'independence');
    assert.equal(publicKeyOf({ date: '2026-03-21', name: 'Sports day' }), null);
  });
  it('reads the saved list, and treats anything broken as "closed on every holiday"', () => {
    assert.deepEqual([...parseOpenHolidays('["eidFitr","id:4",7]')], ['eidFitr', 'id:4']);
    for (const bad of [null, '', '{}', 'oops']) assert.equal(parseOpenHolidays(bad).size, 0);
  });
});

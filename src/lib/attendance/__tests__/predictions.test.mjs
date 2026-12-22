import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkAccuracy, cleanSettings, DEFAULTS, forecast, forecastOpening, openingsOf, rankLists } from '../insights/predictions.ts';

const S = DEFAULTS;
/** n school days (Mon–Fri) ending the Friday before Monday 2026-10-12; f(date, index, weekday 1–5) gives the outcome */
const past = (n, f, earlyBy = null) => {
  const out = [];
  for (let t = Date.parse('2026-10-09T00:00:00Z'); out.length < n; t -= 864e5) { const d = new Date(t); if (![0, 6].includes(d.getUTCDay())) out.unshift(d.toISOString().slice(0, 10)); }
  return out.map((date, i) => ({ date, outcome: f(date, i, new Date(date).getUTCDay()), earlyBy: typeof earlyBy === 'function' ? earlyBy(i) : earlyBy }));
};
const MON = '2026-10-12', TUE = '2026-10-13';

describe('settings', () => {
  it('uses defaults for anything broken and keeps values in range', () => {
    assert.deepEqual(cleanSettings(null), S);
    assert.deepEqual(cleanSettings({ minChance: 500, minDays: '15', atRiskRate: '', earlyMinutes: 'x' }), { ...S, minChance: 90, minDays: 15 });
  });
  it('never asks for more days than the history holds', () => assert.equal(cleanSettings({ lookbackWeeks: 4, minDays: 60 }).minDays, 20));
});

describe('one person', () => {
  it('says nothing without enough history', () => assert.deepEqual(forecast(past(19, () => 'late'), MON, S), { days: 19, enough: false }));
  it('uses only days before the target', () => assert.equal(forecast(past(20, () => 'present'), '2026-10-09', S).enough, false));
  it('learns the weekday: always absent on Mondays', () => {
    const days = past(40, (_, __, wd) => (wd === 1 ? 'absent' : 'present'));
    const mon = forecast(days, MON, S).absent, tue = forecast(days, TUE, S).absent;
    assert.ok(mon.chance >= 65 && tue.chance <= 15, `${mon.chance} ${tue.chance}`);
    assert.equal(mon.confidence, 'high'); assert.deepEqual(mon.reasons[0], { code: 'weekday', a: 5, b: 5 });
  });
  it('recent days weigh more than old ones', () => {
    const now = forecast(past(40, (_, i) => (i >= 30 ? 'late' : 'present')), MON, S).late.chance, then = forecast(past(40, (_, i) => (i < 10 ? 'late' : 'present')), MON, S).late.chance;
    assert.ok(now > then + 20, `${now} ${then}`);
  });
  it('reports a running absence', () => assert.deepEqual(forecast(past(30, (_, i) => (i >= 26 ? 'absent' : 'present')), MON, S).absent.reasons[0], { code: 'streak', a: 4 }));
  it('estimates early arrival only when arrival and deadline are known', () => {
    assert.equal(forecast(past(30, () => 'present'), MON, S).early, undefined);
    assert.equal(forecast(past(30, () => 'present', 20), MON, S).early.chance, 100);
    assert.equal(forecast(past(30, () => 'present', 10), MON, S).early.chance, 0);
  });
  it('sees improvement and decline over 20 school days', () => {
    const up = forecast(past(40, (_, i) => (i < 20 && i % 2 ? 'absent' : 'present')), MON, S), down = forecast(past(40, (_, i) => (i >= 20 && i % 2 ? 'absent' : 'present')), MON, S);
    assert.deepEqual(up.improving.reasons, [{ code: 'trendUp', a: 50, b: 100 }]); assert.equal(up.atRisk, undefined);
    assert.deepEqual(down.atRisk.reasons.map((r) => r.code), ['trendDown', 'lowRate']); assert.equal(down.improving, undefined);
  });
  it('a reliable person is on no list', () => {
    const l = rankLists([{ who: { personId: 1, name: 'A', group: null }, f: forecast(past(40, () => 'present'), MON, S) }], S);
    assert.deepEqual(Object.values(l).map((x) => x.length), [0, 0, 0, 0, 0, 0]);
  });
});

describe('lists', () => {
  it('ranks by chance and separates people without enough history', () => {
    const p = (name, days) => ({ who: { personId: 1, name, group: 'P.1' }, f: forecast(days, MON, S) });
    const l = rankLists([p('some', past(40, (_, i) => (i % 2 ? 'late' : 'present'))), p('always', past(40, () => 'late')), p('new', past(5, () => 'late'))], S);
    assert.deepEqual(l.late.map((x) => x.name), ['always', 'some']); assert.deepEqual(l.notEnough.map((x) => [x.name, x.days]), [['new', 5]]);
  });
});

describe('accuracy check', () => {
  it('compares listed people with everybody', () => {
    const people = [...Array.from({ length: 5 }, () => past(40, () => 'absent')), ...Array.from({ length: 15 }, () => past(40, () => 'present'))];
    assert.deepEqual(checkAccuracy(people, 'absent', S), { days: 10, listed: 50, right: 100, everyone: 25 });
  });
  it('stays silent when too few people were listed', () => assert.equal(checkAccuracy([past(40, () => 'absent')], 'absent', S), null));
});

describe('opening day', () => {
  const terms = [{ first: '2026-02-02' }, { first: '2026-05-25' }, { first: '2026-09-14' }], d = (date, outcome) => ({ date, outcome, earlyBy: null });
  it('needs two earlier openings', () => assert.equal(forecastOpening([{ first: '2026-02-02', came: '2026-02-02' }]).when, 'notEnough'));
  it('groups by how the person usually reports', () => {
    const on = { first: '2026-02-02', came: '2026-02-02' }, late = { first: '2026-05-25', came: '2026-05-29' };
    assert.deepEqual(forecastOpening([on, on, late]), { when: 'dayOne', onTime: 2, of: 3, delay: 4, confidence: 'medium' });
    assert.equal(forecastOpening([on, late]).when, 'late');
  });
  it('leaves out a term the person may not have belonged to yet', () => {
    assert.deepEqual(openingsOf(terms, [d('2026-02-10', 'present'), d('2026-05-25', 'absent'), d('2026-05-27', 'late'), d('2026-09-14', 'present')]),
      [{ first: '2026-05-25', came: '2026-05-27' }, { first: '2026-09-14', came: '2026-09-14' }]);
  });
  it('does not mistake someone who never came for a late reporter', () => assert.deepEqual(openingsOf([terms[0]], [d('2026-02-02', 'absent'), d('2026-05-25', 'present')]), []));
});

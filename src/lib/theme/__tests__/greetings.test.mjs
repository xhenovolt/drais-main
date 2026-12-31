import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanGreetings, DEFAULT_GREETINGS, greetingFor, kampalaToday, occasions } from '@/lib/theme/greetings';

const t = (d, s) => greetingFor(d, s)?.title ?? null;
describe('login greetings', () => {
  it('New Year week, then back to normal', () => {
    for (const d of ['2027-01-01', '2027-01-04', '2027-01-07']) assert.equal(t(d), 'Happy New Year 2027!');
    assert.equal(t('2027-01-08'), null);
    assert.equal(t('2026-12-31'), "Happy New Year's Eve!");
    assert.match(greetingFor('2026-12-31').text, /2026.*2027/);
  });
  it('Christmas, Easter, Eid and national days', () => {
    assert.equal(t('2026-12-19'), null); assert.equal(t('2026-12-20'), 'Merry Christmas!'); assert.equal(t('2026-12-25'), 'Merry Christmas!');
    assert.equal(t('2026-12-26'), 'Happy Boxing Day!'); assert.equal(t('2026-12-28'), 'Compliments of the season!');
    assert.equal(t('2027-03-26'), 'A blessed Good Friday'); for (const d of ['2027-03-27', '2027-03-28', '2027-03-29']) assert.equal(t(d), 'Happy Easter!');
    assert.equal(t('2027-10-09'), 'Happy Independence Day, Uganda!');
    const eid = occasions(2027).find((o) => o.id === 'eidFitr'); assert.equal(t(eid.from), 'Eid Mubarak!');
    assert.equal(t('2027-07-20'), null);
  });
  it('the day changes at midnight in Kampala', () => {
    assert.equal(kampalaToday(Date.parse('2026-12-31T20:59:59Z')), '2026-12-31'); assert.equal(kampalaToday(Date.parse('2026-12-31T21:00:00Z')), '2027-01-01');
  });
  it('a custom message comes first; occasions can be switched off', () => {
    const custom = [{ title: 'Welcome to Term 1', text: '', from: '2027-01-05', to: '2027-02-05' }];
    assert.equal(t('2027-01-05', { ...DEFAULT_GREETINGS, custom }), 'Welcome to Term 1');
    assert.equal(t('2027-01-05', { ...DEFAULT_GREETINGS, on: false, custom }), 'Welcome to Term 1');
    assert.equal(t('2027-01-01', { ...DEFAULT_GREETINGS, off: ['newYear'] }), null); assert.equal(t('2027-01-01', { ...DEFAULT_GREETINGS, on: false }), null);
    assert.equal(greetingFor('2027-01-01', { ...DEFAULT_GREETINGS, animate: false }).decor, null);
  });
  it('keeps only valid settings', () => {
    assert.deepEqual(cleanGreetings(null), DEFAULT_GREETINGS);
    const s = cleanGreetings({ on: false, off: ['christmas', 'christmas', 'x', 3], custom: [{ title: 'A', from: '2027-02-30', to: '2027-03-01' }, { title: 'B', from: '2027-03-02', to: '2027-03-01' }, { title: ' C\n', text: 5, from: '2027-03-01', to: '2027-03-01' }] });
    assert.deepEqual(s, { on: false, animate: true, off: ['christmas'], custom: [{ title: 'C', text: '', from: '2027-03-01', to: '2027-03-01' }] });
  });
});

/** The staff guide must keep telling the truth: its numbers are checked against the limits the code really uses. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../insights/reports.ts';
import * as G from '../insights/group.ts';
import { DEFAULTS as P } from '../insights/predictions.ts';

const root = new URL('../../../', import.meta.url), read = (f) => readFileSync(new URL(f, root), 'utf8');
const guide = (l) => JSON.parse(read(`locales/${l}.json`)).attendanceGuide;
const LIMITS = {
  'reports.p1': [R.CHRONIC, R.SEVERE, R.MIN_DAYS], 'reports.p2': [R.RECENT_DAYS, R.USUAL_DAYS], 'reports.p4': [R.MIN_GROUP], 'reports.p7': [R.MAX_IMPROVED, R.MIN_GAIN, R.MIN_DAYS],
  'groups.p2': [G.MIN_LEARNERS], 'predictions.p2': [P.lookbackWeeks], 'predictions.p3': [P.minDays], 'predictions.p4': [P.minChance, P.earlyMinutes], 'predictions.p5': [P.trendChange, P.atRiskRate],
};
describe('attendance guide', () => {
  for (const l of ['en', 'ar']) {
    it(`states the real limits (${l})`, () => {
      for (const [key, limits] of Object.entries(LIMITS)) {
        const [s, p] = key.split('.'), numbers = guide(l)[s][p].match(/\d+/g).map(Number);
        for (const n of limits) assert.ok(numbers.includes(n), `${l} ${key} should mention ${n}`);
      }
    });
    it(`shows every point that is written (${l})`, () => {
      const shown = Object.fromEntries([...read('app/attendance/guide/page.tsx').matchAll(/\['(\w+)', (\d+)/g)].map((m) => [m[1], Number(m[2])]));
      const written = Object.fromEntries(Object.entries(guide(l)).filter(([, v]) => typeof v === 'object').map(([k, v]) => [k, Object.keys(v).length - 1]));
      assert.deepEqual(shown, written);
    });
  }
});

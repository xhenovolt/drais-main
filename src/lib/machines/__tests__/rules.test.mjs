import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { claimAnswer, cleanSerial, covered, feeCovers, feeEnd, keyAccepted, machineState } from '../rules.ts';
import { MACHINE_ALTERS, MACHINE_TABLES } from '../schema.ts';
import { schoolState } from '../../subscriptions/rules.ts';

const read = (p) => readFileSync(new URL(`../../../../${p}`, import.meta.url), 'utf8');
const D = '2027-03-10';
const m = (sn, x = {}) => ({ sn, status: 'active', deleted: false, schoolId: 1, allowedUntil: null, feePaidUntil: null, ...x });
const school = (end, status = 'active') => schoolState({ subscription_status: status, subscription_end_date: end }, D);
const say = (x, s = school('2027-06-01'), ok = true) => { const r = machineState(m('A', x), s, ok, D); return `${r.state}:${r.reason ?? ''}`; };

describe('may a machine count scans', () => {
  it('works while the subscription is active or in the grace period, stops after it, and works again after renewal', () => {
    assert.equal(say({}, school('2027-03-10')), 'active:'); assert.equal(say({}, school('2027-03-03')), 'active:');   // last day; last grace day
    assert.equal(say({}, school('2027-03-02')), 'blocked:expired'); assert.equal(say({}, school('2027-07-02')), 'active:');
  });
  it('needs a school', () => { assert.equal(say({ schoolId: null }), 'blocked:unlinked'); assert.equal(say({}, null), 'blocked:expired'); });
  it('waits for the fee when the plan does not cover it', () => { assert.equal(say({}, undefined, false), 'pending:fee'); });
  it('Xhenvolt can allow it for a while, and can block it whatever is paid', () => {
    assert.equal(say({ allowedUntil: D }, school('2026-01-01')), 'active:allowed'); assert.equal(say({ allowedUntil: '2027-03-09' }, school('2026-01-01')), 'blocked:expired');
    for (const status of ['suspended', 'retired', 'released']) assert.equal(say({ status, allowedUntil: '2027-12-31', feePaidUntil: '2027-12-31' }), `blocked:${status}`);
  });
});

describe('how many machines a plan covers', () => {
  const list = [m('A'), m('B', { status: 'suspended' }), m('C'), m('D', { feePaidUntil: '2027-06-01' }), m('E')];
  it('the longest-linked first; blocked ones use no place and paid ones do not either', () => {
    assert.deepEqual([...covered(list, 1, D)], ['A', 'D']); assert.deepEqual([...covered(list, 2, D)], ['A', 'C', 'D']);
    for (const none of [null, 0, undefined]) assert.deepEqual([...covered(list, none, D)], ['A', 'C', 'D', 'E']);
  });
  it('a paid fee lasts until its day, with the same grace period', () => {
    assert.ok(feeCovers('2027-03-03', D)); assert.equal(feeCovers('2027-03-02', D), false); assert.equal(feeCovers(null, D), false); assert.ok(feeCovers('9999-12-31', D));
  });
  it('is sold only to a school with a running, paid subscription, and ends with it', () => {
    assert.equal(feeEnd(school('2027-06-01')), '2027-06-01'); assert.equal(feeEnd(school(null)), '9999-12-31');
    assert.equal(feeEnd(school('2027-03-05')), null); assert.equal(feeEnd(school('2026-01-01')), null);
    assert.equal(feeEnd(schoolState({ subscription_status: 'trial', trial_end_date: '2027-04-01' }, D)), null);
  });
});

describe('adding a machine', () => {
  it('reads serial numbers', () => {
    assert.equal(cleanSerial(' ged7 254601154 '), 'GED7254601154');
    for (const bad of ['', '123', null, "A'; DROP--1", 'x'.repeat(80), '-ABCDE', '192.168.1.10']) assert.equal(cleanSerial(bad), null, String(bad));
  });
  it("never offers another school's machine or one Xhenvolt stopped", () => {
    const ask = (x) => claimAnswer(x && { status: 'active', deleted: false, schoolId: null, ...x }, 1);
    assert.equal(ask(null), 'scan'); assert.equal(ask({}), 'scan'); assert.equal(ask({ schoolId: 1 }), 'yours'); assert.equal(ask({ schoolId: 2 }), 'contact_support');
    assert.equal(ask({ schoolId: 2, status: 'released' }), 'scan'); assert.equal(ask({ status: 'suspended' }), 'contact_support'); assert.equal(ask({ schoolId: 2, status: 'inactive', deleted: true }), 'contact_support');
  });
});

describe('the secret address', () => {
  it('stops nothing until it is used, then only it counts', () => {
    const k = (keyHash, keyUsed, given) => keyAccepted({ keyHash, keyUsed }, given);
    assert.ok(k(null, false, null)); assert.ok(k(null, false, 'x')); assert.ok(k('h', false, null)); assert.ok(k('h', false, 'h'));
    assert.equal(k('h', true, null), false); assert.equal(k('h', false, 'x'), false); assert.ok(k('h', true, 'h'));
  });
});

describe('the wiring', () => {
  it('the migration and the runtime schema are the same', () => {
    const sql = read('database/migrations/tidb/068_machine_licensing.sql');
    for (const a of MACHINE_ALTERS) assert.ok(sql.includes(a.replace('ADD COLUMN', 'ADD COLUMN IF NOT EXISTS')), a);
    for (const t of MACHINE_TABLES) assert.ok(sql.includes(t));
  });
  it('every way in for scans asks the gate', () => {
    for (const f of ['src/app/api/zk-handler/route.ts', 'src/app/api/attendance/zk-tcp/route.ts', 'src/app/api/device/zkteco/webhook/route.ts', 'src/app/api/device/local-enroll/route.ts', 'src/app/api/device/relay-enroll/route.ts', 'src/lib/attendance/acquisition/commit.ts'])
      assert.match(read(f), /machineGate\(/, f);
  });
  it('sign-in checks never run for a machine at its secret address, and nothing else is let out with it', () => {
    const matcher = new RegExp(`^${/matcher: \[[\s\S]*?'(\/\(\(\?!.*)',/.exec(read('src/middleware.ts'))[1]}$`);
    for (const out of ['/iclock/cdata', '/m/abc/iclock/cdata']) assert.equal(matcher.test(out), false, out);
    for (const inside of ['/m/abc', '/m/abc/api/users', '/api/machines', '/api/m/abc/iclock/x']) assert.ok(matcher.test(inside), inside);
  });
});

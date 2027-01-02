import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addDays, addMonths, billingBySchool, blockedWhileExpired, dayOf, daysBetween, noticeStage, perMonth, planStartsNow, renewal, schoolState, today } from '../rules.ts';
import { classifyPlan } from '../../subscription.ts';
import { onlinePriceError } from '../../control/subscriptions.ts';
import { fit, noticeText } from '../service.ts';

const read = (p) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');
const D = '2027-03-10';
const paid = (end, status = 'active') => schoolState({ subscription_status: status, subscription_end_date: end }, D);

describe('calendar', () => {
  it('counts days in Uganda', () => { assert.equal(today(Date.parse('2027-01-31T20:59:00Z')), '2027-01-31'); assert.equal(today(Date.parse('2027-01-31T21:00:00Z')), '2027-02-01'); });
  it('adds calendar months, never spilling into the next one', () => {
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28'); assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonths('2027-11-15', 4), '2028-03-15'); assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
  });
  it('reads database dates', () => {
    assert.equal(dayOf(new Date('2027-01-05T00:00:00Z')), '2027-01-05'); assert.equal(dayOf('2027-01-05 10:00:00'), '2027-01-05');
    for (const v of [null, '', 'soon', '0000-00-00', new Date(NaN)]) assert.equal(dayOf(v), null);
    assert.equal(daysBetween('2027-02-27', '2027-03-01'), 2); assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  });
});

describe('active, grace, expired', () => {
  it('the end date itself is still paid for', () => { assert.equal(paid(D).state, 'active'); assert.equal(paid(D).daysLeft, 0); });
  it('seven days of grace, then expired', () => {
    assert.deepEqual([1, 7, 8].map((n) => paid(addDays(D, -n)).state), ['grace', 'grace', 'expired']);
    assert.deepEqual([1, 7].map((n) => paid(addDays(D, -n)).graceDaysLeft), [7, 1]);
  });
  it('the grace period also counts when the database already says expired', () => assert.equal(paid(addDays(D, -2), 'expired').state, 'grace'));
  it('expired by hand stays expired until somebody makes it active', () => { assert.equal(paid('2028-01-01', 'expired').state, 'expired'); assert.equal(paid(null, 'expired').state, 'expired'); });
  it('active without an end date never ends', () => assert.deepEqual([paid(null).state, paid(null).endDate], ['active', null]));
  it('an old trial date does not end a paid subscription', () => assert.equal(schoolState({ subscription_status: 'active', trial_end_date: '2020-01-01' }, D).state, 'active'));
  it('a trial ends too, and extending it moves the later date', () => {
    assert.equal(schoolState({ subscription_status: 'trial', trial_end_date: '2027-01-01' }, D).state, 'expired');
    assert.equal(schoolState({ subscription_status: 'trial', trial_end_date: '2027-01-01', subscription_end_date: '2027-04-01' }, D).state, 'active');
  });
  it('unknown statuses do not get full access', () => { for (const s of [null, '', 'inactive', 'suspended', 'cancelled']) assert.equal(paid('2028-01-01', s).state, 'expired', String(s)); });
});

describe('what a payment buys', () => {
  it('paying early adds to the end date', () => assert.deepEqual(renewal(paid('2027-03-31'), 1, D), { startDate: '2027-04-01', endDate: '2027-04-30' }));
  it('paying in the grace period also continues from the end date', () => assert.equal(renewal(paid('2027-03-08'), 12, D).endDate, '2028-03-08'));
  it('after expiry the time starts today', () => assert.deepEqual(renewal(paid('2026-01-01'), 4, D), { startDate: D, endDate: '2027-07-10' }));
  it('a school without an end date has nothing to buy', () => assert.equal(renewal(paid(null), 1, D), null));
  it('never shortens what a school has', () => { for (let n = -300; n < 300; n += 7) for (const m of [1, 4, 12]) { const end = addDays(D, n); assert.ok(renewal(paid(end), m, D).endDate > end); assert.ok(renewal(paid(end), m, D).endDate > D); } });
  it('another plan waits for the new time, except after expiry, in grace, on a trial or without a plan', () => {
    const early = paid('2027-03-31');
    assert.equal(planStartsNow(early, 'starter', '2027-04-01', D), false); assert.equal(planStartsNow(early, null, '2027-04-01', D), true);
    assert.equal(planStartsNow({ ...early, trial: true }, 'trial', '2027-04-01', D), true);
    assert.equal(planStartsNow(paid('2027-03-08'), 'starter', '2027-03-09', D), true);
  });
});

describe('reminders', () => {
  const at = (n) => noticeStage(paid(addDays(D, n)));
  it('14, 7, 3 and 1 days before', () => assert.deepEqual([15, 14, 8, 7, 4, 3, 2, 1, 0].map(at), [null, 'in_14', 'in_14', 'in_7', 'in_7', 'in_3', 'in_3', 'in_1', 'in_1']));
  it('when it ends, when changes stop, and after 180 days', () => assert.deepEqual([-1, -3, -8, -10, -180].map(at), ['ended', 'ended', 'expired', 'expired', 'long_expired']));
  it('nothing for schools that lapsed long ago', () => assert.deepEqual([-5, -11, -60, -179, -183, -900].map(at), Array(6).fill(null)));
  it('every message fits one SMS, even with a long school name', () => {
    for (const n of [14, 1, 0, -2, -9, -181]) for (const trial of [false, true]) {
      const s = { ...paid(addDays(D, n)), trial }; const sms = fit('Saint Mary Magdalene Secondary and Vocational Boarding School Kampala', (x) => `${x}: ${noticeText(noticeStage(s), s).sms}`);
      assert.ok(sms.length <= 160, sms); assert.match(sms, /(Sign in to (DRAIS to )?renew|contact Xhenvolt)|new time/); assert.doesNotMatch(sms, /null|undefined|NaN/);
    }
  });
});

describe('what an expired school can still do', () => {
  it('look, download and pay', () => {
    for (const [m, p] of [['GET', '/api/students'], ['POST', '/api/auth/logout'], ['POST', '/api/subscription'], ['POST', '/api/promotions/preview'], ['POST', '/api/schools/offline-export'], ['GET', '/students/list'], ['POST', '/api/control-center/auth']]) assert.equal(blockedWhileExpired(m, p), false, p);
  });
  it('change nothing', () => {
    for (const [m, p] of [['POST', '/api/students'], ['DELETE', '/api/students/5'], ['PUT', '/api/finance/x'], ['PATCH', '/api/staff'], ['POST', '/api/sms/send'], ['POST', '/api/sms/topups'], ['POST', '/api/subscriptionx'], ['POST', '/api/finance/fee-rules']]) assert.equal(blockedWhileExpired(m, p), true, p);
  });
  it('is refused in the middleware and again in the session check', () => {
    assert.match(read('middleware.ts'), /access\.expired && blockedWhileExpired/); assert.match(read('lib/auth.ts'), /blockedWhileExpired\(request\.method, path\) && schoolState/);
  });
});

it('a school that paid for a month is a paying school, not a trial', () => assert.equal(classifyPlan({ subscription_status: 'active', subscription_type: 'none', subscription_plan: 'starter', subscription_end_date: '2099-01-01' }).plan_kind, 'paid'));

it('online prices must fit one mobile money payment', () => {
  const p = (price_year_ugx) => ({ price_month_ugx: null, price_term_ugx: null, price_year_ugx });
  assert.equal(onlinePriceError(p(null), 20_000_000), null); assert.equal(onlinePriceError(p(9_000_000), 1_000_000), null);
  assert.match(onlinePriceError(p(9_600_000), 5_000_000), /10,000,000/); for (const bad of [499, 1000.5, -5]) assert.ok(onlinePriceError(p(bad), 0));
});

it('the migration and the runtime tables are the same', () => {
  const sql = readFileSync(new URL('../../../../database/migrations/tidb/066_subscriptions.sql', import.meta.url), 'utf8');
  const flat = (s) => (s.replace(/--.*$/gm, '').match(/CREATE TABLE[\s\S]*?utf8mb4/g) || []).map((x) => x.replace(/\s+/g, ' '));
  assert.equal(flat(sql).length, 2); assert.deepEqual(flat(read('lib/subscriptions/schema.ts')), flat(sql));
  for (const c of ['price_month_ugx', 'price_term_ugx', 'price_year_ugx']) { assert.match(sql, new RegExp(`${c} INT DEFAULT NULL`)); assert.match(read('lib/control/subscriptions.ts'), new RegExp(`ADD COLUMN ${c} INT DEFAULT NULL`)); }
});

describe('what a subscription brings in each month', () => {
  const inv = (billed, billed_from, billed_to) => ({ billed, billed_from, billed_to, price: 1200000, billing_cycle: 'annual' });
  it('shares the latest invoice over its months', () => {
    assert.equal(perMonth(inv('900000.00', '2027-01-01', '2028-01-01')), 75000);
    assert.equal(perMonth(inv(400000, '2027-01-15', '2027-05-15')), 100000); assert.equal(perMonth(inv(50000, '2027-02-01', '2027-03-01')), 50000);
    assert.equal(perMonth(inv(50000, new Date('2027-01-31T00:00:00Z'), '2027-02-28')), 50000); assert.equal(perMonth(inv(7000, '2027-01-01', '2027-01-08')), 30417);
  });
  it('uses the price of the plan without one, and nothing when it does not repeat', () => {
    assert.equal(perMonth(inv(0, '2027-01-01', '2028-01-01')), 100000); assert.equal(perMonth(inv(900000, null, null)), 100000);
    assert.equal(perMonth({ price: 1000000, billing_cycle: 'one_time' }), null); assert.equal(perMonth({ price: null, billing_cycle: 'annual' }), null); assert.equal(perMonth({}), null);
  });
});

it('what each school paid for and owes', () => {
  const i = (id, amount, paid, more = {}) => ({ id, school_id: '7', period_start: '2027-01-01', period_end: '2027-12-31', amount, paid, due_date: '2027-01-08', paid_at: null, ...more });
  const b = billingBySchool([i(1, '900.00', '900.00'), i(2, 500, 200), i(3, 300, 0, { paid_at: '2027-01-02' }), i(4, 0, 0), i(5, 50, 50, { period_start: null, period_end: null }), { ...i(6, 10, 0, { due_date: null }), school_id: 8 }]);
  assert.deepEqual(b.get(7), { periods: [['2027-01-01', '2027-12-31'], ['2027-01-01', '2027-12-31']], paid: 1150, owes: [{ id: 2, amount: 300, due: '2027-01-08' }] });
  assert.deepEqual(b.get(8).owes, [{ id: 6, amount: 10, due: null }]);
});

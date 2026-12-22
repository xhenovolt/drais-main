import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { decideAccess, isAlwaysOpen, planOff } from '../access.ts';
import { ROUTE_CATALOG } from '../catalog.ts';
import { MODULE_ROUTES, moduleForPath } from '../route-map.ts';
import { routeMatches } from '../route-match.ts';
import { MODULE_CODES } from '../../school-modules-codes.ts';
import { buildCatalog, render } from '../../../../scripts/generate-route-catalog.mjs';

const root = new URL('../../../../', import.meta.url).pathname;
const off = (...codes) => ({ off: codes.map((code) => ({ code, by: 'school' })), routes: [] });
const allowed = (p, a) => decideAccess(p, a).allowed;

describe('matching', () => {
  it('whole segments, everything below, [id] for any one', () => {
    assert.ok(routeMatches('/finance', '/finance/fees?x=1')); assert.ok(!routeMatches('/finance', '/financex'));
    assert.ok(routeMatches('/students/[id]/fees', '/students/12/fees')); assert.ok(!routeMatches('/students/[id]/fees', '/students/12'));
  });
  it('is not fooled by encoding, double slashes, a trailing slash or a dot', () => {
    for (const p of ['/%66inance', '//finance', '/finance/', '/api/finance/balance/12.', '/api/fin%61nce/fees']) assert.equal(allowed(p, off('finance')), false, p);
  });
});
describe('a feature switched off', () => {
  it('closes its pages and its APIs, and nothing else', () => {
    for (const p of ['/finance/fees', '/api/finance/fees', '/students/9/fees']) assert.equal(allowed(p, off('finance')), false, p);
    for (const p of ['/students/9', '/attendance', '/api/students/list']) assert.equal(allowed(p, off('finance')), true, p);
    assert.equal(allowed('/api/attendance/reports', off('attendance')), false); assert.equal(allowed('/academics/tahfiz', off('academics')), true);
  });
  it('never locks a school out of signing in, the dashboard or a receipt check', () => {
    const all = { off: MODULE_CODES.map((code) => ({ code, by: 'plan' })), routes: ['/dashboard', '/api/auth', '/login', '/'] };
    for (const p of ['/', '/login', '/dashboard', '/api/auth/me', '/api/auth/access', '/feature-blocked', '/api/finance/receipts/7/verify', '/api/dashboard/overview']) assert.equal(allowed(p, all), true, p);
    assert.equal(allowed('/api/finance/receipts/7', all), false); assert.equal(allowed('/dashboard/analytics', all), false);
  });
});
describe('an exact route blocked on the plan', () => {
  const a = { off: [], routes: ['/finance/wallets', '/api/students/[id]'] };
  it('closes it and what is below, not its neighbours', () => {
    assert.deepEqual(decideAccess('/finance/wallets/3', a), { allowed: false, module: null, route: '/finance/wallets' });
    assert.equal(allowed('/api/students/12/photo', a), false); assert.equal(allowed('/finance/fees', a), true);
  });
});
describe('the plan', () => {
  it('takes features away only when it enforces its list', () => {
    assert.deepEqual(planOff(['finance', 'tahfiz'], ['finance'], 0), []); assert.deepEqual(planOff(['finance', 'tahfiz'], ['finance'], undefined), []);
    assert.deepEqual(planOff(['finance', 'tahfiz'], ['finance'], 1), ['tahfiz']); assert.deepEqual(planOff(['finance'], null, 1), []);
  });
});
describe('the route list', () => {
  it('matches the code (run: node scripts/generate-route-catalog.mjs)', () => assert.equal(readFileSync(root + 'src/lib/modules/route-catalog.json', 'utf8'), render(buildCatalog(root))));
  it('every mapped folder exists, so the map has no typing errors', () => {
    const missing = MODULE_ROUTES.filter((m) => m.prefix !== '/api/payroll' && !ROUTE_CATALOG.some((r) => routeMatches(m.prefix, r.path)));
    assert.deepEqual(missing.map((m) => m.prefix), []);
  });
  it('agrees with every check inside the handlers', () => {
    const bad = [];
    for (const r of ROUTE_CATALOG.filter((x) => x.methods)) {
      const dir = root + 'src/app' + r.path;
      const file = readdirSync(dir).find((f) => /^route\.(ts|js)$/.test(f));
      for (const m of readFileSync(`${dir}/${file}`, 'utf8').matchAll(/(?:checkModule|requireModule|isModuleEnabled)\([^,()]+,\s*'([a-z_]+)'|withModule\('([a-z_]+)'/g)) {
        if (moduleForPath(r.path) !== (m[1] ?? m[2])) bad.push(`${r.path}: handler ${m[1] ?? m[2]}, map ${moduleForPath(r.path)}`);
      }
    }
    assert.deepEqual(bad, []);
  });
  it('knows what can never be blocked', () => { assert.ok(isAlwaysOpen('/login')); assert.ok(!isAlwaysOpen('/students')); assert.ok(!isAlwaysOpen('/api/dashboard/intelligence')); });
});

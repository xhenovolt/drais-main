import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRoleCatalog, render } from '../../../../scripts/generate-role-catalog.mjs';
import { actionFor, roleMay } from '../role-access.ts';
import { ACTIONS, ACTION_KEYS, accessOf } from '../role-access-server.ts';
import { ALL_PERMISSION_CODES } from '../catalog.ts';

const root = new URL('../../../../', import.meta.url).pathname;
const role = (keys, rules = {}, codes = []) => ({ keys, rules, codes: new Set(codes) });
const open = (action, ...roles) => { assert.ok(ACTION_KEYS.has(action), action); return !accessOf(roles).refused.includes(action); };

describe('which action a request is', () => {
  it('knows pages and methods', () => {
    assert.equal(actionFor('GET', '/students/list'), 'PAGE /students/list');
    assert.equal(actionFor('DELETE', '/api/students/bulk/delete-all/'), 'DELETE /api/students/bulk/delete-all');
    assert.equal(actionFor('HEAD', '/api/staff/list'), 'GET /api/staff/list');
    assert.equal(actionFor('GET', '/%73tudents/list'), 'PAGE /students/list');
    assert.equal(actionFor('GET', '/nowhere/at/all'), null);
  });
  it('a fixed name wins over [id], as in Next', () => {
    assert.equal(actionFor('GET', '/staff/list'), 'PAGE /staff/list'); assert.equal(actionFor('GET', '/staff/12'), 'PAGE /staff/[id]');
  });
});
describe('what a role may do', () => {
  it('hidden menu pages are refused, not only hidden', () => {
    assert.equal(open('PAGE /staff/list', role(['teacher'])), false); assert.equal(open('PAGE /staff/list', role(['admin'])), true);
    assert.equal(open('PAGE /students/list', role(['teacher'])), true); assert.equal(open('POST /api/admin/notification-policies', role(['teacher'])), false);
  });
  it('the super admin can allow and block any of them, one method at a time', () => {
    assert.equal(open('PAGE /staff/list', role(['teacher'], { 'PAGE /staff/list': 'allow' })), true);
    const r = role(['teacher'], { 'DELETE /api/students/delete': 'block' });
    assert.equal(open('DELETE /api/students/delete', r), false); assert.equal(open('PUT /api/students/edit', r), true);
  });
  it('finance pages open for the bursar and for any role given a finance permission', () => {
    assert.equal(open('PAGE /finance/fees', role(['cook'])), false); assert.equal(open('PAGE /finance/fees', role(['bursar'])), true);
    assert.equal(open('PAGE /finance/fees', role(['accountant'], {}, ['finance.view'])), true);
  });
  it('several roles add up; no role at all gets the defaults', () => {
    const a = role(['teacher'], { 'PAGE /students/list': 'block' });
    assert.equal(open('PAGE /students/list', a), false); assert.equal(open('PAGE /students/list', a, role(['cook'])), true);
    assert.equal(open('PAGE /staff/list'), false); assert.equal(open('PAGE /students/list'), true);
  });
  it('a rule beats the default either way', () => {
    assert.equal(roleMay('x', { only: ['admin'] }, role(['admin'], { x: 'block' })), false); assert.equal(roleMay('x', { only: [] }, role(['cook'], { x: 'allow' })), true);
  });
});
describe('the list', () => {
  it('matches the code (run: node scripts/generate-role-catalog.mjs)', () => assert.equal(readFileSync(root + 'src/lib/rbac/role-catalog.json', 'utf8'), render(buildRoleCatalog(root))));
  it('every permission a handler asks for can be given', () => {
    const known = new Set(ALL_PERMISSION_CODES);
    assert.deepEqual([...new Set(ACTIONS.flatMap((a) => a.codes ?? []))].filter((c) => c[0] !== '@' && !known.has(c)), []);
  });
  it('fits the table', () => assert.ok(ACTIONS.every((a) => a.key.length <= 255)));
  it('never lists what must stay open', () => { assert.ok(!ACTION_KEYS.has('PAGE /login')); assert.ok(!ACTION_KEYS.has('GET /api/admin/school-modules')); });
  it('dangerous actions check the role in the handler too', () => {
    for (const k of ['POST /api/staff/add', 'POST /api/staff', 'PATCH /api/staff/[id]', 'DELETE /api/staff/[id]', 'DELETE /api/students/bulk/delete-all', 'DELETE /api/students/delete-permanent']) assert.ok(ACTIONS.find((a) => a.key === k)?.codes?.includes('@admin'), k);
  });
});

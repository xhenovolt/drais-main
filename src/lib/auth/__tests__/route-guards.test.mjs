/**
 * Every API route must know who is asking, and a school's own super admin must stay inside their school.
 * The middleware only checks that a session cookie EXISTS, so a handler that does not look the session up accepts
 * a made-up one. These tests read the route files, so a new unguarded handler fails here before it ships.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ownsSchool } from '../../auth.ts';

const ROOT = 'src/app/api';
const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p); else if (e.name === 'route.ts') files.push(p);
  }
})(ROOT);
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r/g, '');

/** Reached without a school session on purpose. Each has its own check, or gives away nothing private. */
const OPEN = [
  ['auth/', 'signing in and out'], ['parent/', 'parent sessions'], ['portal/', 'portal sessions'],
  ['control-center/', 'Control Center sessions'], ['platform/', 'platform keys'], ['internal/', 'internal key'],
  ['cron/', 'cron secret'], ['comm/webhooks/', 'provider webhooks'], ['verify/', 'signed document links'],
  ['finance/receipts/[ref]/verify/', 'signed receipt links'], ['zk-handler/', 'attendance machines'],
  ['device/zkteco/webhook/', 'attendance machines'], ['control/', 'relay key'], ['db-mode/', 'before sign-in'],
  ['desktop/', 'first set-up on the school computer'], ['downloads/', 'public downloads'], ['login-design/', 'pictures of the login pages'], ['health/', 'no data'],
  ['version/', 'no data'], ['heartbeat/', 'touches only its own session'], ['barcode/', 'draws a picture, no data'],
  ['cloudinary/status/', 'on or off only'], ['document-types/', 'shared list of names'],
  ['device-simulator/', 'made-up practice data'], ['dvcf/migrate-templates/', 'GET lists built-in templates only'],
  ['drce/builtin/', 'built-in templates only'], ['webhooks/marzpay/', 'payment provider, asks the provider back'],
];
const CHECK = /getSessionSchoolId|mediaSession|withRoute|requireCardsAccess|requireLessonAccess|requireControl|getControlSession|validateSession|requireSession|requireAuth|withAuth|CRON_SECRET|isLocalAllowed|\bguard\(|\bgate\(|\bauthorize\(|\bctx\(|\bauth\(|status: (410|501)/;

test('no handler outside the open list lacks a session check', () => {
  const bare = [];
  for (const f of files) {
    const rel = path.relative(ROOT, f);
    if (OPEN.some(([p]) => rel.startsWith(p))) continue;
    const src = read(f);
    const parts = src.split(/\n(?=(?:export )?(?:async )?function |(?:export )?const )/);
    for (const part of parts) {
      const m = part.match(/^export (?:async function|function|const) (GET|POST|PUT|PATCH|DELETE)\b/);
      if (!m || CHECK.test(part)) continue;
      const helper = parts.some((p) => {
        const n = p.match(/^(?:export )?(?:async )?(?:function|const) (\w+)/)?.[1];
        return n && p !== part && CHECK.test(p) && new RegExp(`\\b${n}\\b`).test(part);
      });
      if (!helper) bare.push(`${m[1]} ${rel}`);
    }
  }
  assert.deepEqual(bare, []);
});

test("a school's super admin is never the reason another school's record opens", () => {
  const bad = files.concat('src/lib/biometric/device-access.ts').filter((f) =>
    /(school_?id|\bowner)\b[^\n;]*!==[^\n;]*&& *!\(?session( as any\))?\.isSuperAdmin/i.test(read(f)) ||
    /[^!]session\.isSuperAdmin *&&[^\n;]*school_?id/i.test(read(f)) ||
    /session\.isSuperAdmin *\? *'' *: *'AND [\w.]*school_id/.test(read(f)));
  assert.deepEqual(bad, []);
});

test('field names sent in a request never become column names unchecked', () => {
  const bad = files.filter((f) => /Object\.keys\(rest\)/.test(read(f)));
  assert.deepEqual(bad, []);
});

test('ownsSchool: own school yes, others no, Xhenvolt yes', () => {
  const school = { schoolId: 3, isSuperAdmin: true };
  assert.equal(ownsSchool(school, 3), true);
  assert.equal(ownsSchool(school, '3'), true, 'the database returns ids as text');
  assert.equal(ownsSchool(school, 2), false);
  assert.equal(ownsSchool(school, null), false);
  assert.equal(ownsSchool({ ...school, isPlatformAdmin: false }, 2), false);
  assert.equal(ownsSchool({ ...school, isPlatformAdmin: true }, 2), true);
});

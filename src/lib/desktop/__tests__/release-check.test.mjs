import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { problemIn } from '../../../../scripts/build/check-release.mjs';

test('private files are refused by name', () => {
  for (const f of ['r/.env.production', 'r/.env', 'a/assets/env.production', 'r/standalone/backup/x.sql', 'r/a.drs',
    'r/standalone/public/admissions/admission_1.pdf', 'r/standalone/public/uploads/students/a.jpg', 'r/k.jks', 'r/standalone/Promotion_Manifest_2026.json']) {
    assert.ok(problemIn(f, ''), f);
  }
  for (const f of ['r/.env.example', 'r/standalone/build/.env.production.example', 'r/standalone/database/migrations/tidb/071_staff_pay.sql', 'r/standalone/public/drais.png', 'r/standalone/public/uploads/logo.png', 'r/standalone/.next/server/app/api/backup/start/route.js']) {
    assert.equal(problemIn(f, ''), null, f);
  }
});

test('a written-in database password is refused, reading it from the environment is not', () => {
  const host = "host: 'gateway01.x.prod.aws.tidbcloud.com',";
  assert.ok(problemIn('a.mjs', `${host} password: 'Abc123Def456'`));
  assert.ok(problemIn('a.mjs', `${host} password: process.env.TIDB_PASSWORD || 'Abc123Def456'`));
  assert.ok(problemIn('a.sh', 'TIDB_PASSWORD=Abc123Def456'));
  assert.equal(problemIn('a.mjs', `${host} password: process.env.TIDB_PASSWORD || ''`), null);
  assert.equal(problemIn('.x', 'TIDB_PASSWORD=<your password>'), null);
});

test('the installers leave out learner files and old import scripts', () => {
  const yml = fs.readFileSync('electron-builder.yml', 'utf8');
  for (const rule of ['!scripts/**', '!public/admissions/**', '!public/uploads/students/**', '!public/uploads/letters/**', '!backup/**']) assert.ok(yml.includes(`"${rule}"`), rule);
});

test('no workflow puts database settings into a public download', () => {
  for (const f of fs.readdirSync('.github/workflows')) {
    const t = fs.readFileSync(`.github/workflows/${f}`, 'utf8');
    assert.ok(!/DRAIS_MOBILE_ENV|env\.production/.test(t), f);
  }
});

test('no file in the repository has a database password written in it', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { maxBuffer: 1e8 }).toString().split('\0')
    .filter((f) => /\.(m?[jt]sx?|cjs|py|sh|php|json|ya?ml|md|txt|env[^/]*)$/i.test(f) && !f.endsWith('release-check.test.mjs'));
  const found = files.filter((f) => fs.existsSync(f) && fs.statSync(f).size < 5e6 && problemIn('x', fs.readFileSync(f, 'utf8')) === 'database password');
  assert.deepEqual(found, []);
});

test("no learners' data is in the repository", () => {
  const files = execFileSync('git', ['ls-files', '-z'], { maxBuffer: 1e8 }).toString().split('\0').filter((f) => f && fs.existsSync(f));
  const lists = files.filter((f) => /^(backup|snapshots|public\/(admissions|uploads\/(students|letters)))\/.*\.(json|csv|xlsx?|sql|pdf|jpe?g|webp)$/i.test(f) && f !== 'backup/photo.jpg');
  assert.deepEqual(lists, []);
  // A dump of a real school fills in many learners; the made-up samples have a handful.
  const dumps = files.filter((f) => /\.sql(\.\w+)?$/i.test(f)).filter((f) => {
    const text = fs.readFileSync(f, 'utf8');
    return [...text.matchAll(/INSERT\s+(?:IGNORE\s+)?INTO\s+[`"]?(?:people|students|parents)[`"]?([\s\S]*?);\s*(?:\n|$)/gi)]
      .some((m) => (m[1].match(/^\s*\(/gm) || []).length > 15);
  });
  assert.deepEqual(dumps, []);
});

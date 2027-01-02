import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_ACCESS, heldFor, parseAccess, setStatus } from '../release.ts';

const manual = parseAccess({ release: 'manual' });
test('a school that chose nothing keeps what it had', () => {
  for (const raw of [undefined, null, '', 'not json', '{}', '[]', 7]) assert.deepEqual(parseAccess(raw), DEFAULT_ACCESS);
  assert.equal(setStatus(DEFAULT_ACCESS, undefined, 0), 'visible');
  assert.equal(heldFor(DEFAULT_ACCESS, 'reports', undefined, 9e9), null);
});
test('manual: a new set waits, is published, dated or hidden', () => {
  assert.equal(setStatus(manual, undefined, 100), 'waiting');
  assert.equal(setStatus(manual, { state: 'published', releaseAt: null }, 100), 'visible');
  assert.equal(setStatus(manual, { state: 'published', releaseAt: 101 }, 100), 'scheduled');
  assert.equal(setStatus(manual, { state: 'published', releaseAt: 100 }, 100), 'visible');
  assert.equal(setStatus(DEFAULT_ACCESS, { state: 'hidden', releaseAt: null }, 100), 'hidden');
});
test('fees hold only above the amount; empty is not zero', () => {
  assert.equal(parseAccess({ feeLimit: '' }).feeLimit, null);
  assert.equal(parseAccess({ feeLimit: -5 }).feeLimit, null);
  const zero = parseAccess({ feeLimit: 0 });
  assert.equal(heldFor(zero, 'results', undefined, 1), 'fees');
  assert.equal(heldFor(zero, 'results', undefined, 0), null);
  assert.equal(heldFor(zero, 'results', undefined, null), null);
  assert.equal(heldFor(parseAccess({ feeLimit: 5000 }), 'reports', undefined, 5000), null);
});
test('a learner\'s own rule goes before fees, never before a switch that is off', () => {
  const zero = parseAccess({ feeLimit: 0 }), off = parseAccess({ show: { reports: false } });
  assert.equal(heldFor(zero, 'reports', 'allow', 10), null);
  assert.equal(heldFor(DEFAULT_ACCESS, 'reports', 'hold', 0), 'held');
  assert.equal(heldFor(off, 'reports', 'allow', 0), 'off');
  assert.equal(heldFor(off, 'results', undefined, 0), null);
});
test('every parent route that reads marks, attendance or report sets asks first', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name === 'route.ts' ? [`${d}/${e.name}`] : []));
  const files = [...walk('src/app/api/portal'), ...walk('src/app/api/parent')];
  const reads = files.filter((f) => /report_snapshots|attendance_records|FROM results\b/.test(fs.readFileSync(f, 'utf8')));
  assert.ok(reads.length >= 9);
  for (const f of reads) assert.match(fs.readFileSync(f, 'utf8'), /learnerView\(|openLearners\(/, f);
  for (const f of files) if (/FROM results\b/.test(fs.readFileSync(f, 'utf8'))) assert.match(fs.readFileSync(f, 'utf8'), /LOWER\(e\.status\) IN/, f);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { installationShare, readCursor, writeCursor } from '@/lib/control/money-feed';

test('a page cursor comes back the same, and anything else is refused', () => {
  const c = { op: 12, st: 0, pp: 4, ww: 9 };
  assert.deepEqual(readCursor(writeCursor(c)), c); assert.deepEqual(readCursor(null), { op: 0, st: 0, pp: 0, ww: 0 });
  for (const bad of ['x:1', 'op:', 'op:1;drop', 'op:-1']) assert.equal(readCursor(bad), null, bad);
});
test('a part payment carries its share of the installation', () => {
  assert.equal(installationShare(600000, 100000, 600000), 100000);
  assert.equal(installationShare(300000, 100000, 600000), 50000);
  assert.equal(installationShare(300000, 0, 600000), 0); assert.equal(installationShare(5, 10, 0), 0);
});

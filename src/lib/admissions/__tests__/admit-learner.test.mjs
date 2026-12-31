import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const route = readFileSync('src/app/api/students/full/route.ts', 'utf8');
const post = route.slice(route.indexOf('export async function POST'));

test('nothing after the learner is saved can fail the request', () => {
  const after = post.slice(post.indexOf('await connection.commit()') + 'await connection.commit()'.length, post.indexOf('status: 201'));
  // The only await left is closing the connection, and it is guarded.
  assert.deepEqual(after.match(/await [\w.]+\(/g), ['await connection.end(']);
  assert.match(after, /try \{ await connection\.end\(\); \} catch/);
});

test('admitting a learner never writes a file or a public letter', () => {
  assert.doesNotMatch(route, /'public'|\/admissions\/|writeFile|mkdir|pdf_url/);
});

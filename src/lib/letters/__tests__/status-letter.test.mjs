import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { statusLetterHtml, statusLetterText } from '../status-letter.ts';

const base = { action: 'suspend', studentName: 'Amina <b>T</b>', admissionNo: 'A/1', date: '01/02/2026', from: '02/02/2026', returnDate: '09/02/2026', reason: '<img src=x onerror=alert(1)>', school: { name: 'St. "Q" & Co' } };

test('what is typed is shown as text, never run', () => {
  const html = statusLetterHtml(base);
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /St\. &quot;Q&quot; &amp; Co/);
});

test('each letter says the right thing', () => {
  assert.match(statusLetterText(base), /suspended effective 02\/02\/2026 and is expected to return on 09\/02\/2026\./);
  const expel = statusLetterText({ ...base, action: 'expel', returnDate: '', permanent: true });
  assert.match(expel, /expelled effective 02\/02\/2026\./);
  assert.match(expel, /permanent/);
  assert.doesNotMatch(expel, /return on/);
  assert.match(statusLetterText({ ...base, from: '', returnDate: '', reason: '' }), /has been suspended\.[\s\S]*Not specified/);
});

test('the server never stores the letter', () => {
  assert.doesNotMatch(readFileSync('src/app/api/students/status-action/route.ts', 'utf8'), /'public'|uploads|writeFile|letterUrl/);
});

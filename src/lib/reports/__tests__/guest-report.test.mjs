/** People without a staff sign-in who open a report: a QR check and a parent. Each of these broke once without anyone seeing it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

test('saved reports have generated_at, not created_at', () => {
  for (const p of ['app/api/verify/[token]/route.ts', 'app/api/portal/learners/[studentId]/snapshots/route.ts', 'app/api/parent/learners/[learnerAccessId]/reports/route.ts'])
    assert.ok(!/\brs\.created_at/.test(read(p)), p);
});
test('the print page opens for a QR code or a parent, and for nobody else without signing in', () => {
  const m = read('middleware.ts');
  assert.match(m, /isPublicRoute\(pathname\) \|\| isGuestReportPage\(request\)/);
  assert.match(m, /startsWith\('\/print-snapshot\/'\) && \(Boolean\(q\.get\('verify_token'\)\) \|\| q\.get\('parent'\) === '1'\)/);
  assert.ok(!/^\s*'\/print-snapshot'/m.test(m));
});
test("the parents' PDF does not ask for a class by its number in the full report", () => assert.ok(!read('app/api/portal/learners/[studentId]/snapshots/[snapshotId]/pdf/route.ts').includes("set('class_id'")));
test('a page that turned into the sign-in page is never saved as a report', () => assert.match(read('lib/pdf/report-pdf.ts'), /new URL\(page\.url\(\)\)\.pathname !== new URL\(url\)\.pathname/));

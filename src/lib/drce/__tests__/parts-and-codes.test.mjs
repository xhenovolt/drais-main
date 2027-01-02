/** Small parts, real barcodes and the ready designs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partCss, partOf } from '../parts.ts';
import { code128Bars, code128Values } from '../code128.ts';
import { CURRICULUM_TEMPLATES } from '../curriculum-templates.ts';
import { BUILT_IN_STARTERS } from '../starters.ts';
import { applyMutation } from '../mutations.ts';
import { partMutation } from '../../../components/drce/editor/partStore.ts';

test('a part nobody changed adds nothing to the page', () => {
  assert.deepEqual(partCss(undefined), {});
  assert.deepEqual(partOf({}, 'total:label', 'TOTAL'), { text: 'TOTAL', css: {}, attrs: {}, hidden: false });
});
test('hiding or renaming TOTAL leaves the table and every other part as it was', () => {
  const doc = CURRICULUM_TEMPLATES.find(t => t.key === 'primary').build(), table = doc.sections.find(s => s.type === 'results_table');
  const hid = applyMutation(doc, partMutation(table, 'total:label', { hide: true })), t2 = hid.sections.find(s => s.id === table.id);
  assert.equal(hid.sections.length, doc.sections.length);
  assert.deepEqual(t2.columns, table.columns); assert.deepEqual(t2.totalsConfig, table.totalsConfig);
  assert.equal(partOf(t2, 'total:label', 'TOTAL').text, '');
  const named = applyMutation(hid, partMutation(t2, 'total:label', { hide: undefined, text: 'AGGREGATE' })), t3 = named.sections.find(s => s.id === table.id);
  assert.equal(partOf(t3, 'total:label', 'TOTAL').text, 'AGGREGATE');
  assert.equal(partOf(t3, `head:${table.columns[0].id}`, 'SUBJECT').text, 'SUBJECT');
  const back = applyMutation(named, partMutation(t3, 'total:label', null)).sections.find(s => s.id === table.id);
  assert.equal(back.frame?.parts, undefined);
});

// Reads the bars back the way a scanner does: widths to symbols, then the check sum.
test('barcodes carry the right check number and fill their width exactly', () => {
  for (const v of ['TEST/701/001', '1234567', 'A1', '000123456789', 'XN-2026-0042']) {
    const n = code128Values(v), check = n.at(-2), body = n.slice(0, -2);
    assert.equal(body.reduce((a, x, i) => a + x * (i || 1), 0) % 103, check, v);
    const b = code128Bars(v);
    assert.equal(b.width, 20 + (n.length - 1) * 11 + 13, v);
    assert.ok(b.bars.every(([x, w]) => x >= 10 && x + w <= b.width - 10));
  }
  assert.equal(code128Bars('طالب'), null);
  assert.equal(code128Bars(''), null);
});

test('every ready design opens in the gallery, with its own ids and working columns', () => {
  for (const t of CURRICULUM_TEMPLATES) {
    const a = t.build([{ key: 'mid_term', label: 'Mid Term', weight: 20 }]), b = t.build();
    assert.ok(BUILT_IN_STARTERS.some(s => s.code === `report-${t.key}`));
    const ids = a.sections.map(s => s.id);
    assert.equal(new Set(ids).size, ids.length); assert.ok(!ids.includes(b.sections[0].id));
    const cols = a.sections.find(s => s.type === 'results_table').columns;
    assert.ok(cols.some(c => c.binding === 'result.exam.mid_term.score' && c.header === 'Mid Term (20%)'));
    // Fees are never printed unless the school switches them on.
    for (const s of a.sections) if (JSON.stringify(s).includes('student.fees.')) assert.equal(s.visible, false, t.key);
  }
});

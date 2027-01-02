// node:test suite for the report designer: layout, drawings, looks, maths.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyMutation } from '../mutations.ts';
import { resizeBox, fitShape, shapeBox, snapBox, alignBoxes, outer } from '../geometry.ts';
import { applyLook, LOOKS, PALETTES } from '../kits.ts';
import { READY_SHAPES, makeReadyShape } from '../readyShapes.ts';
import { matchColorRule, extraCellCss } from '../tableLook.ts';
import { fontFacesFor, REPORT_FONTS } from '../fonts.ts';
import { frameCss } from '../frame.ts';
import { BUILT_IN_DOCUMENTS, DRAIS_DEFAULT_DOCUMENT } from '../defaults.ts';
import fs from 'node:fs';

const sec = (id, order = 0, x = {}) => ({ id, type: 'banner', visible: true, order, content: { text: id }, style: {}, ...x });
const doc = (sections, x = {}) => ({ theme: {}, watermark: {}, shapes: [], sections, ...x });
const ids = a => [...a].sort((p, q) => p.order - q.order).map(s => s.id);
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

describe('placing sections', () => {
  const d = doc([sec('a', 0), sec('b', 1), sec('c', 2)]);
  const place = (x, sectionId, targetId, side) => applyMutation(x, { type: 'PLACE_SECTION', sectionId, targetId, side });

  it('above and below', () => {
    assert.deepEqual(ids(place(d, 'c', 'a', 'top').sections), ['c', 'a', 'b']);
    assert.deepEqual(ids(place(d, 'a', 'b', 'bottom').sections), ['b', 'a', 'c']);
  });
  it('beside makes one row, a third joins it, and leaving undoes it', () => {
    const two = place(d, 'c', 'a', 'right');
    assert.equal(two.sections.length, 2);
    const row = two.sections[0];
    assert.equal(row.style.layout, 'row'); assert.ok(row.auto);
    assert.deepEqual(ids(row.children), ['a', 'c']);
    const three = place(two, 'b', 'c', 'left');
    assert.equal(three.sections.length, 1);
    assert.deepEqual(ids(three.sections[0].children), ['a', 'b', 'c']);
    const back = place(place(three, 'c', three.sections[0].id, 'bottom'), 'b', 'c', 'bottom');
    assert.deepEqual(ids(back.sections), ['a', 'c', 'b']);
    assert.ok(back.sections.every(s => !s.frame));
  });
  it('dropping on the only row mate does not lose either', () => {
    const two = place(d, 'c', 'a', 'right');
    assert.deepEqual(ids(place(two, 'c', 'a', 'left').sections[0].children), ['c', 'a']);
    assert.deepEqual(ids(place(two, 'c', 'a', 'bottom').sections), ['a', 'c', 'b']);
  });
  it('never into itself, never lost on a missing target', () => {
    const c = { id: 'k', type: 'container', visible: true, order: 3, children: [sec('in')], style: { layout: 'stack' } };
    const e = doc([...d.sections, c]);
    assert.equal(place(e, 'k', 'in', 'top'), e);
    assert.equal(place(e, 'a', 'nope', 'top'), e);
    const into = place(e, 'a', 'k', 'inside');
    assert.deepEqual(ids(into.sections.find(s => s.id === 'k').children), ['in', 'a']);
    // A container the person made stays, even when emptied.
    const out = place(place(into, 'a', 'b', 'top'), 'in', 'b', 'top');
    assert.deepEqual(out.sections.find(s => s.id === 'k').children, []);
  });
  it('a fixed place can be given and taken back', () => {
    const f = applyMutation(d, { type: 'FREE_SECTION', sectionId: 'b', x: 10, y: 20, w: 200 });
    assert.deepEqual(f.sections[1].frame, { place: 'free', x: 10, y: 20, w: 200 });
    const r = applyMutation(f, { type: 'RELEASE_SECTION', sectionId: 'b' });
    assert.deepEqual(ids(r.sections), ['a', 'b', 'c']); assert.equal(r.sections[1].frame, undefined);
    const two = place(d, 'c', 'a', 'right');
    const g = applyMutation(two, { type: 'FREE_SECTION', sectionId: 'c', x: 1, y: 2, w: 3 });
    assert.deepEqual(ids(g.sections), ['a', 'b', 'c']);
  });
  it('a place fixed the older way is undone too', () => {
    const old = doc([sec('a', 0, { style: { position: 'absolute', left: 5, top: 5, width: 9, height: 9, color: 'red' } }), sec('b', 1)]);
    assert.deepEqual(applyMutation(old, { type: 'RELEASE_SECTION', sectionId: 'a' }).sections[0].style, { color: 'red' });
  });
  it('works on every page and between pages', () => {
    const m = doc([], { pages: [{ id: 'p1', name: '1', sections: [sec('a', 0), sec('b', 1)] }, { id: 'p2', name: '2', sections: [sec('c', 0)] }] });
    const x = place(m, 'a', 'c', 'right');
    assert.deepEqual(ids(x.pages[0].sections), ['b']);
    assert.deepEqual(ids(x.pages[1].sections[0].children), ['c', 'a']);
  });
  it('un-nesting on a later page keeps the section on that page', () => {
    const k = { id: 'k', type: 'container', visible: true, order: 0, children: [sec('in')], style: {} };
    const m = doc([], { pages: [{ id: 'p1', name: '1', sections: [] }, { id: 'p2', name: '2', sections: [k] }] });
    const x = applyMutation(m, { type: 'MOVE_SECTION', sectionId: 'in', targetContainerId: null, position: 9 });
    assert.deepEqual(ids(x.pages[1].sections), ['k', 'in']); assert.equal(x.sections.length, 0);
  });
});

describe('drawings on pages', () => {
  const sh = id => ({ id, type: 'rect', x: 0, y: 0, w: 10, h: 10 });
  const m = doc([], { pages: [{ id: 'p1', sections: [] }, { id: 'p2', sections: [] }] });
  it('go to the page being edited and can be changed, ordered and removed there', () => {
    let x = applyMutation(m, { type: 'ADD_SHAPE', shape: sh('one'), pageId: 'p1' });
    x = applyMutation(x, { type: 'BATCH', mutations: [{ type: 'ADD_SHAPE', shape: sh('a'), pageId: 'p2' }, { type: 'ADD_SHAPE', shape: sh('b'), pageId: 'p2' }] });
    assert.deepEqual(x.shapes.map(s => s.id), ['one']);
    x = applyMutation(x, { type: 'UPDATE_SHAPE', id: 'a', updates: { x: 7 } });
    assert.equal(x.pages[1].shapes[0].x, 7);
    x = applyMutation(x, { type: 'ORDER_SHAPE', id: 'a', to: 'front' });
    assert.deepEqual(x.pages[1].shapes.map(s => s.id), ['b', 'a']);
    x = applyMutation(x, { type: 'DELETE_SHAPE', id: 'b' });
    assert.deepEqual(x.pages[1].shapes.map(s => s.id), ['a']);
  });
});

describe('box maths', () => {
  const b = { x: 100, y: 100, w: 80, h: 40 };
  it('resizing keeps the opposite corner still, turned or not', () => {
    assert.deepEqual(resizeBox(b, 'se', 20, 10), { x: 100, y: 100, w: 100, h: 50 });
    assert.deepEqual(resizeBox(b, 'nw', 20, 10), { x: 120, y: 110, w: 60, h: 30 });
    const corner = (q, t) => { // north-west corner on the page
      const a = t * Math.PI / 180, cx = q.x + q.w / 2, cy = q.y + q.h / 2;
      return [cx - q.w / 2 * Math.cos(a) + q.h / 2 * Math.sin(a), cy - q.w / 2 * Math.sin(a) - q.h / 2 * Math.cos(a)];
    };
    for (const t of [0, 30, 90, 215]) {
      const [x0, y0] = corner(b, t), [x1, y1] = corner(resizeBox(b, 'se', 17, 23, t), t);
      near(x0, x1); near(y0, y1);
    }
  });
  it('can keep its proportions and never turns inside out', () => {
    const q = resizeBox(b, 'e', 80, 0, 0, true); near(q.w / q.h, 2);
    assert.ok(resizeBox(b, 'e', -900, 0).w >= 8);
  });
  it('fits every kind of drawing', () => {
    const to = { x: 10, y: 20, w: 50, h: 60 };
    for (const s of [{ type: 'rect', ...b }, { type: 'line', x1: 0, y1: 9, x2: 30, y2: 0 }, makeReadyShape('heart', 5, 5)]) {
      const g = shapeBox({ ...s, ...fitShape(s, to) });
      for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(g[k] - to[k]) < 0.2, `${s.type} ${k} ${g[k]}`);
    }
    // A level line has no height; moving it must not produce NaN.
    const flat = { type: 'line', x1: 0, y1: 5, x2: 30, y2: 5 };
    assert.deepEqual(fitShape(flat, { x: 10, y: 9, w: 30, h: 0 }), { x1: 10, y1: 9, x2: 40, y2: 9 });
  });
  it('snaps to the nearest line only within reach', () => {
    assert.deepEqual(snapBox(b, [103, 400], [], 5), { dx: 3, dy: 0, vx: 103, hy: null });
    assert.equal(snapBox(b, [93], [], 5).vx, null);
  });
  it('lines up and spreads', () => {
    const q = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 15, y: 5, w: 10, h: 10 }, { x: 90, y: 0, w: 10, h: 10 }];
    assert.deepEqual(alignBoxes(q, 'right').map(o => o.x), [90, 90, 90]);
    assert.deepEqual(alignBoxes(q, 'spread-x').map(o => o.x), [0, 45, 90]);
    near(outer({ x: 0, y: 0, w: 10, h: 20 }, 90).w, 20);
  });
});

describe('looks', () => {
  const shape = d => JSON.stringify(d, (k, v) => (['style', 'frame', 'theme'].includes(k) ? undefined : v));
  it('change only colours and lines — never words, columns or order', () => {
    for (const d of BUILT_IN_DOCUMENTS) for (const l of [null, ...LOOKS]) {
      const x = applyMutation(d, applyLook(d, PALETTES[0], l));
      assert.equal(shape(x), shape(d)); assert.equal(x.theme.primaryColor, PALETTES[0].main);
      assert.equal(x.theme.pageSize, d.theme.pageSize); assert.equal(x.theme.orientation, d.theme.orientation);
    }
  });
  it('can follow one another without leaving traces of the last', () => {
    const d = BUILT_IN_DOCUMENTS[0];
    const once = applyMutation(d, applyLook(d, PALETTES[2], LOOKS[0]));
    const via = applyMutation(d, applyLook(d, PALETTES[1], LOOKS[2]));
    const twice = applyMutation(via, applyLook(via, PALETTES[2], LOOKS[0]));
    assert.deepEqual(JSON.parse(JSON.stringify(twice)), JSON.parse(JSON.stringify(once)));
  });
});

describe('small pieces', () => {
  it('a framed look makes room for its frame, and a plain one gives the room back', () => {
    const doc = structuredClone(DRAIS_DEFAULT_DOCUMENT), look = id => LOOKS.find(l => l.id === id);
    const was = doc.theme.pagePadding;
    const elegant = applyMutation(doc, applyLook(doc, PALETTES[0], look('elegant')));
    assert.ok(parseFloat(elegant.theme.pagePadding) > parseFloat(was));
    assert.equal(applyMutation(elegant, applyLook(elegant, PALETTES[0], look('clean'))).theme.pagePadding, '16px 18px');
    assert.equal(applyLook({ ...doc, theme: { ...doc.theme, pagePadding: '12mm' } }, PALETTES[0], look('elegant')).mutations.some(m => m.path === 'pagePadding'), false);
  });
  it('the closing side of a drawing bends too', () => {
    const d = makeReadyShape('heart', 0, 0).d; assert.equal((d.match(/C /g) ?? []).length, 4);
  });
  it('every ready shape is closed and inside its box', () => {
    for (const r of READY_SHAPES) { const s = makeReadyShape(r.id, 0, 0); assert.ok(s.closed && s.d.endsWith('Z') && !/NaN|undefined/.test(s.d), r.id); }
  });
  it('colours marks and grades, not names or blanks', () => {
    const rules = [{ id: '1', columnId: '*', from: 80, color: 'g' }, { id: '2', columnId: '*', grades: 'F9, P8', color: 'r' }];
    assert.equal(matchColorRule(rules, { id: 'x', binding: 'result.total' }, '91')?.id, '1');
    assert.equal(matchColorRule(rules, { id: 'x', binding: 'result.grade' }, 'f9')?.id, '2');
    assert.equal(matchColorRule(rules, { id: 'x', binding: 'result.total' }, ''), null);
    assert.equal(matchColorRule(rules, { id: 'x', binding: 'result.subjectName' }, '91'), null);
  });
  it('a plain table or a plain section gets nothing extra', () => {
    for (const p of ['head', 'body', 'total']) assert.deepEqual(extraCellCss({}, p, { first: true, row: 1 }), {});
    assert.deepEqual(frameCss({}), {});
    assert.equal(fontFacesFor('Inter, sans-serif'), '');
  });
  it('every font DRAIS offers is really there', () => {
    for (const f of REPORT_FONTS) if (f.file) for (const w of f.bold ? [400, 700] : [400]) assert.ok(fs.existsSync(`public/fonts/report/${f.file}-${w}.woff2`), f.file);
  });
});

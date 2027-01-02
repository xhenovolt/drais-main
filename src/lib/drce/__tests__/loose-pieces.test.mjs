/** Pieces put anywhere inside a section: same place on screen and on paper, and nothing lost. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HeaderSection } from '../../../components/drce/sections/HeaderSection.tsx';
import { SignatureSection } from '../../../components/drce/sections/SignatureSection.tsx';
import { StudentInfoSection } from '../../../components/drce/sections/StudentInfoSection.tsx';
import { applyMutation } from '../mutations.ts';

const theme = { primaryColor: '#111', secondaryColor: '#222', accentColor: '#333', fontFamily: 'Arial', baseFontSize: 11 };
const ctx = { language: 'en', school: { name: 'Test School', address: 'Plot 1', contact: '0000', center_no: 'C1' } };
const header = frame => ({ id: 'header-1', type: 'header', visible: true, order: 0, style: { layout: 'three-column', logoWidth: 60, logoHeight: 60 }, frame });
const draw = (C, props) => renderToStaticMarkup(React.createElement(C, props));

test('the logo goes where it was put, and every other piece is still there', () => {
  const html = draw(HeaderSection, { section: header({ loose: { 'school:logo': { x: 45.5, y: 4 }, 'school:name': { x: 10, y: 70, w: 30, fit: true } }, looseH: 90 }), theme, ctx });
  assert.match(html, /height:90px/); assert.match(html, /left:45\.5%;top:4px/); assert.match(html, /left:10%;top:70px;width:max-content/);
  for (const w of ['Test School', 'Plot 1', '0000', 'Centre: C1']) assert.ok(html.includes(w), w);   // pieces without a place yet are not lost
});
test('designer marks never reach the printed page', () => {
  for (const frame of [undefined, { loose: { 'school:name': { x: 1, y: 1 } }, looseH: 20 }]) assert.ok(!draw(HeaderSection, { section: header(frame), theme, ctx }).includes('data-drce'));
  assert.ok(draw(HeaderSection, { section: header(), theme, ctx: { ...ctx, editor: true } }).includes('data-drce-piece="school:logo"'));
});
test('putting everything back gives exactly the first header', () => {
  const doc = { theme, watermark: {}, shapes: [], sections: [header()] };
  const put = applyMutation(doc, { type: 'SET_FRAME', sectionId: 'header-1', frame: { loose: { 'school:name': { x: 1, y: 1 } }, looseH: 20 } });
  const back = applyMutation(put, { type: 'SET_FRAME', sectionId: 'header-1', frame: { loose: undefined, looseH: undefined } });
  assert.equal(draw(HeaderSection, { section: back.sections[0], theme, ctx }), draw(HeaderSection, { section: header(), theme, ctx }));
});
test('learner details, in the old and the new look, and signatures can be placed too', () => {
  const data = { language: 'en', student: { fullName: 'Made Up', admissionNo: 'X1' }, results: [], subjects: [], assessment: {}, comments: {}, meta: {} };
  for (const look of [undefined, 'cards']) {
    const html = draw(StudentInfoSection, { theme, ctx: data, section: { id: 's', type: 'student_info', visible: true, order: 0, style: { look, code: 'code128' }, fields: [{ id: 'f1', label: 'Name', binding: 'student.fullName', visible: true, order: 0 }], frame: { loose: { 'field:f1': { x: 20, y: 5, w: 40 }, photo: { x: 80, y: 0 } }, looseH: 110 } } });
    assert.match(html, /left:20%;top:5px;width:40%/); assert.match(html, /left:80%/); assert.ok(html.includes('Made Up') && html.includes('X1'));
  }
  const sig = draw(SignatureSection, { ctx: data, section: { id: 'g', type: 'signature_block', visible: true, order: 0, signatories: [{ id: 'a', roleLabel: 'Head teacher' }, { id: 'b', roleLabel: 'Stamp' }], frame: { loose: { 'sign:a': { x: 60, y: 0, w: 30 } }, looseH: 60 } } });
  assert.match(sig, /left:60%/); assert.ok(sig.includes('Stamp'));
});

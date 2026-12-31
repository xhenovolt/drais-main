import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, LOOK_ATTRS, SCHOOL_KEYS, cleanLook, completeLook, contrast, liftForDark, lookAttrs, lookChanges, lookProblems, lookVars, consoleVars, mergeLook, readableWithWhite, radiusVars } from '@/lib/theme/look';
import { effectiveTheme, themeOutput } from '@/lib/theme/apply';
import { themeZone } from '@/lib/theme/apply';

const by = (c) => LOOKS.find((x) => x.code === c).look;
const person = { primary: '#2563eb', primaryExplicit: false, glassMode: 'school', radius: 'school', font: null, fontScale: 1 };
const school = (look) => ({ primary: null, secondary: null, accent: null, glass: false, radius: null, look });

describe('looks', () => {
  it('every shipped look is readable (WCAG AA)', () => {
    for (const l of LOOKS) assert.deepEqual(lookProblems(l.look), [], l.code);
  });
  it('white button text stays readable in dark mode, and buttons do not vanish', () => {
    for (const l of LOOKS) for (const k of ['primary', 'secondary']) {
      assert.ok(contrast('#ffffff', liftForDark(l.look[k])) >= 4.5, `${l.code} ${k}`);
      assert.ok(contrast(l.look.darkSurface, liftForDark(l.look[k])) >= 1.6, `${l.code} ${k} on the card`);
    }
  });
  it('says what is hard to read', () => {
    const bad = lookProblems({ ...by('classic'), primary: '#fde047', text: '#aaaaaa' });
    assert.ok(bad.some((m) => /primary/.test(m)) && bad.some((m) => /Text on the page/.test(m)));
  });
  it('drops anything that is not a known field with a valid value', () => {
    assert.deepEqual(cleanLook({ primary: 'red;}body{display:none', layout: 'sideways', radius: 999, font: 'comic', evil: 1, card: 'flat', scale: '1.1' }), { radius: 20, card: 'flat', scale: 1.1 });
    assert.deepEqual(cleanLook({ bg: '#000000', primary: '#123456' }, SCHOOL_KEYS), { primary: '#123456' });
    assert.equal(completeLook(null).layout, 'vertical');
  });
  it('gives light and dark different surfaces and the same names', () => {
    const a = lookVars(by('lakeside'), false); const b = lookVars(by('lakeside'), true);
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
    assert.equal(a['--color-gray-50'], '#f4f8f8'); assert.equal(b['--color-gray-800'], '#0e2426');
    assert.equal(a['--color-blue-600'], '#0f766e'); assert.equal(b['--color-blue-400'], '#2dd4bf');
  });
  it('corners follow one number', () => {
    assert.equal(radiusVars(8)['--radius-xl'], '12px'); assert.equal(radiusVars(0)['--radius-lg'], '0px'); assert.equal(radiusVars(20)['--radius-4xl'], '28px');
  });
  it('a school\'s changes: only allowed parts, and a new main colour gets its own dark highlight', () => {
    const l = mergeLook(by('chapel'), { primary: '#166534', layout: 'mini', bg: '#000000' });
    assert.equal(l.layout, 'mini'); assert.equal(l.bg, by('chapel').bg); assert.notEqual(l.darkPrimary, by('chapel').darkPrimary);
    assert.ok(contrast(l.darkPrimary, l.darkSurface) >= 4.5);
    assert.deepEqual(lookChanges(by('chapel'), l), { primary: '#166534', layout: 'mini' });
  });
  it('can darken any colour until white text reads on it', () => {
    for (const c of ['#fde047', '#ffffff', '#22c55e']) assert.ok(contrast('#ffffff', readableWithWhite(c)) >= 4.5, c);
  });
  it('the console scale is readable in every look, light and dark', () => {
    for (const l of LOOKS) for (const dark of [false, true]) {
      const v = consoleVars(l.look, dark);
      const page = v['--color-slate-950']; const box = v['--color-slate-900'];
      const text = dark ? '#e5e7eb' : v['--color-slate-100'];
      assert.ok(contrast(text, page) >= 7 && contrast(text, box) >= 7, `${l.code} ${dark}`);
      assert.ok(contrast(v['--color-indigo-400'], box) >= 4.5, `${l.code} ${dark} links`);
      assert.ok(contrast('#ffffff', v['--color-indigo-600']) >= 4.5, `${l.code} ${dark} buttons`);
    }
  });
  it('a school\'s look is only for the school app: not the console, not the login pages', () => {
    for (const p of ['/control', '/control/theme', '/login', '/auth/login', '/signup', '/forgot-password', '/theme-preview']) assert.notEqual(themeZone(p), 'school', p);
    for (const p of ['/dashboard', '/settings/theme', '/controls', '/loginhistory']) assert.equal(themeZone(p), 'school', p);
  });
});

describe('effective theme', () => {
  it('a school without a look keeps the older branding, with no look attributes', () => {
    const o = themeOutput(effectiveTheme(person, { ...school(null), primary: '#166534' }, false));
    assert.equal(o.vars['--primary'], '#166534'); assert.equal(o.vars['--color-gray-50'], undefined); assert.deepEqual(o.attrs, {});
  });
  it('a look sets attributes and variables', () => {
    const o = themeOutput(effectiveTheme(person, school(by('chapel')), false));
    assert.equal(o.attrs.layout, 'horizontal'); assert.equal(o.vars['--primary'], '#7f1d1d');
    assert.deepEqual(Object.keys(o.attrs).sort(), [...LOOK_ATTRS].sort());
    assert.deepEqual(lookAttrs(by('chapel')), o.attrs);
  });
  it('a person\'s own choices win over the school', () => {
    const t = effectiveTheme({ ...person, primaryExplicit: true, primary: '#166534', radius: 'none', font: 'roboto', fontScale: 1.2, glassMode: 'on' }, school(by('chapel')), true);
    const o = themeOutput(t);
    assert.equal(o.vars['--color-blue-400'] === by('chapel').darkPrimary, false);
    assert.equal(o.vars['--radius-lg'], '0px'); assert.match(o.vars['--app-font'], /Roboto/); assert.equal(t.fontScale, 1.2); assert.equal(t.glass, true);
  });
  it('the look\'s own text size and glass apply when the person chose nothing', () => {
    assert.equal(effectiveTheme(person, school(by('contrast')), false).fontScale, 1.1);
    assert.equal(effectiveTheme(person, school(by('glasshouse')), false).glass, true);
  });
});

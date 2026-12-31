import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SCHOOL_THEMES, CUSTOM, DEFAULT_THEME, allowedThemes, colourDistance, contrastWithWhite, mayUseTheme, themeOf } from '@/lib/theme/school-themes';

const col = (id) => SCHOOL_THEMES.find((t) => t.id === id);

describe('school themes', () => {
  it('are readable: white text on primary and secondary, accent visible on white', () => {
    for (const t of SCHOOL_THEMES) {
      assert.ok(contrastWithWhite(t.primary) >= 4.5, `${t.id} primary ${contrastWithWhite(t.primary).toFixed(2)}`);
      assert.ok(contrastWithWhite(t.secondary) >= 4.5, `${t.id} secondary ${contrastWithWhite(t.secondary).toFixed(2)}`);
      // The DRAIS accent is older than this rule and stays as schools know it.
      if (t.id !== DEFAULT_THEME) assert.ok(contrastWithWhite(t.accent) >= 2.9, `${t.id} accent ${contrastWithWhite(t.accent).toFixed(2)}`);
    }
  });
  it('have unique codes and names, and no two look the same', () => {
    assert.equal(new Set(SCHOOL_THEMES.map((t) => t.id)).size, SCHOOL_THEMES.length);
    assert.equal(new Set(SCHOOL_THEMES.map((t) => t.name)).size, SCHOOL_THEMES.length);
    for (const a of SCHOOL_THEMES) for (const b of SCHOOL_THEMES) if (a.id < b.id) {
      const d = colourDistance(a.primary, b.primary) + colourDistance(a.secondary, b.secondary);
      assert.ok(d > 10, `${a.id} and ${b.id}: ${d.toFixed(1)}`);
    }
  });
  it('are recognised from the saved colours', () => {
    for (const t of SCHOOL_THEMES) assert.equal(themeOf(t), t.id);
    assert.equal(themeOf({ primary: null, secondary: '', accent: undefined }), DEFAULT_THEME);
    assert.equal(themeOf({ ...col('forest'), accent: '#123456' }), CUSTOM);
  });
});

describe('themes a plan allows', () => {
  it('nothing stored, or something unreadable, allows everything', () => {
    for (const v of [null, undefined, '{bad', '"x"']) assert.equal(allowedThemes(v), null);
    assert.equal(mayUseTheme(null, { primary: '#123456' }, {}), true);
  });
  it('always keeps the DRAIS theme and drops unknown codes', () => {
    assert.deepEqual(allowedThemes('["forest","nope"]'), [DEFAULT_THEME, 'forest']);
    assert.deepEqual(allowedThemes([]), [DEFAULT_THEME]);
  });
  it('refuses what is not in the plan but keeps what the school already has', () => {
    const list = allowedThemes(['forest']);
    assert.equal(mayUseTheme(list, col('forest'), {}), true);
    assert.equal(mayUseTheme(list, col('wine'), {}), false);
    assert.equal(mayUseTheme(list, { ...col('forest'), accent: '#123456' }, {}), false);
    assert.equal(mayUseTheme(list, col('wine'), col('wine')), true);
    assert.equal(mayUseTheme(list, { primary: null, secondary: null, accent: null }, col('wine')), true);
  });
});

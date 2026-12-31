import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanDesign, DEFAULT_DESIGN, designBackdrop, designCss, safeLink } from '@/lib/theme/login-design';
import { contrast } from '@/lib/theme/look';
import { imageType, published } from '@/lib/theme/login-store';

describe('login design', () => {
  it('keeps only known values', () => {
    assert.deepEqual(cleanDesign(null), DEFAULT_DESIGN);
    const d = cleanDesign({ layout: 'constructor', from: 'red;}body{display:none', image: '../../etc', dim: 5, radius: 999, headline: `a\n${'x'.repeat(200)}`, note: 'yes', extra: 1 });
    assert.equal(d.layout, DEFAULT_DESIGN.layout); assert.equal(d.from, DEFAULT_DESIGN.from); assert.equal(d.image, null);
    assert.equal(d.dim, 40); assert.equal(d.radius, 20); assert.equal(d.headline.length, 80); assert.equal(d.note, false); assert.ok(!('extra' in d));
    assert.deepEqual(cleanDesign(cleanDesign(d)), d);
  });
  it('links: only safe addresses', () => {
    for (const ok of ['https://example.com/help?x=1', '/download', 'mailto:help@example.com', 'tel:+256700000000']) assert.equal(safeLink(ok), ok);
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', 'http://example.com', 'https://a b', '', null, 'java\nscript:x']) assert.equal(safeLink(bad), null, String(bad));
    assert.equal(cleanDesign({ links: [{ label: 'x', url: 'javascript:1' }, { label: '', url: '/a' }, { label: 'Help', url: '/a' }] }).links.length, 1);
  });
  it('text always reads on the background', () => {
    for (const [from, to] of [['#1d4ed8', '#0f172a'], ['#fde047', '#fef9c3'], ['#ffffff', '#000000'], ['#22c55e', '#0f172a']]) {
      const b = designBackdrop(cleanDesign({ background: 'gradient', from, to }));
      for (const c of b.background.match(/#[0-9a-f]{6}/g)) assert.ok(contrast(b.text, c) >= 4.5, `${from} ${to} ${c}`);
    }
    assert.equal(designBackdrop(cleanDesign({ background: 'image' })) !== null, true);
    assert.equal(designBackdrop(cleanDesign({ background: 'plain' })), null);
  });
  it('its CSS stays inside the login pages', () => {
    const css = designCss(DEFAULT_DESIGN);
    assert.match(css, /^\[data-login\]\{[^{}]+\}\.dark \[data-login\]\{[^{}]+\}$/); assert.ok(!css.includes('<'));
  });
  it('publishing keeps what was live, at most ten', () => {
    let s = { draft: null, live: null, past: [] };
    for (let i = 1; i <= 13; i++) s = published(s, cleanDesign({ headline: `v${i}` }), 'A', new Date(i));
    assert.equal(s.live.design.headline, 'v13'); assert.equal(s.past.length, 10); assert.equal(s.past[0].design.headline, 'v12');
    const back = published(s, null, 'A', new Date(99));
    assert.equal(back.live.design, null); assert.equal(back.past[0].design.headline, 'v13'); assert.equal(back.draft.headline, 'v13');
  });
  it('knows real pictures from their bytes and refuses SVG', () => {
    assert.equal(imageType(Buffer.from('ffd8ffe000104a4649460001', 'hex')), 'image/jpeg');
    assert.equal(imageType(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
    assert.equal(imageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')), null); assert.equal(imageType(Buffer.alloc(3)), null);
  });
});

'use client';
/** The look of the whole report: ready looks, colour sets, font, page frame and background. */
import React from 'react';
import type { DRCEDocument, DRCEMutation, DRCEPageDecorKind } from '@/lib/drce/schema';
import { LOOKS, PALETTES, applyLook, currentPalette, type Look, type Palette } from '@/lib/drce/kits';
import { PageBackdrop } from '../PageBackdrop';
import { Color, Fold, FontPick, PicturePick, Slide } from './controls';

const DECORS: [DRCEPageDecorKind, string][] = [
  ['none', 'None'], ['line', 'Line'], ['double', 'Double'], ['thick-thin', 'Thick, thin'], ['dots', 'Dots'], ['corners', 'Corners'],
  ['ornate', 'Decorated'], ['bands', 'Bands'], ['side', 'Side bar'], ['wave', 'Waves'], ['triangles', 'Triangles'],
];

export function DesignPanel({ doc, onMutate }: { doc: DRCEDocument; onMutate: (m: DRCEMutation) => void }) {
  const t = doc.theme;
  const set = (path: string, value: unknown) => onMutate({ type: 'SET_THEME', path, value });
  const pal: Palette = currentPalette(doc) ?? { id: '', name: '', main: t.primaryColor, deep: t.secondaryColor, accent: t.accentColor, tint: '#f6f7f9' };
  const decor = t.pageDecor;
  return (
    <div>
      <Fold title="Ready looks">
        <p className="text-[11px] leading-snug text-gray-500 dark:text-gray-400">Changes colours, letters and lines only. Your words, columns and order stay. Undo brings the old look back.</p>
        <div className="grid grid-cols-2 gap-2">
          {LOOKS.map(l => (
            <button key={l.id} type="button" title={l.note} data-look={l.id} onClick={() => onMutate(applyLook(doc, currentPalette(doc) ?? PALETTES[0], l))}
              className="rounded-lg border border-gray-200 dark:border-slate-600 p-1.5 text-left hover:border-indigo-500 focus-visible:outline-2 focus-visible:outline-indigo-600">
              <MiniPage look={l} pal={currentPalette(doc) ?? PALETTES[0]} />
              <span className="block mt-1 text-[11px] font-medium text-gray-700 dark:text-gray-200">{l.name}</span>
            </button>
          ))}
        </div>
      </Fold>
      <Fold title="Colours">
        <div className="grid grid-cols-6 gap-1.5">
          {PALETTES.map(p => (
            <button key={p.id} type="button" title={p.name} aria-label={p.name} data-palette={p.id} aria-pressed={pal.id === p.id} onClick={() => onMutate(applyLook(doc, p, null))}
              className={`h-9 rounded-md overflow-hidden flex border-2 ${pal.id === p.id ? 'border-indigo-600' : 'border-transparent hover:border-gray-300'}`}>
              <span className="flex-[2]" style={{ background: p.main }} /><span className="flex-1" style={{ background: p.accent }} />
            </button>
          ))}
        </div>
        <Color label="School colour" value={t.primaryColor} onChange={v => v && /^#[0-9a-f]{6}$/i.test(v) && onMutate(applyLook(doc, own(v, t.accentColor), null))} />
      </Fold>
      <Fold title="Letters">
        <FontPick label="Page font" value={t.fontFamily} onChange={v => v && set('fontFamily', v)} />
      </Fold>
      <Fold title="Frame around the page">
        <div className="grid grid-cols-4 gap-1.5">
          {DECORS.map(([k, name]) => (
            <button key={k} type="button" aria-pressed={(decor?.kind ?? 'none') === k} data-decor={k}
              onClick={() => set('pageDecor', k === 'none' ? undefined : { kind: k, color: decor?.color ?? pal.main, color2: decor?.color2 ?? pal.accent })}
              className={`rounded-md border p-1 ${(decor?.kind ?? 'none') === k ? 'border-indigo-600' : 'border-gray-200 dark:border-slate-600 hover:border-gray-400'}`}>
              <span className="block relative mx-auto bg-white overflow-hidden" style={{ width: 42, height: 56 }}>
                <span className="absolute left-0 top-0" style={{ width: 210, height: 280, transform: 'scale(0.2)', transformOrigin: '0 0' }}>
                  {k !== 'none' && <PageBackdrop theme={{ ...t, pageBackground2: undefined, pageImage: undefined, pageDecor: { kind: k, color: pal.main, color2: pal.accent, ...(k === 'wave' ? { size: 50 } : {}) } }} />}
                </span>
              </span>
              <span className="block text-[10px] leading-tight mt-0.5 text-gray-600 dark:text-gray-300">{name}</span>
            </button>
          ))}
        </div>
        {decor && (
          <>
            <Color label="Colour" value={decor.color} onChange={v => set('pageDecor', { ...decor, color: v ?? pal.main })} />
            <Color label="Second" value={decor.color2} onChange={v => set('pageDecor', { ...decor, color2: v })} />
            <Slide label="Size" value={decor.size} rest={SIZE[decor.kind] ?? 2} min={1} max={decor.kind === 'triangles' || decor.kind === 'wave' || decor.kind === 'ornate' || decor.kind === 'corners' ? 200 : 40} onChange={v => set('pageDecor', { ...decor, size: v })} />
            {!['bands', 'side', 'wave', 'triangles'].includes(decor.kind) && <Slide label="From the edge" value={decor.inset} rest={10} min={0} max={40} onChange={v => set('pageDecor', { ...decor, inset: v })} />}
          </>
        )}
      </Fold>
      <Fold title="Page background" open={false}>
        <Color label="Colour" value={t.pageBackground} onChange={v => set('pageBackground', v ?? '#ffffff')} />
        <Color label="Fades into" value={t.pageBackground2} none="One colour only" onChange={v => set('pageBackground2', v)} />
        {t.pageBackground2 && <Slide label="Direction" value={t.pageBackgroundAngle} rest={180} min={0} max={360} step={15} unit="°" onChange={v => set('pageBackgroundAngle', v)} />}
        <PicturePick label="Picture" value={t.pageImage} onChange={v => set('pageImage', v)} />
        {t.pageImage && <Slide label="Strength" value={t.pageImageOpacity == null ? undefined : Math.round(t.pageImageOpacity * 100)} rest={15} min={3} max={100} unit="%" onChange={v => set('pageImageOpacity', v == null ? undefined : v / 100)} />}
      </Fold>
    </div>
  );
}

const SIZE: Partial<Record<DRCEPageDecorKind, number>> = { line: 2, double: 2, 'thick-thin': 7, dots: 4, corners: 46, ornate: 74, bands: 16, side: 14, wave: 64, triangles: 110 };

/** A set made from one school colour: a darker one for headings and a very light one for boxes. */
function own(main: string, accent: string): Palette {
  const c = [1, 3, 5].map(i => parseInt(main.slice(i, i + 2), 16));
  const mix = (to: number, k: number) => `#${c.map(v => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join('')}`;
  return { id: 'own', name: 'Your colour', main, deep: mix(0, 0.45), accent, tint: mix(255, 0.93) };
}

function MiniPage({ look, pal }: { look: Look; pal: Palette }) {
  const d = look.decor(pal), b = look.banner, head = look.table === 'line-only' ? 'transparent' : look.table === 'dark-stripes' ? pal.deep : pal.main;
  return (
    <span className="block relative bg-white overflow-hidden rounded-sm border border-gray-100" style={{ height: 118 }}>
      <span className="absolute left-0 top-0" style={{ width: 400, height: 420, transform: 'scale(0.282)', transformOrigin: '0 0' }}>
        {d && <PageBackdrop theme={{ pageBackground: '#fff', pageDecor: d } as DRCEDocument['theme']} />}
        <span className="absolute block text-center" style={{ left: 44, right: 44, top: 46, color: pal.deep, fontFamily: look.heading, fontSize: 30, fontWeight: 700, lineHeight: 1.1, whiteSpace: 'nowrap' }}>Report Card</span>
        <span className="absolute block" style={{ left: 44, right: 44, top: 96, height: 30, borderRadius: look.radius, background: b === 'filled' || b === 'gradient' ? pal.main : b === 'soft' ? pal.tint : 'transparent', border: b === 'outline' ? `3px solid ${pal.main}` : undefined, borderBottom: b === 'outline' || b === 'underline' ? `3px solid ${b === 'underline' ? pal.accent : pal.main}` : undefined }} />
        <span className="absolute block" style={{ left: 44, right: 44, top: 148, height: 26, background: head, borderBottom: `3px solid ${pal.accent}` }} />
        {[0, 1, 2, 3, 4, 5].map(i => <span key={i} className="absolute block" style={{ left: 44, right: 44, top: 177 + i * 28, height: 27, background: i % 2 && look.table.includes('stripes') ? (look.table === 'soft-stripes' ? pal.tint : '#eef0f3') : 'transparent', borderBottom: look.table.includes('soft') ? undefined : '2px solid #d5dde8', border: look.table === 'filled-grid' ? '2px solid #94a3b8' : undefined }} />)}
      </span>
    </span>
  );
}

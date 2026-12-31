'use client';

/**
 * The controls that change a look, shared by the school's Settings → Theme and the Control Center
 * theme editor. The two consoles colour their pages differently, so each passes its own classes.
 */
import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { FONT_CHOICES, normalizeHex } from '@/lib/theme/palette';
import { contrast, readableWithWhite, type Look } from '@/lib/theme/look';

export interface LookUi { title: string; hint: string; on: string; off: string; input: string; warn: string; link: string }
export type SetLook = <K extends keyof Look>(key: K, value: Look[K]) => void;

const TEXT: Partial<Record<keyof Look, { title: string; hint: string; options: [unknown, string][] }>> = {
  layout: { title: 'Menu', hint: 'On computers. Phones always use the bottom bar.', options: [['vertical', 'Side menu'], ['mini', 'Small side menu'], ['horizontal', 'Across the top']] },
  width: { title: 'Page width', hint: '', options: [['full', 'Full width'], ['boxed', 'Centred']] },
  header: { title: 'Top bar', hint: '', options: [['sticky', 'Stays in view'], ['static', 'Scrolls away']] },
  sidebar: { title: 'Menu colour', hint: '', options: [['light', 'Light'], ['dark', 'Dark'], ['colour', 'Main colour'], ['gradient', 'Two colours'], ['glass', 'Glass']] },
  frame: { title: 'Side menu position', hint: '', options: [['edge', 'At the edge'], ['floating', 'Floating']] },
  active: { title: 'Selected menu item', hint: '', options: [['soft', 'Soft'], ['filled', 'Filled'], ['pill', 'Pill'], ['bar', 'Line']] },
  bar: { title: 'Top bar style', hint: '', options: [['plain', 'Plain'], ['glass', 'Glass'], ['colour', 'Main colour'], ['clear', 'See-through']] },
  card: { title: 'Cards', hint: '', options: [['shadow', 'Shadow'], ['border', 'Outline'], ['flat', 'Flat'], ['glass', 'Glass']] },
  button: { title: 'Main buttons', hint: '', options: [['solid', 'Solid'], ['gradient', 'Two colours'], ['soft', 'Soft'], ['outline', 'Outline']] },
  table: { title: 'Tables', hint: '', options: [['plain', 'Plain'], ['striped', 'Striped'], ['lined', 'Grid lines']] },
  density: { title: 'Rows', hint: 'Space between lines in tables and the menu.', options: [['comfortable', 'Roomy'], ['compact', 'Compact']] },
  scale: { title: 'Text size', hint: '', options: [[0.95, 'Small'], [1, 'Normal'], [1.05, 'Larger'], [1.1, 'Large'], [1.2, 'Largest']] },
  mode: { title: 'Light or dark', hint: '', options: [['auto', 'Same as the device'], ['light', 'Light'], ['dark', 'Dark']] },
};

export function LookChoice({ look, set, field, ui, disabled }: { look: Look; set: SetLook; field: keyof typeof TEXT; ui: LookUi; disabled?: boolean }) {
  const t = TEXT[field]!;
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className={ui.title}>{t.title}</legend>
      {t.hint && <p className={ui.hint}>{t.hint}</p>}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {t.options.map(([v, label]) => (
          <button key={String(v)} type="button" aria-pressed={look[field] === v} onClick={() => set(field, v as never)} className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${look[field] === v ? ui.on : ui.off}`}>{label}</button>
        ))}
      </div>
    </fieldset>
  );
}

export function LookCorners({ look, set, ui, disabled }: { look: Look; set: SetLook; ui: LookUi; disabled?: boolean }) {
  return (
    <label className="block">
      <span className={ui.title}>Corners</span>
      <span className="mt-1.5 flex items-center gap-3">
        <input type="range" min={0} max={20} step={1} value={look.radius} disabled={disabled} onChange={(e) => set('radius', Number(e.target.value))} className="w-full max-w-56 accent-blue-600" aria-valuetext={look.radius === 0 ? 'Square' : `${look.radius} pixels`} />
        <span aria-hidden className="h-7 w-10 flex-shrink-0 border-2 border-current opacity-60" style={{ borderRadius: Math.min(14, look.radius) }} />
      </span>
    </label>
  );
}

export function LookFont({ look, set, ui, disabled }: { look: Look; set: SetLook; ui: LookUi; disabled?: boolean }) {
  return (
    <label className="block">
      <span className={ui.title}>Font</span>
      <select value={look.font} disabled={disabled} onChange={(e) => set('font', e.target.value)} className={`mt-1.5 block w-full max-w-72 ${ui.input}`}>
        {FONT_CHOICES.filter((f) => f.id !== 'mono').map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
      </select>
    </label>
  );
}

/** One colour. `onWhite` colours carry white text, so it says when that would be hard to read. */
export function LookColour({ look, set, field, label, onWhite, ui, disabled }: { look: Look; set: SetLook; field: 'primary' | 'secondary' | 'accent' | 'bg' | 'surface' | 'text' | 'darkPrimary' | 'darkBg' | 'darkSurface' | 'success' | 'warning' | 'danger'; label: string; onWhite?: boolean; ui: LookUi; disabled?: boolean }) {
  const [typed, setTyped] = React.useState<string>(look[field]);
  React.useEffect(() => setTyped(look[field]), [look, field]);
  const poor = onWhite && contrast('#ffffff', look[field]) < 4.5;
  return (
    <div className="min-w-0">
      <span className={ui.title}>{label}</span>
      <div className="mt-1.5 flex items-center gap-2">
        <input type="color" aria-label={label} value={look[field]} disabled={disabled} onChange={(e) => set(field, e.target.value)} className="h-9 w-11 flex-shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0" />
        <input type="text" aria-label={`${label}, colour code`} value={typed} disabled={disabled} maxLength={7} spellCheck={false}
          onChange={(e) => { setTyped(e.target.value); const c = normalizeHex(e.target.value); if (c && e.target.value.length === 7) set(field, c); }} onBlur={() => { const c = normalizeHex(typed); if (c) set(field, c); else setTyped(look[field]); }}
          className={`w-24 font-mono ${ui.input}`} />
      </div>
      {poor && (
        <p role="status" className={`mt-1 flex items-start gap-1 ${ui.warn}`}><AlertTriangle className="mt-0.5 h-3 w-3 flex-shrink-0" /><span>White text is hard to read on this. <button type="button" disabled={disabled} onClick={() => set(field, readableWithWhite(look[field]))} className={ui.link}>Make it darker</button></span></p>
      )}
    </div>
  );
}

/** A small drawing of a look, for the cards people choose from. */
export function LookThumb({ look: l, className = '' }: { look: Look; className?: string }) {
  const side = l.sidebar === 'light' || l.sidebar === 'glass' ? l.surface : l.sidebar === 'dark' ? l.darkSurface : l.sidebar === 'gradient' ? `linear-gradient(170deg, ${l.primary}, ${l.secondary})` : l.primary;
  const lightSide = l.sidebar === 'light' || l.sidebar === 'glass';
  const r = Math.min(7, l.radius / 2.6);
  const card: React.CSSProperties = {
    borderRadius: r, background: l.card === 'glass' ? 'rgb(255 255 255 / .62)' : l.surface,
    border: `1px solid ${l.card === 'border' ? '#b8bfca' : l.card === 'flat' ? 'transparent' : 'rgb(120 130 150 / .18)'}`,
    boxShadow: l.card === 'shadow' ? '0 2px 6px rgb(15 23 42 / .14)' : 'none',
  };
  const button: React.CSSProperties = {
    borderRadius: r, height: 9, width: 30,
    background: l.button === 'gradient' ? `linear-gradient(90deg, ${l.primary}, ${l.secondary})` : l.button === 'solid' ? l.primary : l.button === 'soft' ? `${l.primary}33` : 'transparent',
    boxShadow: l.button === 'outline' ? `inset 0 0 0 1.5px ${l.primary}` : 'none',
  };
  const top = l.layout === 'horizontal'; const mini = l.layout === 'mini';
  const item = (i: number, wide: boolean) => <span key={i} style={{ height: 4, width: wide ? 16 : 6, borderRadius: 2, background: lightSide ? (i === 0 ? l.primary : '#c3cad5') : `rgb(255 255 255 / ${i === 0 ? 0.95 : 0.5})` }} />;
  return (
    <span aria-hidden className={`flex flex-col overflow-hidden ${className}`} style={{ background: l.card === 'glass' ? `linear-gradient(130deg, ${l.primary}40, ${l.bg}, ${l.secondary}33)` : l.bg }}>
      <span className="flex items-center gap-1 px-2" style={{ height: 13, background: l.bar === 'colour' ? l.primary : l.bar === 'clear' ? 'transparent' : l.surface, borderBottom: l.bar === 'clear' ? 'none' : '1px solid rgb(120 130 150 / .22)' }}><span style={{ width: 8, height: 5, borderRadius: 2, background: l.bar === 'colour' ? '#fff' : l.primary }} /><span className="ms-auto" style={{ width: 6, height: 6, borderRadius: 9, background: l.secondary }} /></span>
      {top && <span className="flex items-center gap-1.5 px-2" style={{ height: 11, background: side }}>{[0, 1, 2, 3].map((i) => item(i, true))}</span>}
      <span className="flex min-h-0 flex-1">
        {!top && <span className="flex flex-col gap-1.5 p-1.5" style={{ width: mini ? 16 : 32, background: side, ...(l.frame === 'floating' ? { margin: 4, borderRadius: r } : {}), borderInlineEnd: lightSide ? '1px solid rgb(120 130 150 / .22)' : 'none' }}>{[0, 1, 2, 3, 4].map((i) => item(i, !mini))}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-2" style={{ paddingInline: l.width === 'boxed' ? 14 : 8 }}>
          <span className="flex items-center"><span style={{ height: 5, width: 34, borderRadius: 2, background: l.text, opacity: 0.8 }} /><span className="ms-auto" style={button} /></span>
          <span className="flex gap-1.5">{[l.primary, l.secondary, l.accent].map((c, i) => <span key={i} className="flex flex-1 items-end p-1" style={{ ...card, height: 20 }}><span style={{ height: 4, width: '60%', borderRadius: 2, background: c }} /></span>)}</span>
          <span className="flex flex-1 flex-col justify-evenly overflow-hidden px-1" style={card}>{[0, 1, 2].map((i) => <span key={i} style={{ height: 5, borderRadius: 1, background: l.table === 'striped' && i % 2 ? `${l.primary}22` : 'transparent', borderBottom: l.table === 'lined' ? '1px solid #8a93a3' : 'none' }}><span className="block" style={{ height: 3, width: `${70 - i * 14}%`, borderRadius: 2, background: '#c3cad5' }} /></span>)}</span>
        </span>
      </span>
    </span>
  );
}

/**
 * One-click looks for a whole report.
 *
 * A look only changes colours, fonts, lines and the page frame. It never adds,
 * removes, moves or re-words anything, and it is applied as one BATCH, so one
 * Undo brings the previous look back.
 */
import type { DRCEDocument, DRCEMutation, DRCEPageDecor, DRCESection, DRCEContainerSection } from './schema';
import { REPORT_FONTS } from './fonts';

export interface Palette { id: string; name: string; main: string; deep: string; accent: string; tint: string }

export const PALETTES: Palette[] = [
  { id: 'navy',     name: 'Navy and gold',      main: '#1e3a8a', deep: '#172554', accent: '#c8922a', tint: '#eef2fb' },
  { id: 'royal',    name: 'Royal blue',         main: '#2563eb', deep: '#1e3a8a', accent: '#0ea5e9', tint: '#eff6ff' },
  { id: 'sky',      name: 'Sky',                main: '#0369a1', deep: '#0c4a6e', accent: '#38bdf8', tint: '#f0f9ff' },
  { id: 'forest',   name: 'Forest green',       main: '#166534', deep: '#14532d', accent: '#ca8a04', tint: '#f0fdf4' },
  { id: 'teal',     name: 'Teal',               main: '#0f766e', deep: '#134e4a', accent: '#f59e0b', tint: '#f0fdfa' },
  { id: 'maroon',   name: 'Maroon',             main: '#7f1d1d', deep: '#450a0a', accent: '#b45309', tint: '#fdf3f2' },
  { id: 'crimson',  name: 'Crimson',            main: '#be123c', deep: '#881337', accent: '#475569', tint: '#fff1f2' },
  { id: 'purple',   name: 'Purple',             main: '#6b21a8', deep: '#3b0764', accent: '#d97706', tint: '#faf5ff' },
  { id: 'orange',   name: 'Burnt orange',       main: '#c2410c', deep: '#7c2d12', accent: '#1e40af', tint: '#fff7ed' },
  { id: 'brown',    name: 'Coffee',             main: '#6f4518', deep: '#3f2a14', accent: '#a16207', tint: '#faf6f0' },
  { id: 'slate',    name: 'Slate',              main: '#334155', deep: '#0f172a', accent: '#64748b', tint: '#f8fafc' },
  { id: 'black',    name: 'Black and white',    main: '#111111', deep: '#000000', accent: '#555555', tint: '#f5f5f5' },
];

const font = (label: string) => REPORT_FONTS.find(f => f.label === label)!.value;

interface Look {
  id: string; name: string; note: string;
  body: string; heading: string;
  banner: 'filled' | 'outline' | 'soft' | 'underline' | 'gradient';
  radius: number;
  table: 'filled-rows' | 'filled-grid' | 'soft-stripes' | 'line-only' | 'dark-stripes';
  decor: (p: Palette) => DRCEPageDecor | undefined;
}

export const LOOKS: Look[] = [
  { id: 'clean',     name: 'Clean',       note: 'Plain white page, light lines',              body: font('Inter'), heading: font('Inter'), banner: 'filled', radius: 4, table: 'filled-rows', decor: () => undefined },
  { id: 'modern',    name: 'Modern',      note: 'Rounded, colour bands top and bottom',       body: font('Poppins'), heading: font('Poppins'), banner: 'gradient', radius: 10, table: 'soft-stripes', decor: p => ({ kind: 'bands', color: p.main, color2: p.accent, size: 12 }) },
  { id: 'classic',   name: 'Classic',     note: 'Serif letters inside a double line',         body: font('Times New Roman'), heading: font('Times New Roman'), banner: 'outline', radius: 0, table: 'filled-grid', decor: p => ({ kind: 'double', color: p.main, color2: p.accent, inset: 8, size: 3 }) },
  { id: 'elegant',   name: 'Elegant',     note: 'Fine serif with decorated corners',          body: font('EB Garamond'), heading: font('Playfair Display'), banner: 'underline', radius: 0, table: 'line-only', decor: p => ({ kind: 'ornate', color: p.main, color2: p.accent, inset: 8, size: 58 }) },
  { id: 'bold',      name: 'Bold',        note: 'Strong headings, dark table head',           body: font('Montserrat'), heading: font('Oswald'), banner: 'filled', radius: 0, table: 'dark-stripes', decor: p => ({ kind: 'side', color: p.main, color2: p.accent, size: 10 }) },
  { id: 'friendly',  name: 'Friendly',    note: 'Soft round letters and waves, for juniors',  body: font('Nunito'), heading: font('Quicksand'), banner: 'soft', radius: 16, table: 'soft-stripes', decor: p => ({ kind: 'wave', color: p.main, color2: p.accent, size: 40 }) },
  { id: 'certificate', name: 'Certificate', note: 'Thick and thin frame, capital headings',   body: font('Merriweather'), heading: font('Cinzel'), banner: 'outline', radius: 0, table: 'line-only', decor: p => ({ kind: 'thick-thin', color: p.main, color2: p.accent, inset: 6, size: 6 }) },
  { id: 'corner',    name: 'Corner',      note: 'Coloured corners on a clean page',           body: font('Lato'), heading: font('Montserrat'), banner: 'filled', radius: 6, table: 'filled-rows', decor: p => ({ kind: 'triangles', color: p.main, color2: p.accent, size: 78 }) },
];

/** See-through or white: a section drawn in lines rather than filled. */
const open = (c: unknown) => !c || /^(transparent|#fff|#ffffff|white)$/i.test(String(c));
/** Light fill, where dark letters belong. */
const light = (c: unknown) => { const m = /^#([0-9a-f]{6})$/i.exec(String(c)); if (!m) return false; const n = parseInt(m[1], 16); return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) > 200; };

const flat = (arr: DRCESection[]): DRCESection[] =>
  arr.flatMap(s => [s, ...(s.type === 'container' ? flat((s as DRCEContainerSection).children ?? []) : [])]);

export function allSections(doc: DRCEDocument): DRCESection[] {
  return flat([
    ...(doc.sections ?? []),
    ...(doc.pages ?? []).flatMap(p => [...(p.sections ?? []), ...(p.pageHeader ? [p.pageHeader] : []), ...(p.pageFooter ? [p.pageFooter] : [])]),
  ]);
}

/** Colours (and, with a look, shapes and lines) for one section. */
function sectionStyle(s: DRCESection, p: Palette, look: Look | null): Record<string, unknown> {
  const r = look?.radius;
  const withRadius = (o: Record<string, unknown>, max = 99) => (r == null ? o : { ...o, borderRadius: Math.min(r, max) });
  switch (s.type) {
    case 'header': {
      const st = s.style;
      const line = look ? `2px solid ${p.accent}` : st.borderBottom?.replace(/#[0-9a-f]{3,8}\b/i, p.accent);
      const name = { ...(st.nameStyle ?? {}), color: p.deep };
      return { borderBottom: line, nameStyle: name, ...(st.arabicNameStyle ? { arabicNameStyle: { ...st.arabicNameStyle, color: p.deep } } : {}) };
    }
    case 'banner': {
      const was = s.style.backgroundColor;
      // Colours alone keep the kind of banner it already is.
      const b = look?.banner ?? (s.frame?.bg2 && open(was) ? 'gradient' : open(was) ? 'keep' : light(was) ? 'soft' : 'filled');
      if (b === 'keep') return { color: p.deep };
      if (b === 'outline')   return withRadius({ backgroundColor: '#ffffff', color: p.deep });
      if (b === 'underline') return withRadius({ backgroundColor: 'transparent', color: p.deep });
      if (b === 'gradient')  return withRadius({ backgroundColor: 'transparent', color: '#ffffff' });
      if (b === 'soft')      return withRadius({ backgroundColor: p.tint, color: p.deep });
      return withRadius({ backgroundColor: p.main, color: '#ffffff' });
    }
    case 'ribbon':       return { background: p.main, color: '#ffffff', ...(s.style.strokeWidth ? { strokeColor: p.deep } : {}) };
    case 'student_info': return withRadius({ background: p.tint, labelColor: '#475569', valueColor: p.deep });
    case 'results_table': {
      const t = look?.table;
      const base = { totalsBackground: p.tint, totalsColor: p.deep, rowColor: '#1f2937' };
      if (!t) return open(s.style.headerBackground)
        ? { ...base, headerColor: p.deep, ...(s.style.lines ? { lineColor: p.accent } : {}) }
        : { ...base, headerBackground: p.main, headerColor: '#ffffff', ...(s.style.stripe ? { stripe: p.tint } : {}) };
      const plain = { ...base, stripe: '', rowPadding: 5 };
      if (t === 'filled-grid')  return { ...plain, headerBackground: p.main, headerColor: '#ffffff', lines: 'grid', lineColor: '#94a3b8' };
      if (t === 'soft-stripes') return { ...plain, headerBackground: p.main, headerColor: '#ffffff', lines: 'none', stripe: p.tint };
      if (t === 'dark-stripes') return { ...plain, headerBackground: p.deep, headerColor: '#ffffff', lines: 'rows', lineColor: '#e2e8f0', stripe: '#f6f7f9', firstColumnBold: true };
      if (t === 'line-only')    return { ...plain, headerBackground: '#ffffff', headerColor: p.deep, lines: 'rows', lineColor: p.accent };
      return { ...plain, headerBackground: p.main, headerColor: '#ffffff', lines: 'rows', lineColor: '#d5dde8' };
    }
    case 'assessment':   return withRadius({ background: p.tint, headerBackground: p.tint, borderColor: p.accent, labelColor: '#475569', valueColor: p.deep }, 12);
    case 'comments':     return { ribbonBackground: p.main, ribbonColor: '#ffffff', textColor: p.deep };
    case 'promotion_directive': return withRadius({ backgroundColor: p.tint, labelColor: '#475569', valueColor: p.deep });
    case 'grade_table':  return { headerBackground: p.tint, border: `1px solid ${look?.table === 'line-only' ? p.accent : '#b8c2d0'}` };
    case 'divider':      return { color: p.accent };
    case 'next_term_begins': return withRadius({ background: p.tint, color: p.deep, borderColor: p.accent });
    case 'table':        return { headerBackground: p.tint, stripe: '' };
    case 'competency_table': case 'descriptor_grid': case 'skills_block': return { headerBackground: p.tint };
    case 'aoi_breakdown': case 'project_outcomes': return { headerBackground: p.tint, accentColor: p.main };
    case 'narrative_block': return { background: p.tint, color: p.deep, borderLeft: s.style?.borderLeft && !/^0|none/.test(s.style.borderLeft) ? `3px solid ${p.accent}` : s.style?.borderLeft };
    case 'signature_block': return { lineColor: p.deep, nameColor: p.deep };
    case 'chart':        return { color: p.main, compareColor: p.accent };
    case 'stat_cards':   return { accent: p.main, valueColor: p.deep, ...(r == null ? {} : { radius: Math.min(r, 12) }) };
    default: return {};
  }
}

function sectionFrame(s: DRCESection, p: Palette, look: Look | null): Record<string, unknown> | null {
  if (!look) {
    if (s.type !== 'banner' || !s.frame) return null;
    return { ...(s.frame.bg ? { bg: p.main } : {}), ...(s.frame.bg2 ? { bg2: p.deep } : {}), ...(s.frame.borderColor ? { borderColor: s.frame.borderSides?.length === 1 ? p.accent : p.main } : {}) };
  }
  if (s.type === 'banner') {
    const none = { bg: undefined, bg2: undefined, bgAngle: undefined, borderWidth: undefined, borderColor: undefined, borderSides: undefined, borderStyle: undefined, radius: undefined };
    const f = { ...none, font: look.heading };
    if (look.banner === 'outline')   return { ...f, borderWidth: 2, borderColor: p.main };
    if (look.banner === 'gradient')  return { ...f, bg: p.main, bg2: p.deep, radius: look.radius };
    if (look.banner === 'underline') return { ...f, borderWidth: 2, borderColor: p.accent, borderSides: ['bottom'] };
    return f;
  }
  if (s.type === 'header') return { font: look.heading };
  if (s.type === 'ribbon') return { font: look.heading };
  return null;
}

/** Space the page needs inside each frame: top, right, bottom, left. */
const ROOM: Record<string, number[]> = { bands: [28, 20, 28, 20], double: [24, 26, 24, 26], ornate: [36, 34, 36, 34], side: [18, 20, 18, 30], wave: [46, 20, 46, 20], 'thick-thin': [26, 28, 26, 28], triangles: [20, 22, 20, 22] };
const PLAIN = '16px 18px';
const four = (v: number[]) => v.map(n => `${n}px`).join(' ');

/** Padding that keeps the words off the frame, never less than the page already has. */
function roomFor(doc: DRCEDocument, kind: string | undefined): string | null {
  const given = Object.values(ROOM).some(r => four(r) === doc.theme.pagePadding);
  const now = given ? PLAIN : doc.theme.pagePadding ?? PLAIN;
  const v = now.trim().split(/\s+/).map(x => (/^\d+(\.\d+)?(px)?$/.test(x) ? parseFloat(x) : NaN));
  if (!v.length || v.some(Number.isNaN)) return null;          // in mm or the like: the school's own choice
  const need = kind ? ROOM[kind] : undefined;
  if (!need) return given ? PLAIN : null;
  const has = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
  const next = four(need.map((n, i) => Math.max(n, has[i])));
  return next === doc.theme.pagePadding ? null : next;
}

/** The changes that give `doc` this colour set, and this look when one is given. */
export function applyLook(doc: DRCEDocument, palette: Palette, look: Look | null): DRCEMutation {
  const out: DRCEMutation[] = [
    { type: 'SET_THEME', path: 'primaryColor', value: palette.main },
    { type: 'SET_THEME', path: 'secondaryColor', value: palette.deep },
    { type: 'SET_THEME', path: 'accentColor', value: palette.accent },
  ];
  if (look) {
    out.push({ type: 'SET_THEME', path: 'fontFamily', value: look.body });
    out.push({ type: 'SET_THEME', path: 'pageDecor', value: look.decor(palette) });
    const room = roomFor(doc, look.decor(palette)?.kind);
    if (room) out.push({ type: 'SET_THEME', path: 'pagePadding', value: room });
    // The older plain page border and a frame would sit on top of each other.
    if (doc.theme.pageBorder?.enabled) out.push({ type: 'SET_THEME', path: 'pageBorder.enabled', value: false });
  } else if (doc.theme.pageDecor && doc.theme.pageDecor.kind !== 'none') {
    out.push({ type: 'SET_THEME', path: 'pageDecor', value: { ...doc.theme.pageDecor, color: palette.main, color2: palette.accent } });
  }
  for (const s of allSections(doc)) {
    for (const [path, value] of Object.entries(sectionStyle(s, palette, look))) {
      if (value !== undefined) out.push({ type: 'SET_SECTION_STYLE', sectionId: s.id, path, value });
    }
    const frame = sectionFrame(s, palette, look);
    if (frame) out.push({ type: 'SET_FRAME', sectionId: s.id, frame });
  }
  return { type: 'BATCH', mutations: out };
}

/** The palette a report is using now, when it is one of ours. */
export function currentPalette(doc: DRCEDocument): Palette | undefined {
  return PALETTES.find(p => p.main === doc.theme.primaryColor && p.accent === doc.theme.accentColor);
}
export type { Look };

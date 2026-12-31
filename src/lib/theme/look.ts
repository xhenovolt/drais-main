/**
 * Looks: a complete theme as DATA. Colours, font, corners, layout, sidebar, cards, buttons and
 * tables. PURE (no DOM, no server imports), shared by the live app, both settings pages, the
 * Control Center editor and the tests.
 *
 * Who uses it: each school picks and changes its own in Settings → School Theme, and the Control
 * Center picks one for itself in Control Center → Theme. The two never touch each other: a school
 * keeps a full copy of its own look, so nothing done elsewhere (not even a change to the list
 * below) alters a school. A school that never picked one keeps the older colours-only branding.
 *
 * How a look reaches ~1,900 existing screens without editing them:
 *   • lookVars  → CSS variables that Tailwind's own utilities read (blue, violet, grey, radius…)
 *   • lookAttrs → data-* attributes on <html> that the "Looks" rules in globals.css act on
 */
import { colorScale, fontChoice, hexToOklch, normalizeHex, FONT_CHOICES } from '@/lib/theme/palette';

export const LAYOUTS = ['vertical', 'mini', 'horizontal'] as const;
export const WIDTHS = ['full', 'boxed'] as const;
export const HEADERS = ['sticky', 'static'] as const;
export const SIDEBARS = ['light', 'dark', 'colour', 'gradient', 'glass'] as const;
export const FRAMES = ['edge', 'floating'] as const;
export const ACTIVES = ['soft', 'filled', 'pill', 'bar'] as const;
export const BARS = ['plain', 'glass', 'colour', 'clear'] as const;
export const CARDS = ['shadow', 'border', 'flat', 'glass'] as const;
export const BUTTONS = ['solid', 'gradient', 'soft', 'outline'] as const;
export const TABLES = ['plain', 'striped', 'lined'] as const;
export const DENSITIES = ['comfortable', 'compact'] as const;
export const MODES = ['auto', 'light', 'dark'] as const;
export const SCALES = [0.95, 1, 1.05, 1.1, 1.2] as const;

export interface Look {
  primary: string; secondary: string; accent: string;
  /** Page, card and text colours in light mode. */
  bg: string; surface: string; text: string;
  /** Link and highlight colour, page and card colours in dark mode. */
  darkPrimary: string; darkBg: string; darkSurface: string;
  success: string; warning: string; danger: string;
  layout: typeof LAYOUTS[number]; width: typeof WIDTHS[number]; header: typeof HEADERS[number];
  sidebar: typeof SIDEBARS[number]; frame: typeof FRAMES[number]; active: typeof ACTIVES[number]; bar: typeof BARS[number];
  card: typeof CARDS[number]; button: typeof BUTTONS[number];
  table: typeof TABLES[number]; density: typeof DENSITIES[number];
  /** Corner size of a card in px, 0 to 20. Every other corner follows it. */
  radius: number;
  font: string; scale: number; mode: typeof MODES[number];
}
export type LookKey = keyof Look;

export interface LookEntry { code: string; name: string; description: string; look: Look }

export const COLOUR_KEYS = ['primary', 'secondary', 'accent', 'bg', 'surface', 'text', 'darkPrimary', 'darkBg', 'darkSurface', 'success', 'warning', 'danger'] as const;
/** What a school may change on top of the look it picked. The page colours belong to the look. */
export const SCHOOL_KEYS: LookKey[] = ['primary', 'secondary', 'accent', 'layout', 'width', 'header', 'sidebar', 'frame', 'active', 'bar', 'card', 'button', 'table', 'density', 'radius', 'font', 'scale', 'mode'];

const base: Look = {
  primary: '#2563eb', secondary: '#7c3aed', accent: '#0369a1', bg: '#f8fafc', surface: '#ffffff', text: '#0f172a',
  darkPrimary: '#60a5fa', darkBg: '#0b1120', darkSurface: '#111a2e', success: '#15803d', warning: '#b45309', danger: '#dc2626',
  layout: 'vertical', width: 'full', header: 'sticky', sidebar: 'light', frame: 'edge', active: 'soft', bar: 'plain', card: 'shadow', button: 'solid', table: 'plain',
  density: 'comfortable', radius: 8, font: 'inter', scale: 1, mode: 'auto',
};
export const DEFAULT_LOOK = 'classic';

const e = (code: string, name: string, description: string, look: Partial<Look>): LookEntry =>
  ({ code, name, description, look: { ...base, ...look } });

export const LOOKS: LookEntry[] = [
  e('classic', 'DRAIS Classic', 'The look schools know today, tidied up. The safe default.', {}),
  e('lakeside', 'Lakeside', 'Calm teal with a coloured sidebar, good for long days of data entry.', {
    primary: '#0f766e', secondary: '#1d4ed8', accent: '#0e7490', bg: '#f4f8f8', text: '#10302e', darkPrimary: '#2dd4bf', darkBg: '#07191a', darkSurface: '#0e2426',
    sidebar: 'colour', active: 'filled', card: 'border', density: 'compact', radius: 10 }),
  e('savanna', 'Savanna', 'Warm green and ochre on a paper background.', {
    primary: '#3f6212', secondary: '#b45309', accent: '#a16207', bg: '#faf8f1', text: '#28301a', darkPrimary: '#a3e635', darkBg: '#12150c', darkSurface: '#1c2114',
    header: 'static', width: 'boxed', card: 'flat', table: 'striped', radius: 14, font: 'nunito' }),
  e('midnight', 'Midnight', 'A small dark sidebar that opens when you point at it.', {
    primary: '#4338ca', secondary: '#0369a1', accent: '#0e7490', bg: '#f6f7fb', text: '#1b1d3a', darkPrimary: '#a5b4fc', darkBg: '#0a0b16', darkSurface: '#14162a',
    layout: 'mini', sidebar: 'dark', active: 'filled', card: 'border', density: 'compact', radius: 6 }),
  e('crescent', 'Crescent', 'Deep green and gold, made with Islamic schools in mind.', {
    primary: '#14532d', secondary: '#8a6508', accent: '#0f766e', bg: '#f7f9f5', text: '#16291c', darkPrimary: '#4ade80', darkBg: '#08140c', darkSurface: '#102117',
    sidebar: 'gradient', active: 'pill', radius: 12, font: 'poppins' }),
  e('chapel', 'Chapel', 'Maroon and stone with a book-style font and a menu across the top.', {
    primary: '#7f1d1d', secondary: '#57534e', accent: '#92650a', bg: '#faf9f7', text: '#2b1a17', darkPrimary: '#fca5a5', darkBg: '#171110', darkSurface: '#221918',
    layout: 'horizontal', width: 'boxed', active: 'bar', card: 'border', radius: 4, font: 'source-serif' }),
  e('glasshouse', 'Glasshouse', 'Frosted panels over a soft wash of colour.', {
    primary: '#6d28d9', secondary: '#be185d', accent: '#0369a1', bg: '#f3f1fb', text: '#241a3d', darkPrimary: '#c4b5fd', darkBg: '#0f0b1d', darkSurface: '#1b1530',
    sidebar: 'glass', frame: 'floating', active: 'filled', bar: 'glass', card: 'glass', button: 'gradient', radius: 18, font: 'poppins' }),
  e('ledger', 'Ledger', 'Dense and quiet, for bursars and registrars who live in tables.', {
    primary: '#334155', secondary: '#0f766e', accent: '#0369a1', bg: '#f3f4f6', text: '#111827', darkPrimary: '#94a3b8', darkBg: '#0c0f14', darkSurface: '#161b22',
    layout: 'mini', card: 'flat', table: 'striped', density: 'compact', radius: 3, font: 'roboto' }),
  e('sunrise', 'Sunrise', 'Bright and friendly with big rounded shapes. For nursery and primary.', {
    primary: '#c2410c', secondary: '#0369a1', accent: '#be185d', bg: '#fff8f3', text: '#3a1d0e', darkPrimary: '#fdba74', darkBg: '#1a100a', darkSurface: '#281a11',
    header: 'static', active: 'pill', bar: 'clear', button: 'soft', radius: 20, font: 'nunito' }),
  e('contrast', 'High Contrast', 'Black on white with strong outlines and larger text, for tired eyes and bright rooms.', {
    primary: '#1d4ed8', secondary: '#111827', accent: '#b91c1c', bg: '#ffffff', text: '#000000', darkPrimary: '#93c5fd', darkBg: '#000000', darkSurface: '#0a0a0a',
    layout: 'horizontal', active: 'filled', card: 'border', table: 'lined', radius: 4, font: 'system', scale: 1.1 }),
];

const LISTS = { layout: LAYOUTS, width: WIDTHS, header: HEADERS, sidebar: SIDEBARS, frame: FRAMES, active: ACTIVES, bar: BARS, card: CARDS, button: BUTTONS, table: TABLES, density: DENSITIES, mode: MODES, scale: SCALES } as const;

/** Keep only known fields with valid values. Anything else is dropped, never trusted. */
export function cleanLook(raw: unknown, keys?: LookKey[]): Partial<Look> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of keys ?? (Object.keys(base) as LookKey[])) {
    const v = src[k];
    if (v === undefined || v === null || v === '') continue;
    if ((COLOUR_KEYS as readonly string[]).includes(k)) { const c = normalizeHex(v); if (c) out[k] = c; }
    else if (k === 'radius') { const n = Math.round(Number(v)); if (Number.isFinite(n)) out[k] = Math.max(0, Math.min(20, n)); }
    else if (k === 'font') { if (FONT_CHOICES.some((f) => f.id === v)) out[k] = v; }
    else { const list = LISTS[k as keyof typeof LISTS] as readonly unknown[]; const x = k === 'scale' ? Number(v) : v; if (list.includes(x)) out[k] = x; }
  }
  return out as Partial<Look>;
}

/** A full look from whatever was stored, filled up from DRAIS Classic. */
export const completeLook = (raw: unknown): Look => ({ ...base, ...cleanLook(raw) });

const luminance = (hex: string) => {
  const n = normalizeHex(hex) ?? '#ffffff';
  const f = (i: number) => { const v = parseInt(n.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5);
};
/** WCAG contrast between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** What would be hard to read. Empty = the look meets WCAG AA. */
export function lookProblems(l: Look): string[] {
  const out: string[] = [];
  const need = (label: string, a: string, b: string, min: number) => { const c = contrast(a, b); if (c < min) out.push(`${label} is hard to read (${c.toFixed(1)}, needs ${min})`); };
  need('White text on the primary colour', '#ffffff', l.primary, 4.5);
  need('White text on the secondary colour', '#ffffff', l.secondary, 4.5);
  need('The accent colour on a card', l.accent, l.surface, 3);
  need('Text on the page', l.text, l.bg, 7);
  need('Text on a card', l.text, l.surface, 7);
  need('The dark mode highlight on a card', l.darkPrimary, l.darkSurface, 4.5);
  need('Light text on the dark page', '#e5e7eb', l.darkBg, 7);
  need('Light text on a dark card', '#e5e7eb', l.darkSurface, 7);
  for (const k of ['success', 'warning', 'danger'] as const) need(`White text on the ${k} colour`, '#ffffff', l[k], 4.5);
  return out;
}

const TW_GREY: Record<number, [number, number]> = { 50: [0.985, 0.003], 100: [0.966, 0.006], 200: [0.928, 0.01], 300: [0.871, 0.014], 400: [0.707, 0.025], 500: [0.551, 0.03], 600: [0.446, 0.033], 700: [0.372, 0.036], 800: [0.278, 0.036], 900: [0.21, 0.036], 950: [0.13, 0.03] };
const lch = (l: number, c: number, h: number) => `oklch(${(l * 100).toFixed(1)}% ${c.toFixed(3)} ${h.toFixed(1)})`;

/** The grey family, tinted like the look. Same lightness steps as Tailwind, so readability does not change. */
function greys(l: Look, dark: boolean): Record<number, string> {
  const tone = hexToOklch(dark ? l.darkSurface : l.text);
  const strong = !dark && tone.l < 0.05; // black text: High Contrast, so quiet text gets darker too
  const tint = Math.min(1, tone.c / 0.036);
  const out: Record<number, string> = {};
  for (const [k, [L, C]] of Object.entries(TW_GREY)) {
    const s = Number(k);
    const lower = strong && s >= 200 && s <= 600 ? (s <= 300 ? 0.18 : 0.14) : 0;
    out[s] = lch(L - lower, C * tint, tone.h);
  }
  if (dark) {
    const p = hexToOklch(l.darkSurface);
    out[950] = normalizeHex(l.darkBg)!; out[900] = normalizeHex(l.darkBg)!; out[800] = normalizeHex(l.darkSurface)!;
    out[700] = lch(Math.min(0.42, p.l + 0.1), p.c, p.h); out[600] = lch(Math.min(0.52, p.l + 0.2), p.c, p.h);
  } else {
    out[50] = normalizeHex(l.bg)!; out[900] = normalizeHex(l.text)!;
  }
  return out;
}

/** In dark mode a very deep colour would vanish into the card, so buttons use a lifted version. White text still reads on it. */
export function liftForDark(hex: string): string {
  let c = normalizeHex(hex) ?? '#2563eb';
  for (let i = 0; i < 12 && hexToOklch(c).l < 0.45; i++) {
    const next = '#' + [1, 3, 5].map((k) => Math.min(255, Math.round(parseInt(c.slice(k, k + 2), 16) * 1.1 + 8)).toString(16).padStart(2, '0')).join('');
    if (contrast('#ffffff', next) < 4.8) break;
    c = next;
  }
  return c;
}

/** A highlight for dark mode made from a brand colour: mixed with white until it reads on a dark card. */
export function brighter(hex: string): string {
  let c = normalizeHex(hex) ?? '#2563eb';
  for (let i = 0; i < 20 && contrast(c, '#1b2030') < 7; i++) c = '#' + [1, 3, 5].map((k) => { const n = parseInt(c.slice(k, k + 2), 16); return Math.round(n + (255 - n) * 0.12).toString(16).padStart(2, '0'); }).join('');
  return c;
}

const RADIUS_STEPS: Record<string, number> = { xs: 2, sm: 4, md: 6, lg: 8, xl: 12, '2xl': 16, '3xl': 24, '4xl': 32 };
export function radiusVars(px: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(RADIUS_STEPS)) out[`--radius-${k}`] = `${Math.min(28, Math.round((v * px) / 8))}px`;
  out['--radius'] = out['--radius-lg'];
  return out;
}

/** Every CSS variable of a look, for light or dark mode. */
export function lookVars(l: Look, dark: boolean): Record<string, string> {
  const v: Record<string, string> = {};
  const primary = dark ? liftForDark(l.primary) : l.primary;
  const secondary = dark ? liftForDark(l.secondary) : l.secondary;
  const p = colorScale(primary); const s = colorScale(secondary);
  if (dark) { p[400] = l.darkPrimary; }
  for (const fam of ['blue', 'indigo']) for (const k in p) v[`--color-${fam}-${k}`] = p[k];
  for (const fam of ['violet', 'purple']) for (const k in s) v[`--color-${fam}-${k}`] = s[k];
  const g = greys(l, dark);
  for (const fam of ['gray', 'slate']) for (const k in g) v[`--color-${fam}-${k}`] = g[k];
  // Many panels and the sidebar are slate-900 in dark mode: they are cards there, not the page.
  if (dark) v['--color-slate-900'] = l.darkSurface;

  Object.assign(v, {
    '--primary': primary, '--color-primary': primary, '--primary-foreground': '#ffffff', '--ring': dark ? l.darkPrimary : primary,
    '--secondary': secondary, '--color-secondary': secondary, '--secondary-foreground': '#ffffff',
    '--accent': l.accent, '--color-accent': l.accent,
    '--background': dark ? l.darkBg : l.bg, '--foreground': dark ? '#e8eaed' : l.text,
    '--card': dark ? l.darkSurface : l.surface, '--card-foreground': dark ? '#e8eaed' : l.text,
    '--popover': dark ? l.darkSurface : l.surface, '--popover-foreground': dark ? '#e8eaed' : l.text,
    '--muted': g[dark ? 700 : 100], '--muted-foreground': g[dark ? 400 : 500], '--border': g[dark ? 700 : 200], '--input': g[dark ? 700 : 200],
    '--success': l.success, '--warning': l.warning, '--danger': l.danger,
    '--link': dark ? l.darkPrimary : primary,
    '--side-from': dark ? `color-mix(in oklch, ${l.primary} 55%, #000)` : `color-mix(in oklch, ${l.primary} 82%, #000)`,
    '--side-to': `color-mix(in oklch, ${l.secondary} 48%, #000)`,
    '--side-dark': l.darkSurface,
  }, radiusVars(l.radius));
  // Charts: the look's own colours first, then fixed ones that stay apart from each other.
  [dark ? l.darkPrimary : primary, dark ? s[400] : secondary, dark ? '#38bdf8' : l.accent, l.success, l.warning, l.danger].forEach((c, i) => { v[`--chart-${i + 1}`] = c; });
  const f = fontChoice(l.font);
  if (f) { v['--font-sans'] = `'Amiri', ${f.stack}`; v['--app-font'] = v['--font-sans']; v['--app-font-family'] = f.stack; }
  return v;
}

/** data-* attributes for <html>. The rules are in globals.css under "Looks". */
export function lookAttrs(l: Look): Record<string, string> {
  return {
    look: 'on', layout: l.layout, width: l.width, header: l.header, side: l.sidebar, frame: l.frame, active: l.active, bar: l.bar, card: l.card, btn: l.button, table: l.table,
    density: l.density, tint: l.surface.toLowerCase() === '#ffffff' ? 'off' : 'on',
  };
}
export const LOOK_ATTRS = ['look', 'layout', 'width', 'header', 'side', 'frame', 'active', 'bar', 'card', 'btn', 'table', 'density', 'tint'];

/** A look with a school's changes on top. A new main colour brings its own dark-mode highlight. */
export function mergeLook(from: Look, changes: unknown): Look {
  const c = cleanLook(changes, SCHOOL_KEYS);
  return { ...from, ...c, ...(c.primary && c.primary !== from.primary ? { darkPrimary: brighter(c.primary) } : {}) };
}

/** What differs from the look that was picked. */
export function lookChanges(from: Look, wanted: unknown): Partial<Look> {
  const c = cleanLook(wanted, SCHOOL_KEYS) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(c).filter(([k, v]) => from[k as LookKey] !== v)) as Partial<Look>;
}

/** The same colour made dark enough for white text on it. */
export function readableWithWhite(hex: string, min = 4.5): string {
  let c = normalizeHex(hex) ?? '#2563eb';
  for (let i = 0; i < 60 && contrast('#ffffff', c) < min; i++) c = '#' + [1, 3, 5].map((k) => Math.round(parseInt(c.slice(k, k + 2), 16) * 0.96).toString(16).padStart(2, '0')).join('');
  return c;
}

export const lookEntry = (code: unknown): LookEntry | null => LOOKS.find((l) => l.code === code) ?? null;

/**
 * The Control Center's pages are written for a dark screen: slate 950 is the page, 900 a card, 800 a
 * line and 100 the main text, and light mode turns that scale around. These are a look's variables
 * for that scale, set on the console only (`.ctl`).
 */
export function consoleVars(l: Look, dark: boolean): Record<string, string> {
  const v = lookVars(l, dark);
  const g = (n: number) => v[`--color-gray-${n}`]; const p = (n: number) => v[`--color-blue-${n}`];
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v)) if (/^--(radius|font|app-font|side-|link|chart|color-(violet|purple)|primary|secondary|accent)/.test(k)) out[k] = x;
  const slate = dark
    ? { 50: g(50), 100: g(100), 200: g(200), 300: g(300), 400: g(400), 500: g(400), 600: g(400), 700: g(600), 800: g(700), 900: l.darkSurface, 950: l.darkBg }
    : { 50: g(950), 100: l.text, 200: g(800), 300: g(700), 400: g(600), 500: g(500), 600: g(500), 700: g(300), 800: g(200), 900: l.surface, 950: l.bg };
  for (const [k, x] of Object.entries(slate)) out[`--color-slate-${k}`] = x;
  const brand = dark
    ? { 50: p(50), 100: p(100), 200: p(200), 300: l.darkPrimary, 400: l.darkPrimary, 500: p(600), 600: p(600), 700: p(700), 800: p(800), 900: p(900), 950: p(950) }
    : { 50: p(50), 100: p(800), 200: p(800), 300: p(700), 400: p(600), 500: p(600), 600: p(600), 700: p(700), 800: p(200), 900: p(100), 950: p(50) };
  for (const [k, x] of Object.entries(brand)) out[`--color-indigo-${k}`] = x;
  Object.assign(out, {
    '--color-background': v['--background'], '--color-foreground': v['--foreground'], '--color-card': v['--card'], '--color-card-foreground': v['--card-foreground'],
    '--color-muted': v['--muted'], '--color-muted-foreground': v['--muted-foreground'], '--color-border': v['--border'], '--color-primary': v['--link'],
  });
  return out;
}

/**
 * The ready-made themes a school can choose in Settings → Branding. PURE, no server imports.
 *
 * A theme is three colours. Nothing extra is stored for a school: the three colours it saved say
 * which theme it is on, and any other mix is CUSTOM. A plan can allow all themes or only some
 * (Control Center → Plans → Themes).
 *
 * Buttons put white text on the primary and secondary colours, so both must reach 4.5:1
 * against white, and the accent 3:1. The tests check every theme.
 */
import { normalizeHex, hexToOklch } from '@/lib/theme/palette';

export interface SchoolThemeChoice { id: string; name: string; group: string; primary: string; secondary: string; accent: string }

const t = (group: string, id: string, name: string, primary: string, secondary: string, accent: string): SchoolThemeChoice =>
  ({ id, name, group, primary, secondary, accent });

/** The plan code for "the school picks its own colours". */
export const CUSTOM = 'custom';
/** Always allowed: every school can go back to it. */
export const DEFAULT_THEME = 'drais';

export const SCHOOL_THEMES: SchoolThemeChoice[] = [
  t('Blue', 'drais', 'DRAIS Blue', '#2563eb', '#7c3aed', '#0ea5e9'),
  t('Blue', 'royal', 'Royal', '#1e40af', '#b45309', '#d97706'),
  t('Blue', 'navy_gold', 'Navy and Gold', '#1e3a5f', '#92650a', '#b8860b'),
  t('Blue', 'ocean', 'Ocean', '#0369a1', '#0f766e', '#0891b2'),
  t('Blue', 'lake', 'Lake', '#0e7490', '#1d4ed8', '#0d9488'),
  t('Blue', 'steel', 'Steel', '#3b5b7a', '#5b6472', '#4d8ab5'),
  t('Green', 'forest', 'Forest', '#166534', '#854d0e', '#65a30d'),
  t('Green', 'emerald', 'Emerald', '#047857', '#0e7490', '#059669'),
  t('Green', 'mint', 'Mint', '#0f766e', '#4338ca', '#0d9488'),
  t('Green', 'olive', 'Olive', '#6b5d0f', '#4d5b3a', '#8f8020'),
  t('Green', 'madrasa', 'Green and Gold', '#14532d', '#8a6508', '#a67c00'),
  t('Green', 'savanna', 'Savanna', '#4d7c0f', '#b45309', '#ca8a04'),
  t('Red', 'maroon', 'Maroon', '#7f1d1d', '#92650a', '#b91c1c'),
  t('Red', 'crimson', 'Crimson', '#be123c', '#334155', '#e11d48'),
  t('Red', 'brick', 'Brick', '#9a3412', '#3f6212', '#c2410c'),
  t('Red', 'wine', 'Wine', '#831843', '#6b4f1d', '#a21caf'),
  t('Red', 'rose', 'Rose', '#c01c60', '#7e22ce', '#db2777'),
  t('Warm', 'sunset', 'Sunset', '#c2410c', '#a21caf', '#d97706'),
  t('Warm', 'amber', 'Amber', '#a34d06', '#1e40af', '#d97706'),
  t('Warm', 'cocoa', 'Cocoa', '#6f4528', '#3d6b57', '#a16207'),
  t('Warm', 'clay', 'Clay', '#a1452b', '#285e61', '#c0663f'),
  t('Purple', 'violet', 'Violet', '#6d28d9', '#be185d', '#8b5cf6'),
  t('Purple', 'plum', 'Plum', '#701a75', '#0f766e', '#a21caf'),
  t('Purple', 'indigo', 'Indigo', '#4338ca', '#0369a1', '#6366f1'),
  t('Purple', 'grape', 'Grape and Green', '#581c87', '#166534', '#9333ea'),
  t('Neutral', 'slate', 'Slate', '#334155', '#0369a1', '#64748b'),
  t('Neutral', 'charcoal', 'Charcoal', '#1f2937', '#b91c1c', '#6b7280'),
  t('Neutral', 'graphite', 'Graphite and Teal', '#374151', '#0f766e', '#0d9488'),
];

type Colours = { primary?: unknown; secondary?: unknown; accent?: unknown };

/** Which theme these colours are. An empty colour means the DRAIS one; anything unknown is CUSTOM. */
export function themeOf(c: Colours): string {
  const d = SCHOOL_THEMES[0];
  const p = c.primary ? normalizeHex(c.primary) : d.primary;
  const s = c.secondary ? normalizeHex(c.secondary) : d.secondary;
  const a = c.accent ? normalizeHex(c.accent) : d.accent;
  return SCHOOL_THEMES.find((x) => x.primary === p && x.secondary === s && x.accent === a)?.id ?? CUSTOM;
}

/** A plan's stored list → usable codes. null = every theme and own colours (the default). */
export function allowedThemes(stored: unknown): string[] | null {
  let v = stored;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return null; } }
  if (!Array.isArray(v)) return null;
  const known = new Set([CUSTOM, ...SCHOOL_THEMES.map((x) => x.id)]);
  return [...new Set([DEFAULT_THEME, ...v.map(String).filter((x) => known.has(x))])];
}

/** May a school save this theme? What it already uses always stays allowed. */
export function mayUseTheme(allowed: string[] | null, wanted: Colours, current: Colours): boolean {
  if (!allowed) return true;
  const same = (['primary', 'secondary', 'accent'] as const).every((k) => normalizeHex(wanted[k]) === normalizeHex(current[k]));
  return same || allowed.includes(themeOf(wanted));
}

/** WCAG contrast of a colour against white. */
export function contrastWithWhite(hex: string): number {
  const n = normalizeHex(hex) ?? '#ffffff';
  const lin = (i: number) => { const v = parseInt(n.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 1.05 / (0.2126 * lin(1) + 0.7152 * lin(3) + 0.0722 * lin(5) + 0.05);
}

/** How far apart two colours look (OKLab distance x 100). */
export function colourDistance(a: string, b: string): number {
  const p = [a, b].map((x) => { const { l, c, h } = hexToOklch(x); const r = (h * Math.PI) / 180; return [l, c * Math.cos(r), c * Math.sin(r)]; });
  return 100 * Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1], p[0][2] - p[1][2]);
}

/**
 * Applying a theme to the page (client only).
 *
 * One place decides the EFFECTIVE theme — personal choice where the user made
 * one, otherwise the school's branding (Settings → Branding), otherwise the
 * DRAIS default — and writes it as CSS variables on an element: <html> for the
 * app, or a preview box on the settings pages (so previews show exactly what
 * Save will do, through the very same code).
 *
 * It also stores the variables for the pre-paint script in the root layout,
 * so a saved theme is in place on the first frame instead of flashing blue.
 */
import { themeVars, fontChoice, normalizeHex, normalizeRadius,  type RadiusSetting, type ThemeInput } from '@/lib/theme/palette';
import { LOOK_ATTRS, brighter, lookAttrs, lookVars, type Look } from '@/lib/theme/look';
import type { DisplaySettings, SchoolTheme } from '@/hooks/useThemeStore';

export const PAINT_KEY = 'drais-theme-paint';

/**
 * Whose look a page wears. Each part of DRAIS has its own, and none of them reaches another:
 * the school app wears the school's, the console its own, and the login pages the login design.
 */
export function themeZone(pathname: string): 'school' | 'console' | 'login' | 'preview' {
  const at = (p: string) => pathname === p || pathname.startsWith(`${p}/`);
  if (at('/control')) return 'console';
  if (at('/theme-preview')) return 'preview';
  return ['/login', '/auth', '/signup', '/forgot-password', '/reset-password'].some(at) ? 'login' : 'school';
}

export interface EffectiveTheme {
  input: ThemeInput;
  glass: boolean;
  fontScale: number;
  dark: boolean;
  /** The school's whole look with the person's own choices already merged in. Absent = colours-only branding. */
  look?: Look | null;
}

/** Tailwind-like corner size of each named setting, in px. */
const RADIUS_PX: Record<RadiusSetting, number> = { none: 0, sm: 4, md: 6, lg: 8, xl: 12 };

export function effectiveTheme(d: Pick<DisplaySettings, 'primary' | 'primaryExplicit' | 'glassMode' | 'radius' | 'font' | 'fontScale'>, school: SchoolTheme | null, dark: boolean): EffectiveTheme {
  if (school?.look) {
    const own = d.primaryExplicit ? normalizeHex(d.primary) : null;
    const r = d.radius === 'school' ? null : normalizeRadius(d.radius);
    const look: Look = {
      ...school.look,
      ...(own ? { primary: own, darkPrimary: brighter(own) } : {}),
      ...(r ? { radius: RADIUS_PX[r] } : {}),
      ...(d.font ? { font: d.font } : {}),
    };
    const scale = Number.isFinite(d.fontScale) && d.fontScale > 0 && d.fontScale !== 1 ? d.fontScale : look.scale;
    return { input: { font: look.font }, glass: d.glassMode === 'school' ? look.card === 'glass' : d.glassMode === 'on', fontScale: scale, dark, look };
  }
  const radius: RadiusSetting | null = d.radius === 'school' ? (school?.radius ?? null) : normalizeRadius(d.radius);
  return {
    input: {
      brand: d.primaryExplicit ? d.primary : school?.primary ?? null,
      secondary: school?.secondary ?? null,
      accent: school?.accent ?? null,
      radius,
      font: d.font,
    },
    glass: d.glassMode === 'school' ? !!school?.glass : d.glassMode === 'on',
    fontScale: Number.isFinite(d.fontScale) && d.fontScale > 0 ? d.fontScale : 1,
    dark,
  };
}

/** What an effective theme puts on the page: CSS variables and data-* attributes. PURE. */
export function themeOutput(t: EffectiveTheme, dark = t.dark): { vars: Record<string, string>; attrs: Record<string, string> } {
  return t.look ? { vars: lookVars(t.look, dark), attrs: lookAttrs(t.look) } : { vars: themeVars(t.input), attrs: {} };
}

function applyAttrs(el: HTMLElement, attrs: Record<string, string>): void {
  for (const k of LOOK_ATTRS) { if (attrs[k]) el.dataset[k] = attrs[k]; else delete el.dataset[k]; }
}

/** Put a theme on a document without remembering it. Used by the preview frame. */
export function paintTheme(root: HTMLElement, t: EffectiveTheme): void {
  const o = themeOutput(t);
  applyVars(root, o.vars);
  applyAttrs(root, o.attrs);
  root.dataset.glass = t.glass ? 'on' : 'off';
  // Tailwind text sizes are rem, i.e. relative to <html>: scaling it scales every text size.
  root.style.fontSize = t.fontScale === 1 ? '' : `${t.fontScale * 100}%`;
  ensureFontLoaded(t.look?.font ?? t.input.font);
}

/** Take a school's look off the page, for the parts of DRAIS that have their own. */
export function clearTheme(root: HTMLElement): void {
  applyVars(root, {});
  applyAttrs(root, {});
  root.dataset.glass = 'off';
  root.style.fontSize = '';
}

/** Set exactly these variables on the element, removing ones a previous theme set. */
export function applyVars(el: HTMLElement, vars: Record<string, string>): void {
  const prev = (el.dataset.themeVars || '').split(',').filter(Boolean);
  for (const k of prev) if (!(k in vars)) el.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.dataset.themeVars = Object.keys(vars).join(',');
}

const loadedFonts = new Set<string>();
/** Load a Google font the first time it is chosen (or previewed). Offline: the stack's fallbacks apply. */
export function ensureFontLoaded(font: string | null | undefined): void {
  const f = font ? fontChoice(font) : null;
  if (!f?.google || typeof document === 'undefined' || loadedFonts.has(f.id)) return;
  loadedFonts.add(f.id);
  const id = `drais-font-${f.id}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id; link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${f.google}&display=swap`;
  document.head.appendChild(link);
}

/**
 * Apply to <html> and remember it for the next first paint. A look has different variables in light
 * and dark mode, so both are kept: the pre-paint script picks one before anything is drawn.
 * `pref` is the light/dark/system choice that counts (the person's, or else the school's).
 */
export function applyThemeToDocument(t: EffectiveTheme, pref?: string): void {
  const root = document.documentElement;
  paintTheme(root, t);
  root.style.setProperty('--font-scale', String(t.fontScale));
  try {
    const light = themeOutput(t, false);
    localStorage.setItem(PAINT_KEY, JSON.stringify({
      vars: light.vars, dark: t.look ? themeOutput(t, true).vars : null, attrs: light.attrs,
      glass: t.glass, fontScale: t.fontScale, font: t.look?.font ?? t.input.font ?? null, pref: pref ?? null,
    }));
  } catch { /* storage blocked — the provider still applies on load */ }
}

/** light | dark | system → is it dark right now. */
export function resolveDark(pref: string | null | undefined): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

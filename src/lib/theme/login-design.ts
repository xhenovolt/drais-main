/**
 * How the DRAIS login and sign-up pages look. Pure: no React, no database.
 * One design for everyone who opens those pages, made in Control Center → Login Pages. It only
 * dresses the pages: the forms, their checks and the sign-in itself are the same with or without it.
 * No published design = the pages exactly as they always were.
 */
import { contrast, lookEntry, lookVars, mergeLook, readableWithWhite } from '@/lib/theme/look';
import { normalizeHex } from '@/lib/theme/palette';

export interface LoginLink { label: string; url: string }
export interface LoginDesign {
  layout: 'card' | 'split' | 'full' | 'minimal';
  /** Which side the picture is on in the split layout. */
  side: 'start' | 'end';
  background: 'plain' | 'gradient' | 'image';
  from: string; to: string;
  /** An uploaded picture (login_images id), and how much it is darkened, in percent. */
  image: string | null; dim: number;
  logo: 'drais' | 'own' | 'none'; logoImage: string | null;
  primary: string; secondary: string; button: 'solid' | 'gradient' | 'outline'; radius: number;
  headline: string; subtext: string; signupHeadline: string; signupSubtext: string;
  footer: string; links: LoginLink[];
  /** The small "Demo" note under the login form. */
  note: boolean;
}

export const DEFAULT_DESIGN: LoginDesign = {
  layout: 'split', side: 'start', background: 'gradient', from: '#1d4ed8', to: '#0f172a', image: null, dim: 50,
  logo: 'drais', logoImage: null, primary: '#2563eb', secondary: '#7c3aed', button: 'solid', radius: 8,
  headline: 'Welcome to DRAIS', subtext: 'Sign in to run your school.', signupHeadline: 'Bring your school to DRAIS', signupSubtext: 'Create your account and your school in one step.',
  footer: '', links: [], note: false,
};

export const DESIGN_CHOICES = {
  layout: { card: 'Centred card', split: 'Split screen', full: 'Full-screen background', minimal: 'Minimal' },
  side: { start: 'Left', end: 'Right' },
  background: { plain: 'Plain', gradient: 'Colours', image: 'Picture' },
  logo: { drais: 'DRAIS logo', own: 'Own logo', none: 'No logo' },
  button: { solid: 'Solid', gradient: 'Gradient', outline: 'Outline' },
} as const;

const IMAGE_ID = /^[0-9a-f]{40}$/;
export const isImageId = (v: unknown): v is string => typeof v === 'string' && IMAGE_ID.test(v);
export const imageUrl = (id: string) => `/api/login-design/image/${id}`;

/** Web, mail and phone addresses, or a page of DRAIS. Nothing that could run code. */
export function safeLink(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > 300 || /[\s\\<>"'\u0000-\u001f]/.test(s)) return null;
  if (/^\/(?!\/)/.test(s) || /^mailto:[^:/]+@[^:/]+$/i.test(s) || /^tel:\+?[\d-]+$/i.test(s)) return s;
  try { return new URL(s).protocol === 'https:' ? s : null; } catch { return null; }
}

/** Only known values, whatever was sent. Everything missing or wrong takes the default. */
export function cleanDesign(raw: unknown): LoginDesign {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_DESIGN;
  const one = <K extends keyof typeof DESIGN_CHOICES>(k: K) => (typeof r[k] === 'string' && Object.hasOwn(DESIGN_CHOICES[k], r[k] as string) ? r[k] : d[k]) as never;
  const num = (v: unknown, min: number, max: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : or);
  const text = (v: unknown, max: number, or: string) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : or);
  return {
    layout: one('layout'), side: one('side'), background: one('background'), logo: one('logo'), button: one('button'),
    from: normalizeHex(r.from) ?? d.from, to: normalizeHex(r.to) ?? d.to, primary: normalizeHex(r.primary) ?? d.primary, secondary: normalizeHex(r.secondary) ?? d.secondary,
    image: isImageId(r.image) ? r.image : null, logoImage: isImageId(r.logoImage) ? r.logoImage : null,
    // White text sits on the picture, so it is always darkened at least a little.
    dim: num(r.dim, 40, 85, d.dim), radius: num(r.radius, 0, 20, d.radius),
    headline: text(r.headline, 80, d.headline), subtext: text(r.subtext, 200, d.subtext), signupHeadline: text(r.signupHeadline, 80, d.signupHeadline), signupSubtext: text(r.signupSubtext, 200, d.signupSubtext),
    footer: text(r.footer, 200, d.footer), note: r.note === true,
    links: (Array.isArray(r.links) ? r.links : []).slice(0, 4).map((l: any) => ({ label: text(l?.label, 30, ''), url: safeLink(l?.url) ?? '' })).filter((l) => l.label && l.url),
  };
}

/** What the background paints and which text colour reads on it. null = the plain page. */
export function designBackdrop(d: LoginDesign): { background: string; text: '#ffffff' | '#0f172a' } | null {
  if (d.background === 'image' && d.image) {
    const veil = `rgb(2 6 23 / ${d.dim / 100})`;
    return { background: `linear-gradient(${veil}, ${veil}), url("${imageUrl(d.image)}") center / cover no-repeat, #0f172a`, text: '#ffffff' };
  }
  if (d.background === 'plain') return null;
  const worst = (t: string) => Math.min(contrast(t, d.from), contrast(t, d.to));
  // One light and one dark colour leave no text colour that reads on both: darken the light one.
  const [from, to, text] = worst('#ffffff') >= 4.5 ? [d.from, d.to, '#ffffff' as const] : worst('#0f172a') >= 4.5 ? [d.from, d.to, '#0f172a' as const] : [readableWithWhite(d.from), readableWithWhite(d.to), '#ffffff' as const];
  return { background: `linear-gradient(150deg, ${from}, ${to})`, text };
}

/** The design's colours and corners as CSS, for light and dark, limited to the login pages. */
export function designCss(d: LoginDesign): string {
  const look = mergeLook(lookEntry('classic')!.look, { primary: readableWithWhite(d.primary), secondary: readableWithWhite(d.secondary), radius: d.radius });
  const block = (dark: boolean) => Object.entries(lookVars(look, dark)).filter(([k]) => /^--(color-(blue|indigo|violet|purple|gray)|radius|link)/.test(k)).map(([k, v]) => `${k}:${v}`).join(';');
  return `[data-login]{${block(false)}}.dark [data-login]{${block(true)}}`;
}

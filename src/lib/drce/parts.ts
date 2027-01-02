/**
 * One small part of a section — a single heading, the word TOTAL, one field's
 * label — with its own words and look. Kept in `section.frame.parts` by key, so
 * a design that changes none of them renders exactly as it did before.
 * Pure: no React, no DOM.
 */
import type React from 'react';
import type { DRCEPart, DRCESection } from './schema';

export interface PartView { text: string; css: React.CSSProperties; attrs: Record<string, string>; hidden: boolean }

export function partCss(p: DRCEPart | undefined): React.CSSProperties {
  const css: React.CSSProperties = {};
  if (!p) return css;
  if (p.size) css.fontSize = p.size;
  if (p.bold !== undefined) css.fontWeight = p.bold ? 700 : 400;
  if (p.italic !== undefined) css.fontStyle = p.italic ? 'italic' : 'normal';
  if (p.underline) css.textDecoration = 'underline';
  if (p.upper !== undefined) css.textTransform = p.upper ? 'uppercase' : 'none';
  if (p.color) css.color = p.color;
  if (p.bg) { css.background = p.bg; css.backgroundColor = undefined; }
  if (p.align) css.textAlign = p.align;
  if (p.padX !== undefined || p.padY !== undefined) css.padding = `${p.padY ?? 2}px ${p.padX ?? 4}px`;
  if (p.h) css.height = p.h;
  if (p.w) css.width = p.w;
  if (p.line) css.border = p.line === 'none' ? 'none' : `${p.lineWidth ?? 1}px ${p.line} ${p.lineColor ?? '#111827'}`;
  return css;
}

/** `cell` — the part is a table cell: hiding it empties the cell, so the table keeps its shape. */
export function partOf(section: Pick<DRCESection, 'frame'>, key: string, text: string, editor?: boolean, cell = false): PartView {
  const p = section.frame?.parts?.[key];
  const css = partCss(p);
  if (p?.hide && !cell) css.display = 'none';
  return { text: p?.hide ? '' : p?.text ?? text, css, hidden: !!p?.hide, attrs: editor ? { 'data-drce-part': key, 'data-drce-part-text': text } : {} };
}

/** What a part is called on the settings panel. */
export function partName(key: string): string {
  const [kind, what] = key.split(':');
  if (kind === 'school') return ({ logo: 'Logo', name: 'School name', arabic: 'Arabic name', address: 'Address', contact: 'Contacts', centre: 'Centre number', reg: 'Registration number' } as Record<string, string>)[what] ?? 'Part';
  return ({ head: 'Column heading', cell: 'Column of values', total: 'Total row', sum: 'Summary line', label: 'Label', value: 'Value', group: 'Group heading', name: 'Name', grade: 'Grade table', photo: 'Photo', code: 'Barcode or QR' } as Record<string, string>)[kind] ?? 'Part';
}

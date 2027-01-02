/**
 * Paper rules for a report design. The page on screen, the browser's print and
 * the PDF all use the rules made here, so there is one source for paper size,
 * direction, edges, running header and footer. Pure: no React, no DOM.
 */
import type { DRCEDocument, DRCERunningHeaderFooter, DRCETheme } from '@/lib/drce/schema';
import { resolvePageDimensions } from '@/lib/drce/styleResolver';
import type { ReportSnapshot } from './types';
import { reserveMmFor, runningText } from './running-header';

const MM = 96 / 25.4;
const PAPER: Record<string, string> = { a3: 'A3', a4: 'A4', a5: 'A5', letter: 'letter', legal: 'legal' };

interface Sheet { theme: DRCETheme; selector: string }

function sheetsOf(doc: DRCEDocument, block = '.student-block'): Sheet[] {
  return doc.pages?.length
    ? doc.pages.map((p, i) => ({ theme: { ...doc.theme, ...(p.themeOverride ?? {}) }, selector: `${block} [data-drce-page-id="${String(p.id).replace(/["\\]/g, '')}"]` }))
    : [{ theme: doc.theme, selector: `${block} > div` }];
}

const cssText = (s: string) => `"${s.replace(/[\\"]/g, c => `\\${c}`).replace(/\n/g, ' ')}"`;

/** CSS `content` for a running line; page numbers become counters unless they are known. */
function contentOf(text: string, known: { n: number; of: number } | null): string {
  return text.split(/(\{pageNumber\}|\{totalPages\})/).filter(Boolean).map(part =>
    part === '{pageNumber}' ? (known ? cssText(String(known.n)) : 'counter(page)')
      : part === '{totalPages}' ? (known ? cssText(String(known.of)) : 'counter(pages)')
        : cssText(part)).join(' ') || '""';
}

function marginBox(edge: 'top' | 'bottom', spec: DRCERunningHeaderFooter | undefined, snapshot: ReportSnapshot, known: { n: number; of: number } | null): string {
  if (!reserveMmFor(spec) || !spec) return '';
  const family = (spec.fontFamily ?? 'Arial, sans-serif').replace(/[;{}<]/g, '');
  const color = (spec.color ?? '#666666').replace(/[;{}<]/g, '');
  return `@${edge}-${spec.align ?? 'center'} { content: ${contentOf(runningText(spec.text, snapshot), known)}; font: ${Number(spec.fontSize ?? 8)}pt ${family}; color: ${color}; padding: 0 8mm; white-space: pre; }`;
}

export interface PrintRules {
  css: string;
  /** Height of each sheet's printable part in px, in page order. */
  heights: number[];
}

/**
 * `long` — some learner's content is taller than a sheet, so how many sheets a
 * learner takes is not known beforehand and page numbers run through the file.
 */
export function printRules(doc: DRCEDocument, snapshot: ReportSnapshot, long = false, key = ''): PrintRules {
  // `key` — several designs in one print run: each has its own paper rules.
  const sheets = sheetsOf(doc, key ? `.student-block[data-doc="${key}"]` : undefined);
  const top = reserveMmFor(doc.runningHeader), bottom = reserveMmFor(doc.runningFooter);
  const heights: number[] = [];
  const css = sheets.map(({ theme, selector }, i) => {
    const known = long ? null : { n: i + 1, of: sheets.length };
    // One pixel less than the paper: A4 is 1122.5 px high and a 1123 px page would spill onto another sheet.
    const h = Math.floor(resolvePageDimensions(theme).minHeight - (top + bottom) * MM) - 1;
    heights.push(h);
    return `@page drce-${key}s${i} { size: ${PAPER[theme.pageSize ?? 'a4'] ?? 'A4'} ${theme.orientation ?? 'portrait'}; margin: ${top}mm 0 ${bottom}mm 0; ${marginBox('top', doc.runningHeader, snapshot, known)} ${marginBox('bottom', doc.runningFooter, snapshot, known)} }
@media print { ${selector} { page: drce-${key}s${i}; min-height: ${h}px !important; margin-bottom: 0 !important; } }`;
  }).join('\n');
  return { css, heights };
}

/**
 * The look drawn behind every sheet, when all pages of the design share it.
 * Needed only for long content: a frame drawn once around two sheets would
 * show its bottom edge in the middle of nowhere.
 */
export function sharedBackdrop(doc: DRCEDocument): DRCETheme | null {
  const look = (t: DRCETheme) => JSON.stringify([t.pageBackground, t.pageBackground2, t.pageBackgroundAngle, t.pageImage, t.pageImageOpacity, t.pageDecor, t.pageBorder]);
  const sheets = sheetsOf(doc);
  const marks = (doc.pages ?? []).some(p => p.watermarkOverride);
  return !marks && sheets.every(s => look(s.theme) === look(sheets[0].theme)) ? sheets[0].theme : null;
}

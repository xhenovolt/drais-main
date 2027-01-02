/**
 * Fonts a report may use.
 *
 * The ones with `file` are served by DRAIS itself from /fonts/report, so a
 * report looks the same on every computer, in the PDF and without internet.
 * Their CSS names start with "Report " on purpose: documents saved earlier
 * name fonts like "Inter, sans-serif", and must keep falling back exactly as
 * they always did.
 */
export interface ReportFont { label: string; value: string; kind: 'plain' | 'classic' | 'strong' | 'handwriting'; file?: string; bold?: boolean }

const web = (label: string, file: string, kind: ReportFont['kind'], tail: string, bold = true): ReportFont =>
  ({ label, file, kind, bold, value: `"Report ${label}", ${tail}` });

export const REPORT_FONTS: ReportFont[] = [
  { label: 'Arial', kind: 'plain', value: 'Arial, sans-serif' },
  web('Inter', 'inter', 'plain', 'Arial, sans-serif'),
  web('Roboto', 'roboto', 'plain', 'Arial, sans-serif'),
  web('Lato', 'lato', 'plain', 'Arial, sans-serif'),
  web('Poppins', 'poppins', 'plain', 'Arial, sans-serif'),
  web('Nunito', 'nunito', 'plain', 'Arial, sans-serif'),
  web('Quicksand', 'quicksand', 'plain', 'Arial, sans-serif'),
  { label: 'Times New Roman', kind: 'classic', value: '"Times New Roman", Times, serif' },
  { label: 'Georgia', kind: 'classic', value: 'Georgia, serif' },
  web('Merriweather', 'merriweather', 'classic', 'Georgia, serif'),
  web('EB Garamond', 'eb-garamond', 'classic', 'Georgia, serif'),
  web('Playfair Display', 'playfair-display', 'classic', 'Georgia, serif'),
  web('Montserrat', 'montserrat', 'strong', 'Arial, sans-serif'),
  web('Oswald', 'oswald', 'strong', 'Impact, sans-serif'),
  web('Cinzel', 'cinzel', 'strong', 'Georgia, serif'),
  web('Dancing Script', 'dancing-script', 'handwriting', 'cursive'),
  web('Great Vibes', 'great-vibes', 'handwriting', 'cursive', false),
];

/** @font-face rules for the report fonts named anywhere in `text`; '' when none are. */
export function fontFacesFor(text: string): string {
  if (text.indexOf('Report ') < 0) return '';
  let css = '';
  for (const f of REPORT_FONTS) {
    if (!f.file || text.indexOf(`Report ${f.label}`) < 0) continue;
    for (const w of f.bold ? [400, 700] : [400]) {
      css += `@font-face{font-family:"Report ${f.label}";font-weight:${w};font-display:swap;src:url(/fonts/report/${f.file}-${w}.woff2) format("woff2")}`;
    }
  }
  return css;
}

/** Every report font, for the pickers in the designer. */
export function allFontFaces(): string {
  return fontFacesFor(REPORT_FONTS.map(f => f.value).join(' '));
}

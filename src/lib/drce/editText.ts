/** Which words of a section can be edited by double-clicking them on the page. */
import type { DRCEMutation, DRCESection } from './schema';

export interface TextTarget { value: string; lines: boolean; save: (v: string) => DRCEMutation }

export function textTarget(s: DRCESection, language: 'en' | 'ar' | undefined, columnId?: string | null): TextTarget | null {
  const pick = (o: { text?: string; textAr?: string } | undefined) => (language === 'ar' && o?.textAr?.trim() ? 'textAr' : 'text');
  switch (s.type) {
    case 'banner': case 'ribbon': case 'next_term_begins': case 'narrative_block': {
      const key = pick(s.content);
      return { value: String((s.content as Record<string, unknown>)?.[key] ?? ''), lines: s.type === 'narrative_block',
        save: v => ({ type: 'SET_SECTION_CONTENT', sectionId: s.id, path: key, value: v }) };
    }
    case 'header_block': {
      if (s.kind !== 'custom_text' && s.kind !== 'motto') return null;
      const key = pick(s);
      return { value: s[key] ?? '', lines: false, save: v => ({ type: 'SET_SECTION_PROP', sectionId: s.id, path: key, value: v }) };
    }
    case 'chart': return { value: s.title ?? '', lines: false, save: v => ({ type: 'SET_SECTION_PROP', sectionId: s.id, path: 'title', value: v }) };
    case 'results_table': {
      const c = s.columns.find(x => x.id === columnId);
      if (!c) return null;
      const key = language === 'ar' && c.headerAr?.trim() ? 'headerAr' : 'header';
      return { value: c[key] ?? '', lines: false, save: v => ({ type: 'SET_COLUMN_PROP', sectionId: s.id, columnId: c.id, path: key, value: v }) };
    }
    default: return null;
  }
}

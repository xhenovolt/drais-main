/** Names, icons and starting content for every kind of section. */
import type { DRCESection } from '@/lib/drce/schema';
import { newSectionId, newFieldId, newColumnId, newItemId, newShapeId } from '@/lib/drce/ids';
import { getSectionPlugin } from '@/lib/drce/section-registry';
import { createDefaultPromotionDirective } from '@/lib/drce/promotionDirective';
import '../sections/builtins';

export const SECTION_LABELS: Record<string, string> = {
  header:       'Header',
  banner:       'Banner',
  student_info: 'Student Info',
  ribbon:       'Ribbon',
  results_table:'Results Table',
  assessment:   'Assessment',
  comments:     'Comments',
  promotion_directive: 'Promotion Status',
  grade_table:  'Grade Table',
  spacer:       'Spacer',
  divider:      'Divider',
  next_term_begins: 'Next Term Begins',
  container:    'Container',
  shape:        'Shape',
  header_block: 'Header block',
  block_ref:    'Shared block',
  table:        'Table',
  // CAFE Phase 4
  competency_table:  'Competency Table',
  descriptor_grid:   'Descriptor Grid',
  aoi_breakdown:     'AoI Breakdown',
  skills_block:      'Generic Skills',
  project_outcomes:  'Project Outcomes',
  narrative_block:   'Narrative',
  signature_block:   'Signatures',
  picture:           'Picture',
  chart:             'Marks chart',
  stat_cards:        'Figure cards',
};

export const SECTION_ICONS: Record<string, string> = {
  header:       '🏫',
  banner:       '🎗️',
  student_info: '👤',
  ribbon:       '📌',
  results_table:'📊',
  assessment:   '📈',
  comments:     '💬',
  promotion_directive: '🎓',
  grade_table:  '🔢',
  spacer:       '↕️',
  divider:      '➖',
  next_term_begins: '📅',
  container:    '🧱',
  shape:        '⬛',
  header_block: '🧩',
  block_ref:    '📚',
  table:        '🧮',
  // CAFE Phase 4
  competency_table:  '🧮',
  descriptor_grid:   '📋',
  aoi_breakdown:     '🎯',
  skills_block:      '🌟',
  project_outcomes:  '🏆',
  narrative_block:   '✍️',
  signature_block:   '🖋️',
  picture:           '🖼️',
  chart:             '📊',
  stat_cards:        '🔢',
};

export function buildNewSection(type: string, order = 0): DRCESection {
  // Phase 0 fix H4 — collision-free IDs (was `${type}-${Date.now()}`).
  const id = newSectionId(type);
  const base = { id, visible: true, order };
  switch (type) {
    case 'banner':
      return { ...base, type: 'banner', content: { text: 'New Banner' },
        style: { backgroundColor: '#3b82f6', color: '#fff', fontSize: 14, fontWeight: 'bold',
          textAlign: 'center', padding: '8px', letterSpacing: '0.05em',
          textTransform: 'uppercase', borderRadius: 0 } } as DRCESection;
    case 'ribbon':
      return { ...base, type: 'ribbon', content: { text: 'New Ribbon', shape: 'flat' },
        style: { background: '#e5e7eb', color: '#111', fontWeight: 'bold',
          fontSize: 13, padding: '4px 0', textAlign: 'center' } } as DRCESection;
    case 'student_info':
      return { ...base, type: 'student_info',
        fields: [{ id: newFieldId(), label: 'Name', binding: 'student.fullName', visible: true, order: 0 }],
        style: { border: '1px solid #ccc', borderRadius: 4, padding: '12px 14px',
          background: '#f9f9f9', labelColor: '#555', valueColor: '#000',
          valueFontWeight: 'bold', valueFontSize: 13 } } as DRCESection;
    case 'results_table':
      return { ...base, type: 'results_table',
        columns: [
          { id: newColumnId(), header: 'Subject', binding: 'result.subjectName', width: '30%', visible: true, order: 0, align: 'left' },
          { id: newColumnId(), header: 'Grade',   binding: 'result.grade',       width: '15%', visible: true, order: 1, align: 'center' },
        ],
        style: { headerBackground: '#e5e7eb', headerBorder: '1px solid #ccc',
          rowBorder: '1px solid #ddd', headerFontSize: 11, rowFontSize: 11,
          headerTextTransform: 'uppercase', padding: 4 } } as DRCESection;
    case 'assessment':
      return { ...base, type: 'assessment',
        fields: [{ id: newFieldId(), label: 'Class Position', binding: 'assessment.classPosition', visible: true, order: 0 }],
        style: {
          layout: 'table',
          width: '100%',
          positionFields: 1,
          assessmentLabel: 'Grade Assessment',
          tableLayout: 'fixed',
          cellPadding: '2px 8px',
          headerFontSize: 11,
          labelFontSize: 10,
          valueFontSize: 12,
          valueFontWeight: 'bold',
          border: '1px solid #ccc',
          borderRadius: 8,
          padding: '10px 20px',
          background: '#f9f9f9',
          headerBackground: '#f2f2f2',
          borderColor: '#cccccc',
          labelColor: '#444444',
          valueColor: '#000000',
          itemMinWidth: 160,
          rowGap: 4,
          columnGap: 16,
        } } as DRCESection;
    case 'comments':
      return { ...base, type: 'comments',
        items: [{ id: newItemId(), label: 'Teacher Comment', binding: 'comments.classTeacher', visible: true, order: 0 }],
        style: { ribbonBackground: '#6b7280', ribbonColor: '#fff', textColor: '#333', textFontStyle: 'italic' } } as DRCESection;
    case 'promotion_directive':
      return { ...base, type: 'promotion_directive',
        label: 'Promotion status:', labelAr: 'حالة الترقية:',
        promotionDirective: createDefaultPromotionDirective(),
        style: { backgroundColor: '#f1f5f9', labelColor: '#334155', valueColor: '#0f172a',
          fontSize: 12, textAlign: 'left', padding: '8px 12px', borderRadius: 6 } } as DRCESection;
    case 'grade_table':
      return { ...base, type: 'grade_table',
        grades: [],
        style: { headerBackground: '#e5e7eb', border: '1px solid #ccc' } } as DRCESection;
    case 'spacer':
      return { ...base, type: 'spacer', style: { height: 20 } } as DRCESection;
    case 'divider':
      return { ...base, type: 'divider', style: { color: '#cccccc', thickness: 1, margin: '8px 0' } } as DRCESection;
    case 'next_term_begins':
      return { ...base, type: 'next_term_begins',
        content: { text: 'Next term begins', customDate: '' },
        style: { background: '#e0f2fe', color: '#0c4a6e', fontSize: 14, fontWeight: '600',
          textAlign: 'center', padding: '10px 12px', borderRadius: 6, borderColor: '#06b6d4',
          borderWidth: 1, icon: '📅' } } as DRCESection;
    case 'header':
      return { ...base, type: 'header',
        style: { layout: 'three-column', paddingBottom: 10, borderBottom: '1px solid #eee', opacity: 1, logoWidth: 64, logoHeight: 64 } } as DRCESection;
    case 'container':
      return { ...base, type: 'container', children: [],
        style: { layout: 'stack', gap: 8, padding: '8px' } } as DRCESection;
    case 'header_block':
      return { ...base, type: 'header_block', kind: 'school_name',
        style: { fontSize: 16, fontWeight: 'bold', align: 'center' } } as DRCESection;
    case 'block_ref':
      return { ...base, type: 'block_ref', block_id: 0 } as DRCESection;
    case 'table':
      return { ...base, type: 'table',
        columns: [
          { id: newColumnId(), header: 'Column A', width: '50%', align: 'left'  },
          { id: newColumnId(), header: 'Column B', width: '50%', align: 'right' },
        ],
        staticRowCount: 3, cells: {},
        style: { headerBackground: '#e5e7eb', headerBorder: '1px solid #ccc',
          rowBorder: '1px solid #ddd', headerFontSize: 11, rowFontSize: 11,
          padding: 4 } } as DRCESection;
    case 'shape':
      return { ...base, type: 'shape',
        shape: {
          id: newShapeId(), type: 'rect',
          x: 0, y: 0, w: 120, h: 60,
          fill: '#e0f2fe', stroke: '#0284c7', strokeWidth: 1,
          opacity: 1, radius: 6, rotation: 0,
        },
        style: {} } as DRCESection;
    default: {
      // CAFE Phase 4 + any future type: delegate to the section-registry's
      // declared defaultProps so adding a new section variant requires
      // editing only `sections/builtins.tsx`, not this palette switch.
      try {
        const reg = getSectionPlugin(type);
        if (reg?.defaultProps) {
          return { ...base, ...reg.defaultProps() } as DRCESection;
        }
      } catch { /* registry not loaded; fall through */ }
      return { ...base, type: 'spacer', style: { height: 16 } } as DRCESection;
    }
  }
}

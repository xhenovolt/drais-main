/**
 * Ready report designs, one per kind of school programme. They fix what goes
 * where — which details, which columns, which lines — and leave the look plain,
 * because each school dresses its own. Everything is an ordinary section that
 * the designer can change, move or remove.
 *
 * The order of the words follows what schools in Uganda print (sample cards of
 * NCDC, 2022, and of a local school system, looked at in January 2027).
 * Sections a school may want but has no data for yet are there, switched off.
 */
import type { DRCEDocument, DRCEField, DRCESection } from './schema';
import { newColumnId, newFieldId, newItemId, newSectionId } from './ids';

export interface ExamColumn { key: string; label: string; labelAr?: string; weight?: number }
export interface CurriculumTemplate { key: string; name: string; description: string; build: (exams?: ExamColumn[]) => DRCEDocument }

type F = [label: string, labelAr: string, binding: string, text?: string];
type C = [header: string, headerAr: string, binding: string, width: number, align?: 'left' | 'center'];
const INK = '#111827', LINE = '#9ca3af', SOFT = '#f3f4f6';

const fields = (list: F[]): DRCEField[] => list.map(([label, labelAr, binding, text], order) => ({ id: newFieldId(), label, labelAr, binding, visible: true, order, ...(text === undefined ? {} : { text }) }));
const S = (type: string, rest: Record<string, unknown>) => ({ id: newSectionId(type as never), type, visible: true, order: 0, ...rest }) as unknown as DRCESection;

const header = () => S('header', { style: { layout: 'three-column', paddingBottom: 8, borderBottom: `1px solid ${LINE}`, opacity: 1, logoWidth: 70, logoHeight: 70 } });
const title = (text: string, textAr: string) => S('banner', { content: { text, textAr }, style: { backgroundColor: 'transparent', color: INK, fontSize: 14, fontWeight: 'bold', textAlign: 'center', padding: '8px 4px', letterSpacing: '0.04em', textTransform: 'uppercase', borderRadius: 0 } });
/** Lines of "label: value" in a light grid. Also used for dates, fees and totals. */
const facts = (list: F[], over: Record<string, unknown> = {}) => S('student_info', {
  fields: fields(list),
  style: { look: 'rows', code: 'none', showPhoto: false, fieldsPerRow: 2, nameWide: false, border: `1px solid ${LINE}`, borderRadius: 0, padding: '3px 8px', background: 'transparent', labelColor: '#4b5563', valueColor: INK, valueFontWeight: '600', valueFontSize: 10.5, labelFontSize: 9.5, ruleColor: '#e5e7eb', ...over },
  frame: { spaceTop: 6, spaceBottom: 6 },
});
const learner = (extra: F[]) => facts([
  ['Name', 'الاسم', 'student.fullName'], ['Student No.', 'رقم الطالب', 'student.admissionNo'],
  ['Class', 'الفصل', 'student.className'], ['Stream', 'الشعبة', 'student.streamName'], ['Sex', 'الجنس', 'student.gender'],
  ...extra,
], { showPhoto: true, code: 'qr', codeSize: 70, photoWidth: 74, photoHeight: 84, nameWide: true, hideEmpty: true });
const table = (cols: C[], totals: boolean) => {
  const sum = cols.reduce((n, c) => n + c[3], 0);
  const columns = cols.map(([head, headerAr, binding, w, align = 'center'], order) => ({ id: newColumnId(), header: head, headerAr, binding, width: `${(w / sum * 100).toFixed(1)}%`, visible: true, order, align }));
  const marks = columns.filter(c => c.binding === 'result.total').map(c => c.id);
  return S('results_table', {
    columns,
    ...(totals ? { totalsConfig: { enabled: true, labelText: 'TOTAL', labelTextAr: 'المجموع', showTotalObtained: true, showTotalPossible: false, showPercentage: false, showAverage: false, showGrandGrade: false, sumColumnIds: marks,
      academicSummary: { enabled: false } } } : { totalsConfig: { enabled: false, labelText: 'TOTAL', showTotalObtained: false, showTotalPossible: false, showPercentage: false, showAverage: false, showGrandGrade: false, sumColumnIds: [], academicSummary: { enabled: false } } }),
    style: { headerBackground: SOFT, headerBorder: `1px solid ${LINE}`, rowBorder: `1px solid ${LINE}`, headerFontSize: 10, rowFontSize: 10.5, headerTextTransform: 'uppercase', padding: 4, arabicOrder: 'right', totalsBackground: SOFT },
  });
};
const comments = (list: F[]) => S('comments', { items: list.map(([label, labelAr, binding], order) => ({ id: newItemId(), label, labelAr, binding, visible: true, order })), style: { ribbonBackground: SOFT, ribbonColor: INK, textColor: INK, textFontStyle: 'italic' } });
const CT: F = ['Class teacher’s comment:', 'تعليق معلم الفصل:', 'comments.classTeacher'], DOS: F = ['DOS comment:', 'تعليق مدير الدراسات:', 'comments.dos'], HT: F = ['Head teacher’s comment:', 'تعليق المدير:', 'comments.headTeacher'];
const signatures = () => S('signature_block', { signatories: [
  { id: newItemId(), roleLabel: 'Class teacher', roleLabelAr: 'معلم الفصل', name: '', showDate: false }, { id: newItemId(), roleLabel: 'Head teacher', roleLabelAr: 'المدير', name: '', showDate: false }, { id: newItemId(), roleLabel: 'School stamp', roleLabelAr: 'ختم المدرسة', name: '', showDate: false }],
  style: { gap: 24, lineColor: '#6b7280', lineThickness: 1, signatureHeight: 30, labelColor: '#374151', labelFontSize: 9, padding: '8px 2px' } });
const scale = () => S('grade_table', { grades: [], style: { headerBackground: SOFT, border: `1px solid ${LINE}` } });
const calendar = () => facts([['Next term begins', 'بداية الفصل القادم', 'meta.nextTermBegins'], ['Next term ends', 'نهاية الفصل القادم', 'meta.nextTermEnds']], { hideEmpty: true });
/** Switched off: the school turns it on when it wants it. Figures come from the school's own records. */
const off = (s: DRCESection) => ({ ...s, visible: false });
const fees = () => off(facts([['Fees of this term', 'رسوم هذا الفصل', 'student.fees.thisTerm'], ['All fees paid', 'المدفوع', 'student.fees.paid'], ['Fees balance', 'المتبقي', 'student.fees.balance'], ['Bring next term', 'المطلوب للفصل القادم', '', 'Write here what learners must bring']], { hideEmpty: true }));
const attendance = () => off(facts([['Days present', 'أيام الحضور', 'student.attendance.present'], ['Days absent', 'أيام الغياب', 'student.attendance.absent']]));
const totals = (extra: F[] = []) => facts([['Total marks', 'مجموع الدرجات', 'student.total'], ['Average mark', 'المعدل', 'student.average'], ...extra], { hideEmpty: true });
const note = (text: string, textAr: string) => S('ribbon', { content: { text, textAr, shape: 'flat' }, style: { background: 'transparent', color: '#4b5563', fontWeight: 'normal', fontSize: 9, padding: '4px 0', textAlign: 'center' } });
const STAMP = () => note('Not valid without the school stamp', 'غير صالح بدون ختم المدرسة');

const examCols = (exams: ExamColumn[] | undefined, w = 9): C[] => (exams ?? []).slice(0, 6).map(e => [e.weight ? `${e.label} (${e.weight}%)` : e.label, e.labelAr ? (e.weight ? `${e.labelAr} (${e.weight}%)` : e.labelAr) : '', `result.exam.${e.key}.score`, w]);
const SUBJECT: C = ['Subject', 'المادة', 'result.subjectName', 26, 'left'], INITIALS: C = ['Initials', 'التوقيع', 'result.initials', 9];

function doc(key: string, name: string, sections: DRCESection[]): DRCEDocument {
  return {
    $schema: 'drce/v1',
    meta: { id: '0', name, school_id: null, version: 1, created_at: new Date(0).toISOString(), updated_at: new Date(0).toISOString(), report_type: 'end_of_term', is_default: false, template_key: null, template_category: 'custom', document_kind: 'report' },
    theme: { primaryColor: '#1f2937', secondaryColor: '#475569', accentColor: '#9ca3af', fontFamily: 'Arial, Helvetica, sans-serif', baseFontSize: 11, pagePadding: '10mm 11mm', pageBackground: '#ffffff', pageBorder: { enabled: false, width: 0, style: 'solid', color: '#cccccc', radius: 0 }, pageSize: 'a4', orientation: 'portrait' },
    watermark: { enabled: false, type: 'text', content: '', imageUrl: null, opacity: 0.08, position: 'center', rotation: -25, fontSize: 80, color: '#cccccc', scope: 'page' },
    shapes: [],
    sections: sections.map((s, order) => ({ ...s, order })),
  } as unknown as DRCEDocument;
}
const T = (key: string, name: string, description: string, sections: (exams?: ExamColumn[]) => DRCESection[]): CurriculumTemplate => ({ key, name, description, build: exams => doc(key, name, sections(exams)) });

export const CURRICULUM_TEMPLATES: CurriculumTemplate[] = [
  T('nursery', 'Nursery Report', 'Learning areas, a grade and a comment for each, no aggregate.', ex => [
    header(), title('Nursery report card', 'تقرير الروضة'), learner([['Overall grade', 'التقدير العام', 'assessment.division']]),
    table([['Learning area', 'مجال التعلم', 'result.subjectName', 26, 'left'], ...examCols(ex), ['Mark', 'الدرجة', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 9], ['Comment', 'الملاحظة', 'result.comment', 30, 'left'], INITIALS], false),
    attendance(), comments([CT, HT]), signatures(), calendar(), fees(), STAMP()]),
  T('primary', 'Primary Report', 'Marks, grade and comment for each subject, aggregate, division and place in class.', ex => [
    header(), title('End of term report card', 'تقرير نهاية الفصل'), learner([['Aggregate', 'المجموع الكلي', 'assessment.aggregates'], ['Division', 'القسم', 'assessment.division'], ['Position', 'الترتيب', 'assessment.position']]),
    table([SUBJECT, ...examCols(ex), ['Mark', 'الدرجة', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 9], ['Comment', 'الملاحظة', 'result.comment', 28, 'left'], INITIALS], true),
    totals(), attendance(), comments([CT, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('olevel', 'O-Level Report (aggregates)', 'Marks and D1 to F9 grades, aggregate and division.', ex => [
    header(), title('End of term report card', 'تقرير نهاية الفصل'), learner([['Aggregate', 'المجموع الكلي', 'assessment.aggregates'], ['Division', 'القسم', 'assessment.division'], ['Position', 'الترتيب', 'assessment.position']]),
    table([SUBJECT, ...examCols(ex), ['Mark', 'الدرجة', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 9], ['Comment', 'الملاحظة', 'result.comment', 26, 'left'], INITIALS], true),
    totals(), attendance(), comments([CT, DOS, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('olevel_cbc', 'O-Level Report (A to E levels)', 'School work and exam side by side, the level reached and what it means. No places.', ex => [
    header(), title('End of term report card', 'تقرير نهاية الفصل'), learner([]),
    table([SUBJECT, ...examCols(ex, 11), ['Total (100%)', 'المجموع', 'result.total', 10], ['Level', 'المستوى', 'result.grade', 8], ['Achievement', 'الإنجاز', 'result.gradeLabel', 16], ['Teacher’s remark', 'ملاحظة المعلم', 'result.comment', 26, 'left'], INITIALS], false),
    off(S('competency_table', { showRollup: true, showSubject: true, style: {} })), off(S('skills_block', { style: {} })), off(S('project_outcomes', { style: {} })),
    attendance(), comments([CT, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('olevel_ncdc8', 'O-Level Report (NCDC end of year)', 'The summary NCDC printed in 2022: formative 20%, end of year 80%, total and grade A* to G.', ex => [
    header(), title('Summary of end of year performance', 'ملخص أداء نهاية العام'), learner([]),
    table([SUBJECT, ...examCols(ex, 14), ['Total score (100%)', 'المجموع', 'result.total', 14], ['Grade', 'التقدير', 'result.grade', 9], ['Grade descriptor', 'وصف التقدير', 'result.gradeLabel', 30, 'left']], false),
    off(S('competency_table', { showRollup: true, showSubject: true, style: {} })), off(S('skills_block', { style: {} })), off(S('project_outcomes', { style: {} })),
    attendance(), comments([CT, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('alevel', 'A-Level Report (points)', 'Marks, grade and points of each subject, with the total points.', ex => [
    header(), title('End of term report card', 'تقرير نهاية الفصل'), learner([['Programme', 'البرنامج', 'student.programme'], ['Total points', 'مجموع النقاط', 'assessment.aggregates']]),
    table([SUBJECT, ...examCols(ex), ['Mark', 'الدرجة', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 9], ['Points', 'النقاط', 'result.points', 9], ['Comment', 'الملاحظة', 'result.comment', 26, 'left'], INITIALS], false),
    attendance(), comments([CT, DOS, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('alevel_cbc', 'A-Level Report (A to E levels)', 'The level reached in each subject and what it means, with points.', ex => [
    header(), title('End of term report card', 'تقرير نهاية الفصل'), learner([['Programme', 'البرنامج', 'student.programme'], ['Total points', 'مجموع النقاط', 'assessment.aggregates']]),
    table([SUBJECT, ...examCols(ex), ['Overall', 'الكلي', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 8], ['Descriptor', 'الوصف', 'result.gradeLabel', 16], ['Points', 'النقاط', 'result.points', 8], ['Comment', 'الملاحظة', 'result.comment', 22, 'left'], INITIALS], false),
    attendance(), comments([CT, HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
  T('theology', 'Theology Report', 'Theology subjects with the school’s own words for each grade.', ex => [
    header(), title('Theology report card', 'تقرير المواد الشرعية'), learner([['Position', 'الترتيب', 'assessment.position']]),
    table([SUBJECT, ...examCols(ex), ['Mark', 'الدرجة', 'result.total', 9], ['Grade', 'التقدير', 'result.grade', 12], ['Meaning', 'المعنى', 'result.gradeLabel', 20], ['Comment', 'الملاحظة', 'result.comment', 22, 'left'], INITIALS], true),
    totals(), attendance(), comments([['Class teacher’s comment:', 'تعليق معلم الفصل:', 'comments.classTeacher'], HT]), signatures(), calendar(), fees(), scale(), STAMP()]),
];
export const curriculumTemplate = (key: string) => CURRICULUM_TEMPLATES.find(t => t.key === key);

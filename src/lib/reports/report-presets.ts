/**
 * Starting points for a school's report setup. Every number and word can be
 * changed afterwards. `confirm` says what was not read in an official document
 * and must be checked by the school before use; the screen shows it.
 *
 * What the sources say (January 2027). Read in full at NCDC: the sample Term
 * Three report card of 2022 (eight levels A* to G, 20% school work + 80% exam,
 * learners are not ranked) and the Advanced Secondary framework. The UCE and
 * UACE lines come from news reports and a university paper, not from UNEB:
 *  - UCE since 2024: levels A Exceptional, B Outstanding, C Satisfactory,
 *    D Basic, E Elementary; 20% school work + 80% final exam; no divisions;
 *    Result 1 with D or better in at least one subject, Result 2 when fewer
 *    than eight subjects or required work is missing, Result 3 with only E.
 *  - NCDC Advanced Secondary assessment framework 2026: the same five levels;
 *    an item scored out of 20 is 17–20, 14–16, 11–13, 8–10, 5–7; a subject
 *    grade comes from weights 5 to 1 (A 4.6, B 3.7, C 2.8, D 1.9, E 1.0 and up).
 *  - UACE until now: A 6, B 5, C 4, D 3, E 2, O 1, F 0; subsidiaries 1 point.
 *  - PLE: four subjects, D1 to F9; divisions as commonly reported.
 */
import { newProfile, type ReportProfile, type ScaleBand, type ReportSystem } from './report-setup';

type Band = [code: string, min: number, max: number, points: number | null, label: string, passes?: boolean];
export interface ReportPreset {
  key: string; system: ReportSystem; name: string; summary: string;
  /** null = DRAIS's own grading stays as it is. */
  scale: { code: string; name: string; kind: 'letter'; bands: ScaleBand[] } | null;
  /** Look of the report: a key in curriculum-templates. */
  template: string;
  confirm: string[];
  profile: () => Omit<ReportProfile, 'id' | 'scoringModelId' | 'templateId'>;
}
const bands = (list: Band[]): ScaleBand[] => list.map(([code, min, max, points, label, passes = true]) => ({ code, min, max, points, label, descriptor: '', passes }));
/** A class can have a theology report too; it keeps its own rules unless the school ticks otherwise. */
const SECULAR = { types: ['secular', 'mixed'] };
const body = (name: string, p: Partial<ReportProfile>) => {
  const { id: _i, scoringModelId: _s, templateId: _t, ...rest } = newProfile({ id: 'x', name, ...p, match: { ...SECULAR, ...p.match } as ReportProfile['match'] });
  return rest;
};
/** The marks DRAIS already grades with (gradeForScore), so choosing this changes no grade. */
const NINE: Band[] = [
  ['D1', 90, 100, 1, 'Distinction'], ['D2', 80, 89, 2, 'Distinction'], ['C3', 70, 79, 3, 'Credit'], ['C4', 60, 69, 4, 'Credit'],
  ['C5', 50, 59, 5, 'Credit'], ['C6', 44, 49, 6, 'Credit'], ['P7', 40, 43, 7, 'Pass'], ['P8', 34, 39, 8, 'Pass'], ['F9', 0, 33, 9, 'Fail', false],
];
/** NCDC's eight levels, word for word from its sample Term Three report card of 2022 (descriptors shortened). */
const EIGHT: Band[] = [
  ['A*', 90, 100, null, 'Outstanding in most or all areas'], ['A', 80, 89, null, 'Excellent in most or all areas'], ['B', 70, 79, null, 'Very good in a number of areas'],
  ['C', 60, 69, null, 'A good number of competencies'], ['D', 50, 59, null, 'A basic number of competencies'], ['E', 40, 49, null, 'The bare minimum of competencies'],
  ['F', 30, 39, null, 'Some competencies, not yet enough', false], ['G', 0, 29, null, 'Very few or no competencies', false],
];
const LEVELS: Band[] = [
  ['A', 80, 100, 5, 'Exceptional'], ['B', 70, 79, 4, 'Outstanding'], ['C', 60, 69, 3, 'Satisfactory'], ['D', 50, 59, 2, 'Basic'], ['E', 0, 49, 1, 'Elementary', false],
];
const MARK_RANGES = 'The marks that separate the grades: schools set these themselves and no official list was found.';

export const REPORT_PRESETS: ReportPreset[] = [
  {
    key: 'nursery', system: 'other', name: 'Nursery (learning areas)', template: 'nursery', scale: null,
    summary: 'Learning areas with a grade A to E, no aggregate. Grades come out as DRAIS already gives them to nursery classes.',
    confirm: ['Choose the nursery classes under “Which learners”.'],
    profile: () => body('Nursery', { system: 'other', terms: { Subject: 'Learning area' } }),
  },
  {
    key: 'primary', system: 'primary', name: 'Primary (marks, aggregate and division)', template: 'primary',
    summary: 'Grades D1 to F9, aggregate of four subjects, divisions.',
    scale: { code: 'PRIMARY_9', name: 'Primary D1–F9', kind: 'letter', bands: bands(NINE) },
    confirm: [MARK_RANGES, 'The division limits 4–12, 13–23, 24–29 and 30–34 are the ones commonly reported for PLE.', 'Tick the four subjects that count under Aggregate.'],
    profile: () => body('Primary', { system: 'primary', aggregate: { mode: 'best', count: 4, outcome: 'bands', incomplete: 'hide', otherwise: 'U', bands: [
      { min: 4, max: 12, label: 'Division 1' }, { min: 13, max: 23, label: 'Division 2' }, { min: 24, max: 29, label: 'Division 3' }, { min: 30, max: 34, label: 'Division 4' }] } as ReportProfile['aggregate'] }),
  },
  {
    key: 'olevel', system: 'olevel', name: 'O-Level, older style (aggregates)', template: 'olevel',
    summary: 'Grades D1 to F9 and the best eight subjects. For schools that still report this way.',
    scale: { code: 'OLEVEL_9', name: 'O-Level D1–F9', kind: 'letter', bands: bands(NINE) },
    confirm: [MARK_RANGES, 'The division limits are a starting point. UNEB itself stopped using divisions with the 2024 results.'],
    profile: () => body('O-Level (aggregates)', { system: 'olevel', aggregate: { mode: 'best', count: 8, outcome: 'bands', incomplete: 'hide', otherwise: 'Ungraded', bands: [
      { min: 8, max: 32, label: 'Division 1' }, { min: 33, max: 45, label: 'Division 2' }, { min: 46, max: 58, label: 'Division 3' }, { min: 59, max: 69, label: 'Division 4' }] } as ReportProfile['aggregate'] }),
  },
  {
    key: 'olevel_cbc', system: 'olevel_cbc', name: 'O-Level, new curriculum (A to E levels)', template: 'olevel_cbc',
    summary: 'Levels A Exceptional to E Elementary, no aggregate or division. School work and exam can be joined 20 to 80.',
    scale: { code: 'LEVELS_A_E', name: 'Levels A–E', kind: 'letter', bands: bands(LEVELS) },
    confirm: [MARK_RANGES, 'To join school work and exam, choose the two exams under Final mark and give them 20 and 80.', 'Some schools start C at 50 and D at 40 instead of 60 and 50. Change the scale if yours does.'],
    profile: () => body('O-Level (new curriculum)', { system: 'olevel_cbc', regrade: true, showPosition: false, missing: { label: '', showUnentered: false }, aggregate: { mode: 'none', outcome: 'none' } as ReportProfile['aggregate'] }),
  },
  {
    key: 'olevel_ncdc8', system: 'olevel_cbc', name: 'O-Level, NCDC end of year (A* to G)', template: 'olevel_ncdc8',
    summary: 'Formative score 20%, end of year score 80%, total and grade A* to G, as on NCDC’s own sample card.',
    scale: { code: 'NCDC_8', name: 'NCDC A*–G', kind: 'letter', bands: bands(EIGHT) },
    confirm: ['Choose the two exams under Final mark and give them 20 and 80.', 'NCDC made this card in 2022 for Senior 1 and 2. UNEB’s final results since 2024 use A to E.'],
    profile: () => body('O-Level (NCDC end of year)', { system: 'olevel_cbc', regrade: true, showPosition: false, aggregate: { mode: 'none', outcome: 'none' } as ReportProfile['aggregate'] }),
  },
  {
    key: 'alevel', system: 'alevel', name: 'A-Level, points (A 6 to F 0)', template: 'alevel',
    summary: 'Principal subjects A to F with points added up.',
    scale: { code: 'UACE_POINTS', name: 'A-Level A–F with points', kind: 'letter', bands: bands([
      ['A', 80, 100, 6, 'Principal pass'], ['B', 75, 79, 5, 'Principal pass'], ['C', 65, 74, 4, 'Principal pass'], ['D', 60, 64, 3, 'Principal pass'],
      ['E', 50, 59, 2, 'Principal pass'], ['O', 40, 49, 1, 'Subsidiary pass'], ['F', 0, 39, 0, 'Fail', false]]) },
    confirm: [MARK_RANGES, 'Choose the principal subjects under Aggregate. Subsidiary subjects earn at most 1 point, so leave them out or make a separate profile.'],
    profile: () => body('A-Level (points)', { system: 'alevel', terms: { Aggregates: 'Points', Aggregate: 'Points' }, aggregate: { mode: 'sum', higherIsBetter: true, outcome: 'none' } as ReportProfile['aggregate'] }),
  },
  {
    key: 'alevel_cbc', system: 'alevel_cbc', name: 'A-Level, new curriculum (A to E levels)', template: 'alevel_cbc',
    summary: 'Levels A Exceptional to E Elementary, from the 2026 assessment framework.',
    scale: { code: 'ALEVEL_LEVELS', name: 'A-Level levels A–E', kind: 'letter', bands: bands([
      ['A', 85, 100, 5, 'Exceptional'], ['B', 70, 84, 4, 'Outstanding'], ['C', 55, 69, 3, 'Satisfactory'], ['D', 40, 54, 2, 'Basic'], ['E', 0, 39, 1, 'Elementary', false]]) },
    confirm: ['The marks are worked out from NCDC’s ranges for one item out of 20 (17, 14, 11 and 8). NCDC gives no percentages for a whole subject.', 'The points 5 to 1 were a proposal reported in 2025.'],
    profile: () => body('A-Level (new curriculum)', { system: 'alevel_cbc', regrade: true, showPosition: false, terms: { Aggregates: 'Points', Aggregate: 'Points' }, aggregate: { mode: 'sum', higherIsBetter: true, outcome: 'none' } as ReportProfile['aggregate'] }),
  },
  {
    key: 'theology', system: 'theology', name: 'Islamic theology', template: 'theology',
    summary: 'Words such as Mumtaz and Jayyid, with the theology subjects only.',
    scale: { code: 'THEOLOGY_WORDS', name: 'Theology (Mumtaz to Da’if)', kind: 'letter', bands: bands([
      ['ممتاز', 90, 100, 1, 'Mumtaz (Excellent)'], ['جيد جدا', 80, 89, 2, 'Jayyid Jiddan (Very good)'], ['جيد', 70, 79, 3, 'Jayyid (Good)'],
      ['مقبول', 50, 69, 4, 'Maqbul (Acceptable)'], ['ضعيف', 0, 49, 5, 'Da’if (Weak)', false]]) },
    confirm: ['These words are widely used in Arabic schools, but no published scale of the Idaad and Thanawi board was found. Use the words and marks your school follows.', 'Choose your theology subjects under Subjects.'],
    profile: () => body('Theology', { system: 'theology', regrade: true, match: { types: ['theology'] } as ReportProfile['match'], aggregate: { mode: 'none', outcome: 'none' } as ReportProfile['aggregate'] }),
  },
];

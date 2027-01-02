/**
 * Report setup: which learners follow which reporting rules.
 *
 * A school can hold several sets of rules ("profiles"), for example one for
 * primary classes, one for O-Level and one for the theology programme. Each
 * learner gets the most specific profile that fits. With no profile nothing
 * changes: reports come out exactly as they did before profiles existed.
 *
 * Grades, points and words for a grade come from the school's scoring models
 * (CAFE), so there is one place where a grading scale is kept.
 * Pure: no database, no React.
 */
export type ReportSystem = 'primary' | 'olevel' | 'olevel_cbc' | 'alevel' | 'alevel_cbc' | 'theology' | 'other';

export interface ProfileMatch {
  /** Kind of report: 'secular' | 'theology' | 'mixed'. Empty list = any. Same for the others. */
  types: string[];
  classIds: number[];
  streamIds: number[];
  programIds: number[];
  curriculumIds: number[];
  resultTypeIds: number[];
}

export interface ProfileAggregate {
  /** default = as DRAIS always did it; none = no aggregate; sum = every counted subject; best = the best `count` of them. */
  mode: 'default' | 'none' | 'sum' | 'best';
  count: number;
  /** Subjects that may count. Empty = the school's core subjects. */
  subjectIds: number[];
  /** Subjects always counted in 'best', whatever their grade. */
  compulsoryIds: number[];
  /** A-Level points: more is better. Primary aggregates: less is better. */
  higherIsBetter: boolean;
  /** What to do when a counted subject has no grade. */
  incomplete: 'calc' | 'hide';
  /** What the aggregate leads to. */
  outcome: 'none' | 'bands' | 'qualify';
  bands: { min: number; max: number; label: string }[];
  otherwise: string;
  /** For 'qualify': how many subjects sat, and how many with a passing grade. */
  qualify: { minSubjects: number; minPasses: number; yes: string; no: string; short: string };
}

export interface ReportProfile {
  id: string;
  name: string;
  active: boolean;
  system: ReportSystem;
  match: ProfileMatch;
  subjects: { mode: 'all' | 'only' | 'except'; ids: number[] };
  /** Final mark made from several exams, e.g. 20% school work and 80% end of year. Empty = the exam's own mark. */
  combine: { resultTypeId: number; weight: number }[];
  /** When one of the combined exams has no mark: leave the final mark out, or use the others. */
  combineMissing: 'hide' | 'rest';
  scoringModelId: number | null;
  /** Grade again from the scale even where a grade was typed in. */
  regrade: boolean;
  aggregate: ProfileAggregate;
  missing: { label: string; showUnentered: boolean };
  /** Words to change on the design, e.g. { "TOTAL": "AGGREGATE" }. An empty word removes it. */
  terms: Record<string, string>;
  /** Design to print with. null = the school's chosen design. */
  templateId: string | null;
  showPosition: boolean;
}

export interface ReportSetup {
  version: 1;
  profiles: ReportProfile[];
  /** Facts kept with a report when it is made. Off unless the school asks. */
  extras: { fees: boolean; attendance: boolean };
}

export interface ScaleBand { code: string; label: string; descriptor: string; min: number | null; max: number | null; points: number | null; passes: boolean }

export const EMPTY_SETUP: ReportSetup = { version: 1, profiles: [], extras: { fees: false, attendance: false } };
const NO_MATCH: ProfileMatch = { types: [], classIds: [], streamIds: [], programIds: [], curriculumIds: [], resultTypeIds: [] };

export function newProfile(over: Partial<ReportProfile> & { id: string; name: string }): ReportProfile {
  return {
    active: true, system: 'other',
    subjects: { mode: 'all', ids: [] }, combine: [], combineMissing: 'hide',
    scoringModelId: null, regrade: false, terms: {}, templateId: null, showPosition: true,
    ...over,
    match: { ...NO_MATCH, ...over.match },
    missing: { label: '', showUnentered: false, ...over.missing },
    aggregate: {
      mode: 'default', count: 4, subjectIds: [], compulsoryIds: [], higherIsBetter: false, incomplete: 'calc',
      outcome: 'bands', bands: [], otherwise: '', ...over.aggregate,
      qualify: { minSubjects: 8, minPasses: 1, yes: 'Result 1', no: 'Result 3', short: 'Result 2', ...over.aggregate?.qualify },
    },
  };
}

const ids = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.map(Number).filter(n => Number.isInteger(n) && n > 0))] : []);
const text = (v: unknown, max = 80) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const one = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
type Loose = Record<string, any>;

/** Anything read from storage or sent by a browser passes here; wrong parts fall back to harmless values. */
export function cleanSetup(raw: unknown): ReportSetup {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Loose;
  const seen = new Set<string>();
  const profiles: ReportProfile[] = (Array.isArray(r.profiles) ? r.profiles : []).slice(0, 60).map((p: Loose, i: number) => {
    let id = text(p?.id, 40).replace(/[^\w-]/g, '') || `p${i + 1}`;
    while (seen.has(id)) id += 'x';
    seen.add(id);
    const m = p?.match ?? {}, a = p?.aggregate ?? {}, q = a.qualify ?? {};
    return newProfile({
      id, name: text(p?.name) || `Profile ${i + 1}`, active: p?.active !== false,
      system: one(p?.system, ['primary', 'olevel', 'olevel_cbc', 'alevel', 'alevel_cbc', 'theology', 'other'] as const, 'other'),
      match: {
        types: (Array.isArray(m.types) ? m.types : []).filter((t: unknown) => ['secular', 'theology', 'mixed'].includes(String(t))),
        classIds: ids(m.classIds), streamIds: ids(m.streamIds), programIds: ids(m.programIds), curriculumIds: ids(m.curriculumIds), resultTypeIds: ids(m.resultTypeIds),
      },
      subjects: { mode: one(p?.subjects?.mode, ['all', 'only', 'except'] as const, 'all'), ids: ids(p?.subjects?.ids) },
      combine: (Array.isArray(p?.combine) ? p.combine : []).slice(0, 12)
        .map((c: Loose) => ({ resultTypeId: Number(c?.resultTypeId), weight: num(c?.weight, 0) }))
        .filter((c: { resultTypeId: number; weight: number }) => Number.isInteger(c.resultTypeId) && c.resultTypeId > 0 && c.weight > 0),
      combineMissing: one(p?.combineMissing, ['hide', 'rest'] as const, 'hide'),
      scoringModelId: ids([p?.scoringModelId])[0] ?? null,
      regrade: p?.regrade === true,
      aggregate: {
        mode: one(a.mode, ['default', 'none', 'sum', 'best'] as const, 'default'),
        count: Math.min(30, Math.max(1, Math.round(num(a.count, 4)))),
        subjectIds: ids(a.subjectIds), compulsoryIds: ids(a.compulsoryIds),
        higherIsBetter: a.higherIsBetter === true,
        incomplete: one(a.incomplete, ['calc', 'hide'] as const, 'calc'),
        outcome: one(a.outcome, ['none', 'bands', 'qualify'] as const, 'bands'),
        bands: (Array.isArray(a.bands) ? a.bands : []).slice(0, 20).map((b: Loose) => ({ min: num(b?.min, 0), max: num(b?.max, 0), label: text(b?.label) })).filter((b: { label: string }) => b.label),
        otherwise: text(a.otherwise),
        qualify: { minSubjects: num(q.minSubjects, 8), minPasses: num(q.minPasses, 1), yes: text(q.yes), no: text(q.no), short: text(q.short) },
      },
      missing: { label: text(p?.missing?.label, 20), showUnentered: p?.missing?.showUnentered === true },
      terms: Object.fromEntries(Object.entries((p?.terms ?? {}) as Loose).slice(0, 60).filter(([k]) => k.trim()).map(([k, v]) => [k.trim().slice(0, 80), text(v)])),
      templateId: text(String(p?.templateId ?? ''), 80) || null,
      showPosition: p?.showPosition !== false,
    });
  });
  return { version: 1, profiles, extras: { fees: r.extras?.fees === true, attendance: r.extras?.attendance === true } };
}

export interface LearnerPlace { type: string; classId: number; streamId: number | null; programId: number | null; curriculumId: number | null; resultTypeId: number | null }

/** Most specific wins: stream over class over programme over curriculum; exam and kind break ties; then list order. */
export function profileFor(setup: ReportSetup, at: LearnerPlace): ReportProfile | null {
  let best: ReportProfile | null = null, bestScore = -1;
  for (const p of setup.profiles) {
    if (!p.active) continue;
    const m = p.match;
    const tests: [unknown[], unknown, number][] = [
      [m.streamIds, at.streamId, 32], [m.classIds, at.classId, 16], [m.programIds, at.programId, 8],
      [m.curriculumIds, at.curriculumId, 4], [m.resultTypeIds, at.resultTypeId, 2], [m.types, at.type, 1],
    ];
    // Big ids arrive from the database as text ('701'), so numbers are compared as text.
    if (tests.some(([list, v]) => list.length && !list.some(x => String(x) === String(v ?? '')))) continue;
    const score = tests.reduce((n, [list, , w]) => n + (list.length ? w : 0), 0);
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best;
}

export function showsSubject(p: ReportProfile | null, subjectId: number): boolean {
  if (!p || p.subjects.mode === 'all') return true;
  return p.subjects.ids.includes(Number(subjectId)) === (p.subjects.mode === 'only');
}

/** The band a mark falls in. Bands are read from the top, so 79.5 is in 70–79 when the next one starts at 80. */
export function bandFor(scale: ScaleBand[], score: number | null): ScaleBand | null {
  if (score === null || !Number.isFinite(score)) return null;
  const sorted = scale.filter(b => b.min !== null).sort((a, b) => b.min! - a.min!);
  return sorted.find(b => score >= b.min!) ?? null;
}

/** Final mark out of several exams. null when nothing can be said; never zero for a missing mark. */
export function combineMarks(p: ReportProfile, marks: Map<number, number | null>): number | null {
  let sum = 0, weight = 0;
  for (const c of p.combine) {
    const v = marks.get(c.resultTypeId);
    if (v === null || v === undefined) { if (p.combineMissing === 'hide') return null; continue; }
    sum += v * c.weight; weight += c.weight;
  }
  return weight ? Math.round((sum / weight) * 100) / 100 : null;
}

export interface CountedRow { subjectId: number; grade: string; score: number | null; core: boolean }
export interface Outcome { aggregate: number | null; division: string | null }

/** Aggregate and what it leads to, by the profile's own rules. Not for mode 'default'. */
export function outcomeFor(p: ReportProfile, scale: ScaleBand[], rows: CountedRow[]): Outcome {
  const a = p.aggregate;
  const byCode = new Map(scale.map(b => [b.code.trim().toUpperCase(), b]));
  const band = (r: CountedRow) => byCode.get(r.grade.trim().toUpperCase()) ?? null;
  const pool = rows.map(r => ({ ...r, subjectId: Number(r.subjectId) })).filter(r => (a.subjectIds.length ? a.subjectIds.includes(r.subjectId) : r.core) || a.compulsoryIds.includes(r.subjectId));
  const graded = pool.map(r => ({ r, pts: band(r)?.points ?? null })).filter((x): x is { r: CountedRow; pts: number } => x.pts !== null);

  let aggregate: number | null = null;
  if (a.mode === 'sum' || a.mode === 'best') {
    let use = graded, short = graded.length < pool.length;
    if (a.mode === 'best') {
      const order = [...graded].sort((x, y) => (a.higherIsBetter ? y.pts - x.pts : x.pts - y.pts));
      const must = order.filter(x => a.compulsoryIds.includes(x.r.subjectId));
      use = [...must, ...order.filter(x => !must.includes(x)).slice(0, Math.max(0, a.count - must.length))];
      short = use.length < a.count || a.compulsoryIds.some(id => !must.some(x => x.r.subjectId === id));
    }
    if (use.length && !(short && a.incomplete === 'hide')) aggregate = use.reduce((n, x) => n + x.pts, 0);
  }

  let division: string | null = null;
  if (a.outcome === 'bands' && aggregate !== null) {
    division = (a.bands.find(b => aggregate! >= b.min && aggregate! <= b.max)?.label ?? a.otherwise) || null;
  } else if (a.outcome === 'qualify') {
    const sat = pool.filter(r => band(r));
    const passes = sat.filter(r => band(r)!.passes).length;
    if (sat.length) division = (sat.length < a.qualify.minSubjects ? a.qualify.short : passes >= a.qualify.minPasses ? a.qualify.yes : a.qualify.no) || null;
  }
  return { aggregate, division };
}

const LABEL_KEYS = new Set(['label', 'labelText', 'labelTextAr', 'header', 'headerAr', 'text', 'title', 'averageLabelText', 'total', 'percentage', 'average', 'aggregate', 'division', 'position']);
const norm = (s: string) => s.replace(/[:\s]+$/, '').trim().toLowerCase();

/** The design with the school's own words. Only whole labels change, never part of a sentence, and never data. */
export function applyTerms<T>(doc: T, terms: Record<string, string> | undefined): T {
  const map = new Map(Object.entries(terms ?? {}).map(([k, v]) => [norm(k), v]));
  if (!map.size) return doc;
  const walk = (v: unknown, key: string): unknown => {
    if (typeof v === 'string') {
      if (!LABEL_KEYS.has(key)) return v;
      const to = map.get(norm(v));
      return to === undefined ? v : to && /:\s*$/.test(v) ? `${to}:` : to;
    }
    if (Array.isArray(v)) return v.map(x => walk(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return walk(doc, '') as T;
}

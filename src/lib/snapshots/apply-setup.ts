/**
 * Puts a school's report setup to work while a report is being made: which
 * subjects each learner has, the final mark, the grade, the aggregate and the
 * learners each one is ranked against. Learners with no profile pass through
 * untouched. Pure.
 */
import type { ExamMark, RawResultRow } from './queries';
import type { ReportSnapshot, SnapshotClass, SnapshotStudent, RankingMode } from './types';
import { parseScore } from './normalizers';
import { rankStreams, rankStudents } from './ranker';
import { getContributingAssessmentResults } from './assessment';
import { bandFor, combineMarks, outcomeFor, profileFor, showsSubject, type Outcome, type ReportProfile, type ReportSetup, type ScaleBand } from '@/lib/reports/report-setup';

/** 'Mid Term' → 'mid_term'. Used in the design as {result.exam.mid_term.score}. */
export const examKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, '_').replace(/^_|_$/g, '') || 'exam';

export class SetupAtWork {
  private byLearner = new Map<string, ReportProfile | null>();
  constructor(private setup: ReportSetup, private scales: Record<number, ScaleBand[]>, private type: string, private resultTypeId: number | null) {}

  static none() { return new SetupAtWork({ version: 1, profiles: [], extras: { fees: false, attendance: false } }, {}, '', null); }

  of(classId: number, studentId: number): ReportProfile | null { return this.byLearner.get(`${classId}:${studentId}`) ?? null; }
  scale(p: ReportProfile | null): ScaleBand[] { return (p?.scoringModelId && this.scales[p.scoringModelId]) || []; }

  /** Rows as the profiles want them. `subjects` are those named in 'only these subjects' lists. */
  rows(rows: RawResultRow[], marks: ExamMark[], subjects: Partial<RawResultRow>[]): RawResultRow[] {
    for (const r of rows) {
      const k = `${r.class_id}:${r.student_id}`;
      if (!this.byLearner.has(k)) this.byLearner.set(k, profileFor(this.setup, { type: this.type, classId: r.class_id, streamId: r.stream_id, programId: r.program_id, curriculumId: r.curriculum_id, resultTypeId: this.resultTypeId }));
    }
    if (![...this.byLearner.values()].some(Boolean)) return rows;

    const exams = new Map<string, Map<number, number | null>>();
    for (const m of marks) {
      const k = `${m.classId}:${m.studentId}:${m.subjectId}`;
      if (!exams.has(k)) exams.set(k, new Map());
      const at = exams.get(k)!;
      if (at.get(m.resultTypeId) == null) at.set(m.resultTypeId, m.score);
    }
    const first = new Map<string, RawResultRow>(), has = new Set<string>(), out: RawResultRow[] = [];
    for (const r of rows) {
      const k = `${r.class_id}:${r.student_id}`, p = this.byLearner.get(k)!;
      if (!first.has(k)) first.set(k, r);
      if (!showsSubject(p, r.subject_id)) continue;
      has.add(`${k}:${r.subject_id}`);
      out.push(p ? this.graded(p, r, exams.get(`${k}:${r.subject_id}`)) : r);
    }
    // Subjects the school says a learner takes, with no mark entered: shown, never as zero.
    const blank = (r: RawResultRow, s: Partial<RawResultRow>): RawResultRow => ({
      ...r, ...s, result_id: 0, score: null, grade: null, remarks: '', created_at: null,
      teacher_initials: null, teacher_name: null, teachers_all: null, department_name: null, subject_group_name: null,
    });
    for (const [k, r] of first) {
      const p = this.byLearner.get(k);
      if (!p || p.subjects.mode !== 'only' || !p.missing.showUnentered) continue;
      for (const s of subjects) {
        if (!p.subjects.ids.includes(Number(s.subject_id)) || has.has(`${k}:${s.subject_id}`)) continue;
        out.push(this.graded(p, blank(r, s), exams.get(`${k}:${s.subject_id}`)));
      }
    }
    return out;
  }

  private graded(p: ReportProfile, r: RawResultRow, marks?: Map<number, number | null>): RawResultRow {
    const scale = this.scale(p);
    const score = p.combine.length ? combineMarks(p, marks ?? new Map()) : parseScore(r.score);
    const typed = (r.grade ?? '').trim();
    // A joined mark is a new mark, so a grade typed for one exam no longer fits it.
    const again = p.regrade || p.combine.length > 0 || !typed;
    return { ...r, score, grade: scale.length && again ? (bandFor(scale, score)?.code ?? '') : again && p.combine.length ? null : r.grade };
  }

  /** After CAFE has worked out a mark from its parts, the grade must follow it. */
  regradeClass(cls: SnapshotClass): void {
    for (const s of cls.students) {
      const p = this.of(cls.classId, s.studentDbId), scale = this.scale(p);
      if (!p?.regrade || !scale.length) continue;
      for (const r of s.results) if (r.components?.length) r.grade = bandFor(scale, r.score)?.code ?? '';
    }
  }

  /** null = no profile, or one that leaves the aggregate as DRAIS does it. */
  outcome(classId: number, stu: SnapshotStudent, subjects: SnapshotClass['subjects']): Outcome | null {
    const p = this.of(classId, stu.studentDbId);
    if (!p || p.aggregate.mode === 'default') return null;
    const core = new Set(getContributingAssessmentResults(stu.results, subjects).map(r => r.subjectId));
    return outcomeFor(p, this.scale(p), stu.results.map(r => ({ subjectId: r.subjectId, grade: r.grade ?? '', score: r.score, core: core.has(r.subjectId) })));
  }

  /** Learners are only placed against others under the same rules: totals of different subjects do not compare. */
  rank(classId: number, students: SnapshotStudent[], mode: RankingMode): void {
    const groups = new Map<string, SnapshotStudent[]>();
    for (const s of students) { const k = this.of(classId, s.studentDbId)?.id ?? ''; groups.set(k, [...(groups.get(k) ?? []), s]); }
    for (const g of groups.values()) { rankStudents(g, mode); rankStreams(g); }
    const order = [...groups.values()].flat();
    students.splice(0, students.length, ...order);
  }

  /** What to keep with the report so it prints the same for ever. */
  frozen(classes: SnapshotClass[]): ReportSnapshot['setup'] {
    const profiles: NonNullable<ReportSnapshot['setup']>['profiles'] = {}, learners: NonNullable<ReportSnapshot['setup']>['learners'] = {};
    for (const c of classes) for (const s of c.students) {
      const p = this.of(c.classId, s.studentDbId);
      if (!p) continue;
      const o = this.outcome(c.classId, s, c.subjects);
      learners[s.studentDbId] = { p: p.id, aggregate: o?.aggregate ?? null, division: o?.division ?? null };
      profiles[p.id] ??= {
        name: p.name, system: p.system, missing: p.missing.label, terms: p.terms, templateId: p.templateId, showPosition: p.showPosition, own: p.aggregate.mode !== 'default',
        scale: this.scale(p).map(({ code, label, min, max, points, descriptor }) => ({ code, label, min, max, points, descriptor })),
      };
    }
    return Object.keys(profiles).length ? { profiles, learners } : undefined;
  }
}

/** The term's other exams, for columns such as Mid Term next to End of Term. */
export function examsFor(classes: SnapshotClass[], marks: ExamMark[], ownType: number | null): ReportSnapshot['exams'] {
  const wanted = new Map<string, Set<number>>();
  for (const c of classes) for (const s of c.students) wanted.set(`${c.classId}:${s.studentDbId}`, new Set(s.results.map(r => Number(r.subjectId))));
  const out: NonNullable<ReportSnapshot['exams']> = {};
  let others = false;
  for (const m of marks) {
    if (!wanted.get(`${m.classId}:${m.studentId}`)?.has(m.subjectId)) continue;
    if (m.resultTypeId !== Number(ownType)) others = true;
    ((out[m.studentId] ??= {})[m.subjectId] ??= {})[examKey(m.name)] ??= { score: m.score, grade: m.grade };
  }
  return others ? out : undefined;
}

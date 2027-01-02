/**
 * Snapshot -> DRCEDataContext adapter.
 *
 * Pure function. Takes one student from a snapshot and shapes it for the
 * DRCE renderer (src/components/drce/DRCEDocumentRenderer.tsx) to consume
 * without any further computation.
 *
 * The midTermScore/endTermScore split that DRCE expects does not exist in
 * the snapshot (snapshots normalize a single score per subject), so we
 * route the snapshot's `score` to `endTermScore` and leave `midTermScore`
 * null. This matches the legacy reports-page behaviour for snapshots
 * generated against an "End of term" result type.
 */
import type {
  DRCEAssessmentData,
  DRCECommentsData,
  DRCEDataContext,
  DRCEMetaContext,
  DRCEResultRow,
  DRCEStudentData,
  DRCESubject,
  Language,
} from '@/lib/drce/schema';
import type { ReportSnapshot } from '../types';
import { displaySubjectComment } from '../grader';
import { computeAssessmentRawValues } from '@/lib/drce/assessmentUtils';
import { isNurseryClassName, gradeForScore, getNurseryOverallGrade } from '@/lib/reports/canonical-report-engine';
import { isReligiousEducationSubject } from '@/lib/theology-subject-classifier';
import { resolveSnapshotTeacherInitials } from '@/lib/snapshots/teacher-initials';
import { getContributingAssessmentResults } from '@/lib/snapshots/assessment';

function isIslamicReligiousEducationSubject(name?: string): boolean {
  return isReligiousEducationSubject(name);
}

/** '2027-02-03' → '3 February 2027'. '' when there is no date. */
function longDate(d: string | null | undefined, language: string): string {
  if (!d) return '';
  const t = new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
  return isNaN(t.getTime()) ? '' : t.toLocaleDateString(language === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export interface SchoolMetaForRender {
  schoolName:       string;
  schoolAddress?:   string;
  schoolContact?:   string;
  schoolEmail?:     string;
  centerNo?:        string;
  registrationNo?:  string;
  arabicName?:      string | null;
  arabicAddress?:   string | null;
  logoUrl?:         string | null;
  reportTitle?:     string;
}

export interface VerifyContext {
  /** Snapshot-level verification URL — used by the QR shape's default
   *  binding (`meta.verificationUrl`). Same URL for every student in a
   *  snapshot; signals "this snapshot is authentic". */
  snapshotUrl?: string;
  /** Per-student verification URL — overrides snapshotUrl when set, so
   *  per-learner QR codes encode a token that carries the studentDbId
   *  alongside the snapshotId. Resolves via `student.verificationUrl`. */
  studentUrl?: string;
}

export function snapshotToDRCEDataContext(
  snapshot: ReportSnapshot,
  classIdx: number,
  studentIdx: number,
  schoolMeta: SchoolMetaForRender,
  /**
   * Phase 3.1 — subject ids to drop from the student's `results` array.
   * Sourced from override layer (`hide_subject` overrides) via the
   * `__hiddenSubjectIds` hint left on the DRCEDocument by `applyOverrides`.
   * Snapshot data itself is NEVER mutated.
   */
  hiddenSubjectIds: readonly string[] = [],
  /**
   * Phase L1 — anti-forgery. When provided, the URLs are mirrored into
   * the data context so QR / barcode shapes bound to
   *   meta.verificationUrl
   *   student.verificationUrl
   * resolve to scannable proof-of-authenticity links.
   */
  verifyCtx: VerifyContext = {},
): DRCEDataContext {
  const cls = snapshot.classes[classIdx];
  if (!cls) throw new Error(`Class index ${classIdx} out of range`);
  const stu = cls.students[studentIdx];
  if (!stu) throw new Error(`Student index ${studentIdx} out of range`);

  const hidden = new Set(hiddenSubjectIds.map(String));

  const mine = snapshot.setup?.learners[stu.studentDbId];
  const rules = mine ? snapshot.setup!.profiles[mine.p] : undefined;
  const bandOf = new Map((rules?.scale ?? []).map(b => [b.code.trim().toUpperCase(), b]));
  const isNursery = isNurseryClassName(cls.className) && !rules?.scale.length;
  const subjects: DRCESubject[] = cls.subjects
    .filter(s => !hidden.has(String(s.id)))
    .map(s => ({
      id:          s.id,
      name:        s.displayName || s.name,
      totalMarks:  s.totalMarks,
      subjectType: isIslamicReligiousEducationSubject(s.name) ? 'primary' : s.subjectType,
      department:   s.department ?? '',
      subjectGroup: s.subjectGroup ?? '',
    }));

  // Only subjects this learner has are listed, so a class with two programmes prints each its own.
  const results: DRCEResultRow[] = stu.results
    .filter(r => !hidden.has(String(r.subjectId)))
    .map(r => {
    const subj = cls.subjects.find(s => s.id === r.subjectId);
    // CAFE Phase 2 — additive binding surface. Templates can read either:
    //   • `result.score` / `result.total` / `result.grade` (legacy, polyfilled)
    //   • `result.components` (array of per-component scores)
    //   • `result.component.<code>` (looked up by component code)
    //   • `result.competencyLevel` (highest gradeCode among components)
    // Legacy fields are populated for every result; new fields are populated
    // only when CAFE component data exists for this (student, subject).
    const components = r.components;
    const componentMap: Record<string, unknown> = {};
    let competencyLevel: string | null = null;
    if (components?.length) {
      for (const c of components) {
        componentMap[c.code] = {
          score:      c.score,
          valueText:  c.valueText,
          gradeCode:  c.gradeCode,
          weight:     c.weight,
          display:    c.displayScore,
        };
      }
      // Highest-rank grade among components becomes the competency level.
      // Convention: empty/undefined codes sort last; alphabetical fallback.
      const codes = components.map(c => c.gradeCode).filter((g): g is string => !!g).sort();
      competencyLevel = codes[0] ?? null;
    }
    const resolvedComment = displaySubjectComment(r.remarks, r.score, snapshot.meta.language);
    const derivedInitials = ((): string | undefined => {
      // Prefer explicit initials from the snapshot when present. When missing,
      // derive a fallback from teacherName / teachersAll so DRCE templates still
      // render a sensible initials placeholder. The rendered initials cell
      // remains editable in DRCE preview/editor mode via result.initials.
      if (r.initials && String(r.initials).trim()) return String(r.initials).trim();
      const normalized = resolveSnapshotTeacherInitials({
        teacherInitials: r.initials,
        teacherName: r.teacherName,
        teachersAll: r.teachersAll,
      });
      return normalized || undefined;
    })();

    const resolvedGrade = isNursery
      ? (r.score != null ? gradeForScore(r.score, true) : (r.grade ?? ''))
      : (r.grade ? String(r.grade).trim() : (r.score != null && !rules?.scale.length ? gradeForScore(r.score, false) : ''));
    const band = bandOf.get(resolvedGrade.toUpperCase());
    const exam = snapshot.exams?.[stu.studentDbId]?.[r.subjectId] ?? {};
    const mid = Object.entries(exam).find(([k]) => /^(mid|mot)(_|$)|mid_?term/.test(k))?.[1];

    return {
      // Identity of the row for inline edits (unchanged by display renames).
      subjectId:    r.subjectId,
      subjectName:  r.displaySubject || r.subjectName,
      midTermScore: mid?.score ?? null,
      endTermScore: r.score,
      total:        r.score,
      // Every exam of the term, and what the grade means.
      exam,
      gradeLabel:      band?.label ?? '',
      gradeDescriptor: band?.descriptor || band?.label || '',
      points:          band?.points ?? null,
      missing:         r.score === null,
      missingLabel:    rules?.missing ?? '',
      grade:        resolvedGrade,
      comment:      resolvedComment,
      initials:     derivedInitials ?? '',
      teacherName:  r.teacherName ?? '',
      // Phase 7 — allocation-derived bindings (empty string on legacy snapshots).
      primaryTeacher: r.teacherName ?? '',
      teachers:       r.teachersAll ?? r.teacherName ?? '',
      department:     subj?.department ?? '',
      subjectGroup:   subj?.subjectGroup ?? '',
      subjectComment: resolvedComment,
      subjectType:  subj?.subjectType ?? 'primary',
      subject: subj
        ? {
            id:          subj.id,
            name:        subj.displayName || subj.name,
            totalMarks:  subj.totalMarks,
            subjectType: subj.subjectType,
            department:   subj.department ?? '',
            subjectGroup: subj.subjectGroup ?? '',
          }
        : undefined,
      // CAFE bindings — empty/null when no component data for this result.
      components:       components ?? null,
      component:        componentMap,
      competencyLevel,
    } as DRCEResultRow & {
      components: typeof components | null;
      component:  Record<string, unknown>;
      competencyLevel: string | null;
    };
  });


  // P1 — custom field values surface as `student.custom.<code>` in DRCE
  // templates. Snapshot stores them at top-level keyed by studentDbId
  // (outside meta.dataHash). Empty object (rather than undefined) keeps
  // binding lookups safe when the school has no custom fields yet.
  const customForStudent = snapshot.customValues?.[stu.studentDbId] ?? {};

  // CAFE Phase 4 — surface framework metadata as `student.cafe.*` bindings.
  // Inferred from the presence of components on this student's results:
  // if any result has components, this learner was assessed under a CAFE
  // framework. The framework's name/mode aren't yet stored on the snapshot
  // itself, so we derive a sensible label from the snapshot config and the
  // observed component count. Phase 5 will persist the resolved framework
  // on the snapshot at generation time so this becomes authoritative.
  const hasCAFEData = stu.results.some(r => (r as { components?: unknown[] }).components?.length);
  const cafe = hasCAFEData
    ? {
        frameworkName: 'CAFE Framework',  // overwritten below if config.cafeFrameworkName set
        frameworkMode: snapshot.config?.rankingMode === 'none' ? 'descriptor' : 'mixed',
      }
    : null;
  const cfgCafe = (snapshot.config as unknown as { cafeFrameworkName?: string; cafeFrameworkMode?: string });
  if (cafe && cfgCafe?.cafeFrameworkName) cafe.frameworkName = cfgCafe.cafeFrameworkName;
  if (cafe && cfgCafe?.cafeFrameworkMode) cafe.frameworkMode = cfgCafe.cafeFrameworkMode;

  // CAFE Phase 5 — student-level generic skills + project portfolio.
  // Snapshot stores them at top-level keyed by studentDbId (outside the
  // dataHash window) so adding the data never invalidates historical hashes.
  const genericSkills = snapshot.genericSkills?.[stu.studentDbId] ?? [];
  const projects      = snapshot.projects?.[stu.studentDbId]      ?? [];

  // Batch 5 — when the report language is Arabic, the default name/class
  // bindings resolve to Arabic (English fallback) so existing templates render
  // Arabic without rebinding. Explicit *Ar / *En fields are also exposed for
  // templates that want a specific language regardless of report language.
  const isAr = snapshot.meta.language === 'ar';
  const fullNameAr = stu.nameAr || stu.name;
  const classNameAr = cls.classNameAr || cls.className;
  // Each learner's own stream; reports saved before it was kept fall back to the class one.
  const streamNameEn = stu.streamName ?? cls.stream;
  const streamNameAr = (stu.streamName !== undefined ? stu.streamNameAr : cls.streamAr) || streamNameEn;
  const student: DRCEStudentData & {
    cafe?:          { frameworkName: string; frameworkMode: string };
    genericSkills?: typeof genericSkills;
    projects?:      typeof projects;
    verificationUrl?: string;
    fees?:          Record<string, string | null>;
    feeNumbers?:    NonNullable<ReportSnapshot['fees']>[number] | Record<string, never>;
    attendance?:    NonNullable<ReportSnapshot['attendance']>[number] | Record<string, never>;
    total?:         number | null;
    average?:       number | null;
    programme?:     string;
    fullNameAr?:    string;
    fullNameEn?:    string;
    classNameAr?:   string;
  } = {
    fullName:    isAr ? fullNameAr : stu.name,
    fullNameAr,
    fullNameEn:  stu.name,
    firstName:   isAr ? (stu.firstNameAr || stu.firstName) : stu.firstName,
    lastName:    isAr ? (stu.lastNameAr || stu.lastName) : stu.lastName,
    gender:      stu.gender,
    className:   isAr ? classNameAr : cls.className,
    classNameAr,
    streamName:  isAr ? streamNameAr : streamNameEn,
    admissionNo: stu.admissionNumber || stu.id,
    photoUrl:    stu.photoUrl,
    // Ready to print, e.g. 450,000. The plain numbers stay in `feeNumbers` for conditions and sums.
    fees:        Object.fromEntries(Object.entries(snapshot.fees?.[stu.studentDbId] ?? {}).map(([k, v]) => [k, typeof v === 'number' ? v.toLocaleString('en-US') : v])),
    feeNumbers:  snapshot.fees?.[stu.studentDbId] ?? {},
    attendance:  snapshot.attendance?.[stu.studentDbId] ?? {},
    total:       stu.results.some(r => r.score !== null) ? stu.total : null,
    average:     stu.results.some(r => r.score !== null) ? Math.round(stu.average * 10) / 10 : null,
    programme:   rules?.name ?? '',
    dateOfBirth: null,
    custom:      customForStudent,
    ...(cafe ? { cafe } : {}),
    // Always expose the keys (empty array when no data) so template authors
    // don't see undefined; section components handle empty arrays gracefully.
    genericSkills,
    projects,
    // Phase L1 — per-learner verify URL. Falls back to snapshot-level
    // URL so a QR template authored before the per-student endpoint
    // existed still resolves to a valid (but coarser) verify link.
    ...(verifyCtx.studentUrl || verifyCtx.snapshotUrl
      ? { verificationUrl: verifyCtx.studentUrl || verifyCtx.snapshotUrl }
      : {}),
  };

  // Filter results to only principal/core/primary subjects for aggregates,
  // excluding IRE/Religious Education from the contributing set.
  const principalResults = getContributingAssessmentResults(results, cls.subjects);

  let assessment: DRCEAssessmentData;
  if (isNursery) {
    // Bug fix (2026-08-18): the DRCEResultRow objects built above never
    // carry a `score` field — they use `endTermScore`/`total` instead
    // (see the row shape a few dozen lines up: `midTermScore: null,
    // endTermScore: r.score, total: r.score`, no bare `score`). Reading
    // `r.score` here always hit `undefined ?? 0`, so gradeForScore(0,
    // true) returned 'E' for every subject regardless of how well the
    // learner actually did — this is the ACTUAL report-rendering path
    // (DRCEDocumentRenderer), not the /academics/reports page fixed
    // earlier the same day, which turned out not to be what real report
    // cards go through.
    const nurseryGrades = principalResults
      .map((r) => r.total ?? r.endTermScore)
      .filter((v): v is number => v !== null && v !== undefined)
      .map((v) => gradeForScore(Number(v), true));
    const nurseryOverallGrade = getNurseryOverallGrade(nurseryGrades);
    assessment = {
      classPosition:  stu.position || null,
      streamPosition: (stu.streamName !== undefined ? stu.streamPosition : stu.position) || null,
      aggregates:     null,
      division:       nurseryOverallGrade || null,
      totalStudents:  stu.totalInClass || null,
      position:       stu.totalInClass
        ? `${stu.position} / ${stu.totalInClass}`
        : (stu.position ? String(stu.position) : null),
    };
  } else {
    const computedAssessment = computeAssessmentRawValues(principalResults);
    assessment = {
      classPosition:  stu.position || null,
      streamPosition: (stu.streamName !== undefined ? stu.streamPosition : stu.position) || null,
      aggregates:     computedAssessment.aggregate,
      division:       computedAssessment.division,
      totalStudents:  stu.totalInClass || null,
      position:       stu.totalInClass
        ? `${stu.position} / ${stu.totalInClass}`
        : (stu.position ? String(stu.position) : null),
    };
  }

  if (rules?.own) Object.assign(assessment, { aggregates: mine!.aggregate, division: mine!.division, own: true });
  if (rules && !rules.showPosition) Object.assign(assessment, { classPosition: null, streamPosition: null, position: null });
  if (rules?.scale.length) Object.assign(assessment, { scale: rules.scale });

  const comments: DRCECommentsData = {
    classTeacher: stu.comments?.classTeacher ?? '',
    dos:          stu.comments?.dos ?? '',
    headTeacher:  stu.comments?.headTeacher ?? '',
  };

  const meta: DRCEMetaContext & { verificationUrl?: string; termEnds?: string; nextTermEnds?: string } = {
    schoolName:       schoolMeta.schoolName || snapshot.meta.schoolName,
    schoolAddress:    schoolMeta.schoolAddress    ?? '',
    schoolContact:    schoolMeta.schoolContact    ?? '',
    schoolEmail:      schoolMeta.schoolEmail      ?? '',
    centerNo:         schoolMeta.centerNo         ?? '',
    registrationNo:   schoolMeta.registrationNo   ?? '',
    arabicName:       schoolMeta.arabicName       ?? null,
    arabicAddress:    schoolMeta.arabicAddress    ?? null,
    logoUrl:          schoolMeta.logoUrl          ?? null,
    term:             snapshot.meta.termName,
    year:             snapshot.meta.yearName,
    reportTitle:      schoolMeta.reportTitle ?? `${snapshot.meta.type} report`,
    nextTermBegins:   snapshot.config?.nextTermBegins || longDate(snapshot.config?.calendar?.next_term_starts_at, snapshot.meta.language),
    termEnds:         longDate(snapshot.config?.calendar?.this_term_ends_at, snapshot.meta.language),
    nextTermEnds:     longDate(snapshot.config?.calendar?.next_term_ends_at, snapshot.meta.language),
    // Academic-calendar enrichment (Phase B wiring). Populated when the
    // snapshot was generated with calendar inference; undefined on legacy
    // snapshots — computed fields fall back to nextTermBegins above.
    calendar:         snapshot.config.calendar,
    // Phase L1 — snapshot-level verify URL. Resolves the QR shape's
    // default binding `meta.verificationUrl`.
    ...(verifyCtx.snapshotUrl ? { verificationUrl: verifyCtx.snapshotUrl } : {}),
  };

  const language: Language = snapshot.meta.language;

  return { student, results, subjects, assessment, comments, meta, language } as unknown as DRCEDataContext;
}

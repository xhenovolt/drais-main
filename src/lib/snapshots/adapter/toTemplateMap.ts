/**
 * Snapshot -> emergency-template placeholder map.
 *
 * Pure function. Produces a flat string map and the `<tr>` rows for the
 * `{{#subjects}}…{{/subjects}}` block, mirroring the per-student loop in
 * src/app/academics/secular-emergency-reports/route.ts:109-167 and
 * src/app/academics/theology-emergency-reports/route.ts:139-198.
 *
 * Accepts a snapshot and indexes — caller is responsible for clamping.
 */
import type { ReportSnapshot } from '../types';
import { toArabicNumerals } from '../normalizers';
import { displaySubjectComment } from '../grader';
import { computeAssessmentValues } from '@/lib/drce/assessmentUtils';
import { getContributingAssessmentResults } from '@/lib/snapshots/assessment';
import { isNurseryClassName, gradeForScore, getNurseryOverallGrade } from '@/lib/reports/canonical-report-engine';

export interface TemplateRenderInput {
  snapshot:   ReportSnapshot;
  classIdx:   number;
  studentIdx: number;
  editMode?:  boolean;
  aggregateConfig?: import('@/lib/drce/schema').DRCEAggregateConfig;
}

export interface TemplateRenderOutput {
  /** Map of {{key}} -> string (no braces in keys). */
  placeholders: Record<string, string>;
  /** Pre-rendered <tr>…</tr> rows replacing {{#subjects}}…{{/subjects}}. */
  subjectsHtml: string;
}

const escapeHtml = (s: string): string =>
  String(s).replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch] as string);

export function snapshotToTemplateMap(input: TemplateRenderInput): TemplateRenderOutput {
  const { snapshot, classIdx, studentIdx } = input;
  const cls = snapshot.classes[classIdx];
  if (!cls) throw new Error(`Class index ${classIdx} out of range`);
  const stu = cls.students[studentIdx];
  if (!stu) throw new Error(`Student index ${studentIdx} out of range`);

  const isArabic = snapshot.meta.numerals === 'arabic';

  // Subjects table rows
  let subjectsHtml = '';
  const isNursery = isNurseryClassName(cls.className);

  for (let rowIndex = 0; rowIndex < stu.results.length; rowIndex += 1) {
    const r = stu.results[rowIndex];
    const score = r.displayScore || '—';
    const grade = isNursery ? (r.score == null ? '' : gradeForScore(r.score, true)) : (r.grade || '');
    const initials = r.initials || '';
    const editableComments = input.editMode === true;
    const commentText = displaySubjectComment(r.remarks, r.score, snapshot.meta.language);
    const remarksCell = editableComments
      ? `<td class="comment-cell" data-editable-field="remarks" data-row-index="${rowIndex}" contenteditable="true">${escapeHtml(commentText)}</td>`
      : `<td class="comment-cell">${escapeHtml(commentText)}</td>`;
    const initialsCell = editableComments
      ? `<td class="initials initials-subject-${r.subjectId}" data-editable-field="initials" data-row-index="${rowIndex}" data-subject-id="${r.subjectId}" contenteditable="true">${escapeHtml(initials)}</td>`
      : `<td class="initials initials-subject-${r.subjectId}" data-subject-id="${r.subjectId}">${escapeHtml(initials)}</td>`;
    subjectsHtml +=
      `<tr data-row-index="${rowIndex}">` +
      `<td>${escapeHtml(r.displaySubject)}</td>` +
      `<td>${escapeHtml(score)}</td>` +
      `<td>${escapeHtml(score)}</td>` +
      `<td style="color:blue">${escapeHtml(grade)}</td>` +
      remarksCell +
      initialsCell +
      `</tr>`;
  }

  const contributingResults = getContributingAssessmentResults(stu.results, cls.subjects);
  const assessment = isNursery
    ? {
        aggregates: null,
        division:   getNurseryOverallGrade(
          contributingResults.filter((r) => r.score != null).map((r) => gradeForScore(r.score as number, true)),
        ) || null,
      }
    : computeAssessmentValues(contributingResults, input.aggregateConfig, snapshot.meta.language);

  const aggregates = isNursery
    ? ''
    : assessment.aggregates ?? '-';
  const division = assessment.division ?? (snapshot.meta.language === 'ar' ? toArabicNumerals('-') : '-');

  // Pull tenant branding from the frozen snapshot meta, with safe fallbacks
  // for v1 snapshots that predate the `branding` block.
  const b = snapshot.meta.branding;
  const brand = {
    schoolName:           b?.schoolName           ?? snapshot.meta.schoolName ?? '',
    legalName:            b?.legalName            ?? '',
    motto:                b?.motto                ?? '',
    address:              b?.address              ?? '',
    poBox:                b?.poBox                ?? '',
    district:             b?.district             ?? '',
    region:               b?.region               ?? '',
    country:              b?.country              ?? '',
    phone:                b?.phone                ?? '',
    email:                b?.email                ?? '',
    website:              b?.website              ?? '',
    principalName:        b?.principalName        ?? '',
    principalPhone:       b?.principalPhone       ?? '',
    registrationNumber:   b?.registrationNumber   ?? '',
    centerNo:             b?.centerNo             ?? '',
    logoUrl:              b?.logoUrl              ?? '',
    arabicName:           b?.arabicName           ?? '',
    arabicAddress:        b?.arabicAddress        ?? '',
    arabicMotto:          b?.arabicMotto          ?? '',
    arabicPhone:          b?.arabicPhone          ?? '',
    arabicCenterNo:       b?.arabicCenterNo       ?? '',
    arabicRegistrationNo: b?.arabicRegistrationNo ?? '',
    arabicPoBox:          b?.arabicPoBox          ?? '',
  };

  const commentEditable = input.editMode === true;
  const classTeacherComment = escapeHtml(stu.comments?.classTeacher || '');
  const dosComment = escapeHtml(stu.comments?.dos || '');
  const headTeacherComment = escapeHtml(stu.comments?.headTeacher || '');

  // Batch 5 — Arabic reports show Arabic name/class (English fallback). The
  // language is the snapshot's own, so legacy English reports are unaffected.
  const studentName = isArabic ? (stu.nameAr || stu.name) : stu.name;
  const className   = isArabic ? (cls.classNameAr || cls.className) : cls.className;
  const ownStream   = stu.streamName ?? cls.stream;
  const streamName  = isArabic ? ((stu.streamName !== undefined ? stu.streamNameAr : cls.streamAr) || ownStream) : ownStream;
  const streamPosition = stu.streamName !== undefined ? stu.streamPosition : stu.position;
  const streamTotal    = stu.streamName !== undefined ? stu.streamTotal : stu.totalInClass;

  const placeholders: Record<string, string> = {
    student_no:               escapeHtml(stu.id || ''),
    student_name:             escapeHtml(studentName || ''),
    gender:                   escapeHtml(stu.gender || 'N/A'),
    class_name:               escapeHtml(className || ''),
    stream_name:              escapeHtml(streamName || ''),
    school_name:              escapeHtml(brand.schoolName),
    school_legal_name:        escapeHtml(brand.legalName || brand.schoolName),
    school_motto:             escapeHtml(brand.motto),
    school_address:           escapeHtml(brand.address),
    school_po_box:            escapeHtml(brand.poBox),
    school_district:          escapeHtml(brand.district),
    school_region:            escapeHtml(brand.region),
    school_country:           escapeHtml(brand.country),
    school_phone:             escapeHtml(brand.phone),
    school_email:             escapeHtml(brand.email),
    school_website:           escapeHtml(brand.website),
    school_principal:         escapeHtml(brand.principalName),
    school_principal_phone:   escapeHtml(brand.principalPhone),
    school_registration_no:   escapeHtml(brand.registrationNumber),
    school_center_no:         escapeHtml(brand.centerNo),
    school_logo_url:          escapeHtml(brand.logoUrl || '/placeholder-logo.png'),
    // Arabic mirrors fall back to the primary fields when unset so theology
    // reports still render at schools that have not filled in Arabic
    // metadata yet.
    school_name_ar:           escapeHtml(brand.arabicName    || brand.schoolName),
    school_address_ar:        escapeHtml(brand.arabicAddress || brand.address),
    school_motto_ar:          escapeHtml(brand.arabicMotto   || brand.motto),
    school_phone_ar:          escapeHtml(brand.arabicPhone   || brand.phone),
    school_center_no_ar:      escapeHtml(brand.arabicCenterNo|| brand.centerNo),
    school_registration_no_ar:escapeHtml(brand.arabicRegistrationNo || brand.registrationNumber),
    school_po_box_ar:         escapeHtml(brand.arabicPoBox   || brand.poBox),
    term_name:                escapeHtml(snapshot.meta.termName || ''),
    year_name:                escapeHtml(snapshot.meta.yearName || ''),
    result_type:              escapeHtml(snapshot.meta.resultTypeName || ''),
    total_marks:              escapeHtml(stu.displayTotal || '0'),
    average_marks:            escapeHtml(stu.displayAverage || '0'),
    class_position:           escapeHtml(isArabic
      ? toArabicNumerals(stu.position || 0)
      : String(stu.position || '')),
    class_total:              escapeHtml(isArabic
      ? toArabicNumerals(stu.totalInClass || 0)
      : String(stu.totalInClass || '')),
    stream_position:          escapeHtml(isArabic
      ? toArabicNumerals(streamPosition || 0)
      : String(streamPosition || '')),
    stream_total:              escapeHtml(isArabic
      ? toArabicNumerals(streamTotal || 0)
      : String(streamTotal || '')),
    aggregates,
    division,
    class_teacher_comment:     commentEditable
      ? `<span class="editable-comment" data-editable-field="classTeacher" contenteditable="true">${classTeacherComment}</span>`
      : classTeacherComment,
    dos_comment:              commentEditable
      ? `<span class="editable-comment" data-editable-field="dos" contenteditable="true">${dosComment}</span>`
      : dosComment,
    headteacher_comment:      commentEditable
      ? `<span class="editable-comment" data-editable-field="headTeacher" contenteditable="true">${headTeacherComment}</span>`
      : headTeacherComment,
    next_term_date:           escapeHtml(snapshot.config.nextTermBegins || ''),
    photo_url:                escapeHtml(stu.photoUrl || '/placeholder-student.png'),
    admission_number:         escapeHtml(stu.admissionNumber || ''),
  };

  return { placeholders, subjectsHtml };
}

/**
 * Single-purpose SQL queries for snapshot generation.
 *
 * Each query is school-scoped and parameterized. The generator runs these
 * once at snapshot time; rendering paths never call them.
 *
 * Joins mirror src/app/api/reports/list/route.ts so the snapshot is at
 * parity with what the legacy page produces, but pre-grouped and pre-sorted
 * so generation is deterministic.
 */
import { query } from '@/lib/db';
import { isReligiousEducationSubject } from '@/lib/theology-subject-classifier';
import type { SnapshotType } from './types';

export interface ClassRow {
  classId:   number;
  className: string;
}

export interface SchoolRow {
  schoolId:             number;
  schoolName:           string;
  legalName:            string;
  shortCode:            string;
  motto:                string;
  address:              string;
  poBox:                string;
  district:             string;
  region:               string;
  country:              string;
  phone:                string;
  email:                string;
  website:              string;
  principalName:        string;
  principalPhone:       string;
  registrationNumber:   string;
  centerNo:             string;
  logoUrl:              string;
  schoolType:           string;
  arabicName:           string;
  arabicAddress:        string;
  arabicMotto:          string;
  arabicPhone:          string;
  arabicCenterNo:       string;
  arabicRegistrationNo: string;
  arabicPoBox:          string;
}

export interface TermRow {
  termId:     number;
  termName:   string;
  yearId:     number;
  yearName:   string;
}

export interface ResultTypeRow {
  resultTypeId:   number;
  resultTypeName: string;
}

export interface RawResultRow {
  result_id:        number;
  student_id:       number;
  class_id:         number;
  class_name:       string;
  class_name_ar:    string | null;
  subject_id:       number;
  subject_name:     string;
  subject_name_ar:  string | null;
  subject_type:     string | null;
  academic_type:    string | null;
  score:            string | number | null;
  grade:            string | null;
  remarks:          string | null;
  teacher_initials: string | null;
  teacher_name:     string | null;
  teachers_all:     string | null;
  department_name:  string | null;
  subject_group_name: string | null;
  created_at:       string | null;

  admission_no:     string | null;
  first_name:       string | null;
  last_name:        string | null;
  other_name:       string | null;
  first_name_ar:    string | null;
  last_name_ar:     string | null;
  other_name_ar:    string | null;
  full_name_ar:     string | null;
  gender:           string | null;
  photo_url:        string | null;
  stream_id:        number | null;
  stream_name:      string | null;
  stream_name_ar:   string | null;
  program_id:       number | null;
  curriculum_id:    number | null;
}

/**
 * Fetch the full school branding row. The snapshot generator freezes every
 * field into `meta.branding`, so once a snapshot exists nothing in the
 * `schools` table can leak into its rendered output.
 */
export async function fetchSchool(schoolId: number): Promise<SchoolRow | null> {
  const rows = (await query(
    `SELECT id, name, legal_name, short_code, motto, address, po_box,
            district, region, country, phone, email, website,
            principal_name, principal_phone, registration_number,
            center_no, logo_url, school_type,
            arabic_name, arabic_address, arabic_motto, arabic_phone,
            arabic_center_no, arabic_registration_no, arabic_po_box
       FROM schools
      WHERE id = ?
      LIMIT 1`,
    [schoolId],
  )) as Array<Record<string, string | number | null>>;
  if (!rows.length) return null;
  const r = rows[0];
  const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  return {
    schoolId:             Number(r.id),
    schoolName:           s(r.name),
    legalName:            s(r.legal_name),
    shortCode:            s(r.short_code),
    motto:                s(r.motto),
    address:              s(r.address),
    poBox:                s(r.po_box),
    district:             s(r.district),
    region:               s(r.region),
    country:              s(r.country),
    phone:                s(r.phone),
    email:                s(r.email),
    website:              s(r.website),
    principalName:        s(r.principal_name),
    principalPhone:       s(r.principal_phone),
    registrationNumber:   s(r.registration_number),
    centerNo:             s(r.center_no),
    logoUrl:              s(r.logo_url),
    schoolType:           s(r.school_type),
    arabicName:           s(r.arabic_name),
    arabicAddress:        s(r.arabic_address),
    arabicMotto:          s(r.arabic_motto),
    arabicPhone:          s(r.arabic_phone),
    arabicCenterNo:       s(r.arabic_center_no),
    arabicRegistrationNo: s(r.arabic_registration_no),
    arabicPoBox:          s(r.arabic_po_box),
  };
}

/** Fetch term + year metadata. */
export async function fetchTerm(termId: number): Promise<TermRow | null> {
  const rows = (await query(
    `SELECT t.id AS term_id, t.name AS term_name,
            ay.id AS year_id, ay.name AS year_name
       FROM terms t
       LEFT JOIN academic_years ay ON ay.id = t.academic_year_id
      WHERE t.id = ?
      LIMIT 1`,
    [termId],
  )) as Array<{ term_id: number; term_name: string; year_id: number | null; year_name: string | null }>;
  if (!rows.length) return null;
  return {
    termId:   rows[0].term_id,
    termName: rows[0].term_name,
    yearId:   rows[0].year_id ?? 0,
    yearName: rows[0].year_name ?? '',
  };
}

export async function fetchResultType(resultTypeId: number): Promise<ResultTypeRow | null> {
  const rows = (await query(
    `SELECT id AS result_type_id, name AS result_type_name
       FROM result_types
      WHERE id = ?
      LIMIT 1`,
    [resultTypeId],
  )) as Array<{ result_type_id: number; result_type_name: string }>;
  if (!rows.length) return null;
  return { resultTypeId: rows[0].result_type_id, resultTypeName: rows[0].result_type_name };
}

/**
 * Pull every result row for the snapshot in a single query.
 * Returned rows are sorted deterministically by (class_id, student_id, subject_id).
 *
 * The `type` filter applies the same heuristic as
 * src/app/academics/reports/page.tsx:1310-1320 so secular/theology snapshots
 * mirror the legacy curriculum filter exactly.
 */
export async function fetchResultsForGeneration(args: {
  schoolId:     number;
  termId:       number;
  yearId:       number;
  resultTypeId: number | null;
  type:         SnapshotType;
  classIds?:    number[];
}): Promise<RawResultRow[]> {
  const { schoolId, termId, yearId, resultTypeId, type, classIds } = args;
  const where: string[] = ['s.school_id = ?', 'cr.term_id = ?', 'cr.deleted_at IS NULL'];
  const params: any[] = [schoolId, termId];

  if (resultTypeId !== null) {
    where.push('cr.result_type_id = ?');
    params.push(resultTypeId);
  }
  if (yearId) {
    where.push('(cr.academic_year_id = ? OR t.academic_year_id = ?)');
    params.push(yearId, yearId);
  }
  if (classIds && classIds.length) {
    const placeholders = classIds.map(() => '?').join(',');
    where.push(`cr.class_id IN (${placeholders})`);
    params.push(...classIds);
  }

  const rows = (await query(
    `SELECT
        cr.id              AS result_id,
        cr.student_id      AS student_id,
        cr.class_id        AS class_id,
        c.name             AS class_name,
        c.name_ar          AS class_name_ar,
        sub.id             AS subject_id,
        sub.name           AS subject_name,
        COALESCE(sub.name_ar, '') AS subject_name_ar,
        sub.subject_type   AS subject_type,
        sub.academic_type  AS academic_type,
        cr.score           AS score,
        cr.grade           AS grade,
        cr.remarks         AS remarks,
        cr.created_at      AS created_at,
        s.admission_no     AS admission_no,
        p.first_name       AS first_name,
        p.last_name        AS last_name,
        p.other_name       AS other_name,
        p.first_name_ar    AS first_name_ar,
        p.last_name_ar     AS last_name_ar,
        p.other_name_ar    AS other_name_ar,
        p.full_name_ar     AS full_name_ar,
        p.gender           AS gender,
        p.photo_url        AS photo_url,
        -- Time-filter allocation by the RESULT'S OWN term, not by
        -- CURRENT_TIMESTAMP: a snapshot generated today for a term that ended
        -- months ago must still pick the teacher allocated back then, not
        -- whoever holds the slot now. That intent is unchanged.
        --
        -- ANCHORED ON end_date, NOT start_date. Anchoring on the term's START
        -- meant any allocation made after day one was invisible, and schools
        -- routinely finalise allocations in week two or three. Measured at
        -- ALBAYAN, TERM II (01 Jun – 22 Aug):
        --
        --   ENGLISH  W.A  allocated 22 Jun  -> report showed BLANK
        --   ICT      M.N  allocated 21 Jul  -> report showed BLANK
        --   SCIENCE  K.F  allocated 21 Jul  -> report showed "F.S",
        --                                      a SUPERSEDED teacher's initials
        --
        -- The last case is the serious one: not a missing value but a wrong
        -- one, crediting a teacher who no longer taught the subject, on a
        -- document that goes home to parents.
        --
        -- end_date keeps the historical guarantee (a finished term's end is in
        -- the past, so today's reallocation is still excluded) while covering
        -- the whole term. It is also DETERMINISTIC — unlike CURRENT_TIMESTAMP,
        -- regenerating a snapshot yields the same initials every time. All 17
        -- terms in production have an end_date; start_date is the fallback.
        (
          SELECT CONCAT_WS(' ', tp.first_name, tp.last_name)
            FROM class_subjects cs2
            LEFT JOIN staff ts ON ts.id = cs2.teacher_id
            LEFT JOIN people tp ON tp.id = ts.person_id
           WHERE cs2.class_id  = cr.class_id
             AND cs2.subject_id = cr.subject_id
             AND (cs2.valid_from IS NULL OR cs2.valid_from <= COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
             AND (cs2.valid_to   IS NULL OR cs2.valid_to   >  COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
           ORDER BY cs2.valid_from DESC, cs2.id DESC LIMIT 1
        )                  AS teacher_name,
        (
          -- All report-visible teachers for this subject/class at the snapshot's
          -- term, primary first, joined by ' / ' (e.g. "A.N / S.K"). Deterministic
          -- ordering keeps re-generated snapshots byte-identical.
          SELECT GROUP_CONCAT(
                   COALESCE(
                     NULLIF(TRIM(cs2.custom_initials), ''),
                     NULLIF(CONCAT(COALESCE(LEFT(tp.first_name, 1), ''), COALESCE(LEFT(tp.last_name, 1), '')), '')
                   )
                   ORDER BY (cs2.allocation_role = 'primary_teacher') DESC, cs2.id ASC
                   SEPARATOR ' / '
                 )
            FROM class_subjects cs2
            LEFT JOIN staff ts ON ts.id = cs2.teacher_id
            LEFT JOIN people tp ON tp.id = ts.person_id
           WHERE cs2.class_id  = cr.class_id
             AND cs2.subject_id = cr.subject_id
             AND COALESCE(cs2.display_on_report, 1) = 1
             AND (cs2.status IS NULL OR cs2.status = 'active')
             AND (cs2.valid_from IS NULL OR cs2.valid_from <= COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
             AND (cs2.valid_to   IS NULL OR cs2.valid_to   >  COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
        )                  AS teacher_initials,
        (
          -- All report-visible teacher NAMES for this subject/class, primary
          -- first (e.g. "Aisha Noor / Sara Kato"). Same filters/ordering as the
          -- initials aggregate so the two stay consistent on the report card.
          SELECT GROUP_CONCAT(
                   NULLIF(CONCAT_WS(' ', tp.first_name, tp.last_name), '')
                   ORDER BY (cs2.allocation_role = 'primary_teacher') DESC, cs2.id ASC
                   SEPARATOR ' / '
                 )
            FROM class_subjects cs2
            LEFT JOIN staff ts ON ts.id = cs2.teacher_id
            LEFT JOIN people tp ON tp.id = ts.person_id
           WHERE cs2.class_id  = cr.class_id
             AND cs2.subject_id = cr.subject_id
             AND COALESCE(cs2.display_on_report, 1) = 1
             AND (cs2.status IS NULL OR cs2.status = 'active')
             AND (cs2.valid_from IS NULL OR cs2.valid_from <= COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
             AND (cs2.valid_to   IS NULL OR cs2.valid_to   >  COALESCE(t.end_date, t.start_date, CURRENT_TIMESTAMP))
        )                  AS teachers_all,
        dep.name           AS department_name,
        sg.name            AS subject_group_name
       FROM class_results cr
       JOIN students s ON s.id = cr.student_id
       JOIN people   p ON p.id = s.person_id
       JOIN classes  c ON c.id = cr.class_id
       JOIN subjects sub ON sub.id = cr.subject_id
       LEFT JOIN departments    dep ON dep.id = sub.department_id
       LEFT JOIN subject_groups sg  ON sg.id  = sub.subject_group_id
       LEFT JOIN terms t ON t.id = cr.term_id
      WHERE ${where.join(' AND ')}
      ORDER BY cr.class_id ASC, cr.student_id ASC, cr.subject_id ASC, cr.id ASC`,
    params,
  )) as RawResultRow[];

  const places = await fetchPlaces(rows, schoolId, termId, yearId);
  for (const r of rows) {
    const p = places.get(`${r.student_id}:${r.class_id}`);
    r.stream_id = p?.stream_id ?? null;
    r.stream_name = p?.stream_name ?? null;
    r.stream_name_ar = p?.stream_name_ar ?? null;
    r.program_id = p?.program_id ?? null;
    r.curriculum_id = p?.curriculum_id ?? null;
  }

  if (type === 'mixed') return rows;
  return rows.filter(r => matchesCurriculum(r, type));
}

interface Place { student_id: number; class_id: number; term_id: number | null; academic_year_id: number | null; status: string | null; id: number; stream_id: number | null; stream_name: string | null; stream_name_ar: string | null; program_id: number | null; curriculum_id: number | null }

/**
 * Each learner's stream and programme in the class they were examined in.
 * A learner can have several enrolments in one class: the one for this term
 * wins, then this year, then an active one, then the newest.
 */
async function fetchPlaces(rows: RawResultRow[], schoolId: number, termId: number, yearId: number): Promise<Map<string, Place>> {
  const out = new Map<string, Place>();
  const classIds = [...new Set(rows.map(r => r.class_id))];
  if (!classIds.length) return out;
  const found = (await query(
    `SELECT e.id, e.student_id, e.class_id, e.term_id, e.academic_year_id, e.status, e.stream_id,
            st.name AS stream_name, st.name_ar AS stream_name_ar,
            COALESCE(e.program_id, c.program_id) AS program_id,
            COALESCE(e.curriculum_id, c.curriculum_id) AS curriculum_id
       FROM enrollments e
       JOIN students s ON s.id = e.student_id AND s.school_id = ?
       JOIN classes  c ON c.id = e.class_id
       LEFT JOIN streams st ON st.id = e.stream_id
      WHERE e.class_id IN (${classIds.map(() => '?').join(',')}) AND e.deleted_at IS NULL`,
    [schoolId, ...classIds],
  )) as Place[];
  const weight = (p: Place) => (Number(p.term_id) === termId ? 4 : 0) + (Number(p.academic_year_id) === yearId ? 2 : 0) + (p.status === 'active' ? 1 : 0);
  for (const p of found) {
    const key = `${p.student_id}:${p.class_id}`;
    const old = out.get(key);
    if (!old || weight(p) > weight(old) || (weight(p) === weight(old) && Number(p.id) > Number(old.id))) out.set(key, p);
  }
  return out;
}

/**
 * Curriculum heuristic mirroring the legacy filter at
 * src/app/academics/reports/page.tsx:1310-1320.
 *
 * UPDATED: Now primarily relies on explicit subject_type field.
 * Name-based detection is minimal to avoid false positives on secular
 * subjects with Islamic-sounding names (e.g., "Islamic Religious Education"
 * taught in secular contexts).
 */
export function matchesCurriculum(r: RawResultRow, type: SnapshotType): boolean {
  const at = (r.academic_type || '').toLowerCase();
  const st = (r.subject_type || '').toLowerCase();
  const name = (r.subject_name || '').toLowerCase();
  const isIRE = isReligiousEducationSubject(r.subject_name);

  // Prefer explicit academic_type for curriculum classification.
  const isAcademicTheology = at === 'theology';
  const isExplicitTheology = isAcademicTheology || st === 'theology' || st === 'tahfiz';

  // Name-based detection only for pure Quranic/Arabic subjects (minimal false positives)
  const isPureQuranic =
    /[؀-ۿ]/.test(r.subject_name || '') ||
    /[؀-ۿ]/.test(r.subject_name_ar || '') ||
    name.includes('quran') || name.includes('qur\'an') || name.includes('hafiz');

  const isTheology = isExplicitTheology || isPureQuranic;

  if (type === 'theology') {
    if (isIRE) return false;
    return isTheology;
  }
  if (type === 'secular') {
    if (isIRE) return true;
    return !isExplicitTheology; // Allow secular Islamic subjects when academic_type is not theology
  }
  return true; // mixed type includes everything
}

export interface ExamMark { studentId: number; classId: number; subjectId: number; resultTypeId: number; name: string; score: number | null; grade: string }

/** Marks of every exam of the term for these classes, so a report can show or join them. */
export async function fetchExamMarks(args: { schoolId: number; termId: number; yearId: number; classIds: number[] }): Promise<ExamMark[]> {
  if (!args.classIds.length) return [];
  const rows = (await query(
    `SELECT cr.student_id, cr.class_id, cr.subject_id, cr.result_type_id, rt.name, cr.score, cr.grade
       FROM class_results cr
       JOIN students s ON s.id = cr.student_id AND s.school_id = ?
       JOIN result_types rt ON rt.id = cr.result_type_id
       LEFT JOIN terms t ON t.id = cr.term_id
      WHERE cr.term_id = ? AND cr.deleted_at IS NULL
        AND (? = 0 OR cr.academic_year_id = ? OR t.academic_year_id = ?)
        AND cr.class_id IN (${args.classIds.map(() => '?').join(',')})
      ORDER BY cr.student_id, cr.subject_id, cr.result_type_id, cr.id`,
    [args.schoolId, args.termId, args.yearId, args.yearId, args.yearId, ...args.classIds],
  )) as Record<string, unknown>[];
  return rows.map(r => ({
    studentId: Number(r.student_id), classId: Number(r.class_id), subjectId: Number(r.subject_id), resultTypeId: Number(r.result_type_id),
    name: String(r.name ?? ''), score: r.score === null || r.score === '' ? null : Number(r.score), grade: String(r.grade ?? ''),
  }));
}

/** What a report needs to show a subject nobody has entered marks for yet. */
export async function fetchSubjects(schoolId: number, ids: number[]): Promise<Pick<RawResultRow, 'subject_id' | 'subject_name' | 'subject_name_ar' | 'subject_type' | 'academic_type'>[]> {
  if (!ids.length) return [];
  return (await query(
    `SELECT id AS subject_id, name AS subject_name, COALESCE(name_ar,'') AS subject_name_ar, subject_type, academic_type
       FROM subjects WHERE id IN (${ids.map(() => '?').join(',')}) AND (school_id = ? OR school_id IS NULL)`, [...ids, schoolId],
  )) as never;
}

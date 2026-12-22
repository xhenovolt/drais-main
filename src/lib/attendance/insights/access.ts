/**
 * Whose attendance a signed-in user may see. Everything is limited to the session's own school.
 *
 *   admin / director of studies        every class
 *   a teacher, or anyone with classes  only their own classes
 *   other holders of attendance.view   class counts for the school (already visible on /attendance)
 */
import { query } from '@/lib/db';
import { canAny, type GateSession } from '@/lib/rbac/fallback';
import { userHasRole } from '@/lib/rbac';

/** Classes a staff member is class teacher of, or currently teaches a subject in. */
export async function classesOfStaff(schoolId: number, staffId: number | null): Promise<number[]> {
  if (!staffId) return [];
  const rows = (await query(
    `SELECT c.id FROM classes c
      WHERE c.school_id = ? AND c.deleted_at IS NULL
        AND (c.head_teacher_id = ?
          OR EXISTS (SELECT 1 FROM class_teachers ct WHERE ct.class_id = c.id AND ct.school_id = c.school_id
                       AND ct.staff_id = ? AND ct.valid_until IS NULL)
          OR EXISTS (SELECT 1 FROM class_subjects cs WHERE cs.class_id = c.id
                       AND cs.teacher_id = ? AND cs.valid_to IS NULL))`,
    [schoolId, staffId, staffId, staffId],
  )) as Array<{ id: number }>;
  return rows.map((r) => Number(r.id));
}

export type ClassScope = { allowed: false } | {
  allowed: true; classIds?: number[];
  /** may see named people (within classIds when set), not only counts */
  individuals: boolean;
};

export async function classScopeFor(s: GateSession, staffId: number | null): Promise<ClassScope> {
  if (await canAny(s, ['attendance.lessons.configure'], ['admin', 'director_of_studies'])) return { allowed: true, individuals: true };
  if (!(await canAny(s, ['attendance.view', 'attendance.record.view']))) return { allowed: false };
  const own = await classesOfStaff(s.schoolId, staffId);
  if (own.length || (await userHasRole(s.userId, s.schoolId, 'teacher'))) return { allowed: true, classIds: own, individuals: true };
  return { allowed: true, individuals: false };
}

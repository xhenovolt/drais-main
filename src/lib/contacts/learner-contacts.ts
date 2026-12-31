/**
 * Parents, guardians and next of kin given when a learner is admitted.
 *
 * Each one is a person of their own: the name and phone live on `people`, the
 * contact points at that person, and the learner is linked to the contact.
 * Admission used to point the contact at the learner's own person, so the names
 * and phones were lost and editing the "guardian" would have renamed the learner.
 * `ownContactPerson` keeps such older rows safe to edit.
 */
import { normalizePhone, normalizeIdentity } from './import';

export interface PlannedContact {
  contactType: string;
  relationship: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  occupation: string | null;
  aliveStatus: string | null;
  dateOfDeath: string | null;
  isPrimary: boolean;
}

const LABELS: Record<string, string> = { mother: 'Mother', father: 'Father', guardian: 'Guardian', next_of_kin: 'Next of kin' };
const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : '');

/**
 * PURE. What to save for the form's contacts: names split, the same person
 * entered twice (a guardian who is also next of kin) merged, and one primary
 * contact chosen, which is the person the school calls first.
 */
export function planLearnerContacts(raw: unknown): PlannedContact[] {
  const planned: PlannedContact[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!c || typeof c !== 'object') continue;
    const contactType = text(c.contact_type).toLowerCase() || 'guardian';
    const label = LABELS[contactType] ?? 'Contact';
    const relationship = text(c.relationship) || label;
    const phone = text(c.contact ?? c.phone) || null;
    // First word is the given name, the rest the surname. Without a name the role stands in for it.
    const [firstName, ...rest] = (text(c.name) || label).split(' ');
    const lastName = rest.join(' ');
    const same = phone && planned.find(p =>
      normalizePhone(p.phone) === normalizePhone(phone) &&
      normalizeIdentity(`${p.firstName} ${p.lastName}`) === normalizeIdentity(`${firstName} ${lastName}`));
    if (same) {
      same.relationship = `${same.relationship}, ${relationship}`.slice(0, 50);
      same.occupation ??= text(c.occupation) || null;
      same.isPrimary ||= Boolean(c.is_primary);
      continue;
    }
    planned.push({
      contactType, relationship: relationship.slice(0, 50), firstName, lastName, phone,
      occupation: text(c.occupation) || null,
      aliveStatus: text(c.alive_status) || null,
      dateOfDeath: text(c.date_of_death) || null,
      isPrimary: Boolean(c.is_primary),
    });
  }
  const reachable = (p: PlannedContact) => Boolean(p.phone) && p.aliveStatus !== 'deceased';
  const primary = planned.find(p => p.isPrimary && reachable(p)) ?? planned.find(reachable) ?? planned.find(p => p.isPrimary) ?? planned[0];
  for (const p of planned) p.isPrimary = p === primary;
  return planned;
}

/** Saves the contacts inside the caller's transaction. A parent already on file (same name and phone) is linked, not copied. */
export async function saveLearnerContacts(conn: any, schoolId: number, studentId: number, raw: unknown): Promise<void> {
  for (const c of planLearnerContacts(raw)) {
    let contactId = c.phone ? await findSamePerson(conn, schoolId, c) : null;
    if (!contactId) {
      const [person]: any = await conn.execute(
        'INSERT INTO people (school_id, first_name, last_name, phone) VALUES (?, ?, ?, ?)',
        [schoolId, c.firstName, c.lastName, c.phone]);
      const [contact]: any = await conn.execute(
        'INSERT INTO contacts (school_id, person_id, contact_type, occupation, alive_status, date_of_death) VALUES (?, ?, ?, ?, ?, ?)',
        [schoolId, person.insertId, c.contactType, c.occupation, c.aliveStatus, c.dateOfDeath]);
      contactId = contact.insertId;
    }
    await conn.execute(
      'INSERT INTO student_contacts (student_id, contact_id, relationship, is_primary) VALUES (?, ?, ?, ?)',
      [studentId, contactId, c.relationship, c.isPrimary ? 1 : 0]);
  }
}

async function findSamePerson(conn: any, schoolId: number, c: PlannedContact): Promise<number | null> {
  const [rows]: any = await conn.execute(
    `SELECT c.id, p.first_name, p.last_name
       FROM contacts c JOIN people p ON p.id = c.person_id
      WHERE c.school_id = ? AND c.deleted_at IS NULL AND p.deleted_at IS NULL
        AND REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(p.phone, ' ', ''), '.', ''), '-', ''), '(', ''), ')', '') = ?
        AND NOT EXISTS (SELECT 1 FROM students s WHERE s.person_id = c.person_id)`,
    [schoolId, normalizePhone(c.phone)]);
  const name = normalizeIdentity(`${c.firstName} ${c.lastName}`);
  const hit = rows.find((r: any) => normalizeIdentity(`${r.first_name ?? ''} ${r.last_name ?? ''}`) === name);
  return hit ? Number(hit.id) : null;
}

/** Whether a contact's person is really a learner, as older admissions left it. */
export async function isLearnerPerson(conn: any, personId: number): Promise<boolean> {
  const [rows]: any = await conn.execute('SELECT id FROM students WHERE person_id = ? LIMIT 1', [personId]);
  return rows.length > 0;
}

/** The person to edit for a contact: its own, or a new one when it still points at the learner. */
export async function ownContactPerson(conn: any, schoolId: number, contactId: number | string, personId: number): Promise<number> {
  if (!(await isLearnerPerson(conn, personId))) return personId;
  const [person]: any = await conn.execute('INSERT INTO people (school_id, first_name, last_name) VALUES (?, ?, ?)', [schoolId, '', '']);
  await conn.execute('UPDATE contacts SET person_id = ? WHERE id = ? AND school_id = ?', [person.insertId, contactId, schoolId]);
  return Number(person.insertId);
}

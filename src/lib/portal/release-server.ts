/** Reading and saving what parents may see. The rules are in release.ts. Errors are passed on: a failed check never opens anything. */
import { query } from '@/lib/db';
import { learnerFeePosition } from '@/lib/finance/fee-position';
import { heldFor, parseAccess, setStatus, type Held, type LearnerRule, type ParentAccess, type ReleaseRow, type ReleaseState } from './release';

const KEY = 'parent_access';

let ensured: Promise<void> | null = null;
function ensure(): Promise<void> {
  // Same statements as database/migrations/tidb/077_parent_release.sql
  ensured ??= (async () => {
    await query(`CREATE TABLE IF NOT EXISTS parent_report_releases (
      snapshot_id VARCHAR(64) NOT NULL PRIMARY KEY, school_id BIGINT NOT NULL, state VARCHAR(10) NOT NULL, release_at BIGINT DEFAULT NULL,
      set_by BIGINT DEFAULT NULL, set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_prr_school (school_id))`, []);
    await query(`CREATE TABLE IF NOT EXISTS parent_learner_access (
      school_id BIGINT NOT NULL, student_id BIGINT NOT NULL, rule VARCHAR(6) NOT NULL, note VARCHAR(200) DEFAULT NULL,
      set_by BIGINT DEFAULT NULL, set_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (school_id, student_id))`, []);
  })().catch((e) => { ensured = null; throw e; });
  return ensured;
}

export async function loadAccess(schoolId: number): Promise<ParentAccess> {
  const rows = (await query(`SELECT value_text FROM school_settings WHERE school_id = ? AND key_name = ? LIMIT 1`, [schoolId, KEY])) as any[];
  return parseAccess(rows[0]?.value_text);
}

/** Going over to manual keeps what parents could already see: only sets made from now on wait. */
export async function saveAccess(schoolId: number, wish: unknown, by: number): Promise<{ before: ParentAccess; after: ParentAccess }> {
  const before = await loadAccess(schoolId), after = parseAccess(wish);
  if (after.release === 'manual' && before.release !== 'manual') {
    await ensure();
    await query(`INSERT IGNORE INTO parent_report_releases (snapshot_id, school_id, state, set_by, set_at)
                 SELECT snapshot_id, school_id, 'published', ?, NOW() FROM report_snapshots WHERE school_id = ? AND status = 'ready'`, [by, schoolId]);
  }
  const text = JSON.stringify(after);
  const done = (await query(`UPDATE school_settings SET value_text = ? WHERE school_id = ? AND key_name = ?`, [text, schoolId, KEY])) as any;
  if (!Number(done?.affectedRows)) await query(`INSERT INTO school_settings (school_id, key_name, value_text) VALUES (?, ?, ?)`, [schoolId, KEY, text]);
  return { before, after };
}

export async function loadReleases(schoolId: number): Promise<Map<string, ReleaseRow>> {
  await ensure();
  const rows = (await query(`SELECT snapshot_id, state, release_at FROM parent_report_releases WHERE school_id = ?`, [schoolId])) as any[];
  return new Map(rows.map((r) => [String(r.snapshot_id), { state: r.state as ReleaseState, releaseAt: r.release_at == null ? null : Number(r.release_at) }]));
}

/** Only sets of this school are touched. Returns those that were. */
export async function setReleases(schoolId: number, ids: string[], state: ReleaseState, releaseAt: number | null, by: number): Promise<string[]> {
  await ensure();
  if (!ids.length) return [];
  const own = (await query(`SELECT snapshot_id FROM report_snapshots WHERE school_id = ? AND status = 'ready' AND snapshot_id IN (${ids.map(() => '?').join(',')})`, [schoolId, ...ids])) as any[];
  for (const r of own) {
    await query(`INSERT INTO parent_report_releases (snapshot_id, school_id, state, release_at, set_by, set_at) VALUES (?, ?, ?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE state = VALUES(state), release_at = VALUES(release_at), set_by = VALUES(set_by), set_at = VALUES(set_at)`,
      [r.snapshot_id, schoolId, state, releaseAt, by]);
  }
  return own.map((r) => String(r.snapshot_id));
}

export async function setLearnerRule(schoolId: number, studentId: number, rule: LearnerRule | null, note: string | null, by: number): Promise<boolean> {
  await ensure();
  const [own] = (await query(`SELECT id FROM students WHERE id = ? AND school_id = ? AND deleted_at IS NULL`, [studentId, schoolId])) as any[];
  if (!own) return false;
  if (!rule) await query(`DELETE FROM parent_learner_access WHERE school_id = ? AND student_id = ?`, [schoolId, studentId]);
  else await query(`INSERT INTO parent_learner_access (school_id, student_id, rule, note, set_by, set_at) VALUES (?, ?, ?, ?, ?, NOW())
                    ON DUPLICATE KEY UPDATE rule = VALUES(rule), note = VALUES(note), set_by = VALUES(set_by), set_at = VALUES(set_at)`, [schoolId, studentId, rule, note, by]);
  return true;
}

export async function listLearnerRules(schoolId: number) {
  await ensure();
  const rows = (await query(
    `SELECT a.student_id, a.rule, a.note, s.admission_no, c.name AS class_name, TRIM(CONCAT_WS(' ', p.first_name, p.last_name)) AS name
       FROM parent_learner_access a JOIN students s ON s.id = a.student_id AND s.school_id = a.school_id AND s.deleted_at IS NULL
       LEFT JOIN people p ON p.id = s.person_id LEFT JOIN classes c ON c.id = s.class_id
      WHERE a.school_id = ? ORDER BY name`, [schoolId])) as any[];
  return rows.map((r) => ({ studentId: Number(r.student_id), rule: r.rule as LearnerRule, note: r.note ?? null, name: r.name || r.admission_no || `#${r.student_id}`, admissionNo: r.admission_no ?? null, className: r.class_name ?? null }));
}

export interface LearnerView { attendance: Held | null; results: Held | null; reports: Held | null }

/** What is open for one learner. */
export async function learnerView(schoolId: number, studentId: number, access?: ParentAccess): Promise<LearnerView> {
  await ensure();
  const a = access ?? await loadAccess(schoolId);
  const [row] = (await query(`SELECT rule FROM parent_learner_access WHERE school_id = ? AND student_id = ?`, [schoolId, studentId])) as any[];
  const rule = row?.rule as LearnerRule | undefined;
  const balance = a.feeLimit != null && rule !== 'allow' && rule !== 'hold' ? (await learnerFeePosition(studentId, schoolId)).balance : null;
  return { attendance: a.show.attendance ? null : 'off', results: heldFor(a, 'results', rule, balance), reports: heldFor(a, 'reports', rule, balance) };
}

/** Says of each report set whether this school lets parents see it now. */
export async function releaseCheck(schoolId: number, access?: ParentAccess): Promise<(s: { snapshot_id: unknown }) => boolean> {
  const a = access ?? await loadAccess(schoolId), rel = await loadReleases(schoolId), now = Date.now();
  return (s) => setStatus(a, rel.get(String(s.snapshot_id)), now) === 'visible';
}

/** One saved report set for a parent: which of their children it may be shown for. Empty: none, or the set is not out yet. */
export async function openLearners(schoolId: number, set: { snapshot_id: unknown }, studentIds: Iterable<number>): Promise<Set<number>> {
  const a = await loadAccess(schoolId), out = new Set<number>();
  if (!(await releaseCheck(schoolId, a))(set)) return out;
  for (const id of studentIds) if (!(await learnerView(schoolId, id, a)).reports) out.add(id);
  return out;
}

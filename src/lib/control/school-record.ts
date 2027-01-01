/** A school's own record in the Control Center: its details, schools with the same name, and what happened to its subscription. */
import { getConnection, query } from '@/lib/control/db';

/* ── details ──────────────────────────────────────────────────────────── */

const LIMITS = { name: 150, district: 120, country: 120, phone: 30, email: 150 } as const;
type Field = keyof typeof LIMITS;

/** PURE: only the fields that were sent, cleaned. An empty one is cleared, apart from the name. */
export function readDetails(b: any): { ok: true; set: Partial<Record<Field, string | null>> } | { ok: false; reason: string } {
  const set: Partial<Record<Field, string | null>> = {};
  for (const f of Object.keys(LIMITS) as Field[]) {
    if (b?.[f] === undefined) continue;
    const v = String(b[f] ?? '').replace(/\s+/g, ' ').trim();
    if (v.length > LIMITS[f]) return { ok: false, reason: `The ${f} is too long (at most ${LIMITS[f]} characters)` };
    set[f] = v || null;
  }
  if (!Object.keys(set).length) return { ok: false, reason: 'Nothing to change' };
  if ('name' in set && (set.name?.length ?? 0) < 2) return { ok: false, reason: 'School name is required' };
  if (set.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(set.email)) return { ok: false, reason: 'That email address is not complete' };
  if (set.phone && !/^\+?[\d\s\-()/,.]{7,}$/.test(set.phone)) return { ok: false, reason: 'That phone number is not complete' };
  return { ok: true, set };
}

export async function changeDetails(schoolId: number, set: Partial<Record<Field, string | null>>, operatorId: number, ip: string | null): Promise<{ ok: true; changed: string[] } | { ok: false; reason: string }> {
  const conn = await getConnection(); const keys = Object.keys(set) as Field[];
  try {
    await conn.beginTransaction();
    const [rows]: any = await conn.query(`SELECT ${keys.join(', ')} FROM schools WHERE id = ? FOR UPDATE`, [schoolId]);
    if (!rows[0]) { await conn.rollback(); return { ok: false, reason: 'School not found' }; }
    const changed = keys.filter((k) => (rows[0][k] || null) !== set[k]);
    if (changed.length) {
      await conn.query(`UPDATE schools SET ${changed.map((k) => `${k} = ?`).join(', ')}, updated_at = NOW() WHERE id = ?`, [...changed.map((k) => set[k]), schoolId]);
      const pick = (from: any) => Object.fromEntries(changed.map((k) => [k, from[k] ?? null]));
      await conn.query(`INSERT INTO control_audit_logs (user_id, action, resource, metadata, ip) VALUES (?, 'school_details_changed', ?, ?, ?)`,
        [operatorId, `schools:${schoolId}`, JSON.stringify({ old: pick(rows[0]), new: pick(set) }), ip]);
    }
    await conn.commit();
    return { ok: true, changed };
  } catch (e) { await conn.rollback().catch(() => undefined); throw e; } finally { await conn.end().catch(() => undefined); }
}

/* ── the same school twice ────────────────────────────────────────────── */

/** PURE: "St. Mary's  High School" and "st marys high school" are the same name. */
export const plainName = (s: unknown) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'’`.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export async function schoolsNamed(name: string): Promise<Array<{ id: number; name: string; district: string | null }>> {
  const want = plainName(name);
  if (!want) return [];
  return (await query(`SELECT id, name, district FROM schools WHERE deleted_at IS NULL`, []) as any[])
    .filter((s) => plainName(s.name) === want).slice(0, 5).map((s) => ({ id: Number(s.id), name: s.name, district: s.district ?? null }));
}

/* ── history ──────────────────────────────────────────────────────────── */

const until = (d: unknown) => (d ? `until ${String(d).slice(0, 10)}` : 'with no end date');
const money = (m: any, n: unknown) => `${m.currency ?? 'UGX'} ${Number(n ?? 0).toLocaleString('en-US')}`;
const because = (m: any) => (m.reason ? `: ${m.reason}` : '');
const LINES: Record<string, (m: any) => string> = {
  provisioned_school: () => 'School added',
  plan_assigned: (m) => `Plan set to ${m.new?.subscription_plan}, ${until(m.new?.subscription_end_date)}`,
  subscription_renewed: (m) => `Renewed, ${until(m.new?.subscription_end_date)}`,
  subscription_extended: (m) => `Extended by ${m.days} days, ${until(m.new?.subscription_end_date)}`,
  subscription_updated: (m) => `Subscription changed: ${m.new?.subscription_plan ?? 'no plan'}, ${m.new?.subscription_status}, ${until(m.new?.subscription_end_date)}`,
  plan_started_by_payment: (m) => `Plan ${m.plan} ${m.from ? `starts on ${m.from}` : 'started'}, after a payment`,
  plan_started: (m) => `Plan ${m.plan} started`,
  school_suspended: (m) => `Suspended${because(m)}`, school_activated: () => 'Activated', school_archived: (m) => `Archived${because(m)}`,
  school_deleted: (m) => `Deleted${because(m)}`, school_restored: () => 'Restored',
  school_details_changed: (m) => `Details changed: ${Object.keys(m.new ?? {}).join(', ')}`,
  confirmation_sms_sent: () => 'Confirmation SMS sent', confirmation_sms_failed: () => 'Confirmation SMS failed',
};
const MONEY_LINES: Record<string, (m: any) => string> = {
  invoice_generated: (m) => `Invoice no. ${m.invoice_id} for ${money(m, m.total)}`,
  payment_recorded: (m) => `Payment of UGX ${Number(m.amount ?? 0).toLocaleString('en-US')} on invoice no. ${m.invoice_id}${m.new_end ? `, paid until ${String(m.new_end).slice(0, 10)}` : ''}`,
};
/** PURE: one audit row in words; null for an action that does not belong in the history. */
export function historyLine(action: string, metadata: unknown): string | null {
  const write = LINES[action] ?? MONEY_LINES[action];
  if (!write) return null;
  try { return write((typeof metadata === 'string' ? JSON.parse(metadata) : metadata) ?? {}); } catch { return action.replace(/_/g, ' '); }
}

export async function schoolHistory(schoolId: number, withMoney: boolean): Promise<Array<{ id: number; what: string; who: string | null; at: string }>> {
  const actions = [...Object.keys(LINES), ...(withMoney ? Object.keys(MONEY_LINES) : [])];
  const rows = await query(
    `SELECT a.id, a.action, a.metadata, a.created_at, u.name AS who FROM control_audit_logs a LEFT JOIN control_users u ON u.id = a.user_id
      WHERE a.resource = ? AND a.action IN (${actions.map(() => '?').join(', ')}) ORDER BY a.id DESC LIMIT 30`, [`schools:${schoolId}`, ...actions]) as any[];
  return rows.map((r) => ({ id: Number(r.id), what: historyLine(r.action, r.metadata)!, who: r.who ?? null, at: r.created_at }));
}

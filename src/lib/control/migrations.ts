/**
 * Runs database migrations from the Control Center: the files in the codebase, or pasted SQL.
 *
 * Shares the schema_migrations log with scripts/db/migrate.mjs, so a file applied by either is known to both.
 * Files in database/migrations/tidb keep their bare name there; files in migrations/ are logged as "migrations/<file>".
 * A row is written BEFORE anything runs (as failed / not finished) and turned into success afterwards:
 * a run that cannot be logged does not happen, and one that is cut off stays visible.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { query, getConnection } from '@/lib/control/db';
import { controlAudit, verifyPassword, type ControlUser } from '@/lib/control/auth';
import { recentFailures, recordLoginAttempt, throttleDecision } from '@/lib/control/login-guard';
import { splitSql } from '@/lib/control/sql-split';

/** Already exists / already gone: the same codes scripts/db/migrate.mjs accepts, so a half-done run can be repeated. */
const ALREADY_DONE = new Set([1050, 1060, 1061, 1091]);
const LOCK = 'drais_migrations';
export const MAX_SQL = 1_000_000;
const NOT_FINISHED = 'Started but did not finish.';

export type MigrationStatus = 'applied' | 'changed' | 'failed' | 'notRun' | 'unknown';
export interface MigrationFile { name: string; folder: 'managed' | 'other'; status: MigrationStatus; /** .mjs files need the command line */ runnable: boolean; at: string | null; by: string | null; error: string | null }
export interface PastedRun { name: string; status: 'success' | 'failed'; at: string | null; by: string | null; ms: number | null; error: string | null }

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const managedDir = () => path.join(process.cwd(), 'database', 'migrations', 'tidb');
const otherDir = () => path.join(process.cwd(), 'migrations');

async function filesOnDisk(): Promise<Array<{ name: string; folder: 'managed' | 'other'; full: string }>> {
  const [managed, other] = await Promise.all([readdir(managedDir()).catch(() => []), readdir(otherDir()).catch(() => [])]);
  return [
    ...managed.filter((f) => /^\d+.*\.(sql|mjs)$/.test(f)).sort().map((f) => ({ name: f, folder: 'managed' as const, full: path.join(managedDir(), f) })),
    ...other.filter((f) => f.endsWith('.sql')).sort().map((f) => ({ name: `migrations/${f}`, folder: 'other' as const, full: path.join(otherDir(), f) })),
  ];
}

interface LogRow { migration_name: string; checksum: string; status: 'success' | 'failed'; at: string | null; applied_by: string | null; execution_time_ms: number | null; error_message: string | null }
async function readLog(): Promise<LogRow[]> {
  try {
    return (await query(
      `SELECT migration_name, checksum, status, DATE_FORMAT(applied_at, '%Y-%m-%d %H:%i') AS at, applied_by, execution_time_ms, error_message
         FROM schema_migrations ORDER BY id DESC`, [],
    )) as any[];
  } catch (err: any) {
    if (err?.errno === 1146 || /doesn't exist/i.test(String(err?.message))) return []; // nothing was ever logged here
    throw err;
  }
}

export async function listMigrations(): Promise<{ files: MigrationFile[]; pasted: PastedRun[] }> {
  const [disk, log] = await Promise.all([filesOnDisk(), readLog()]);
  const files = await Promise.all(disk.map(async (f): Promise<MigrationFile> => {
    const ok = log.find((r) => r.migration_name === f.name && r.status === 'success'), bad = log.find((r) => r.migration_name === f.name && r.status === 'failed');
    const row = ok ?? bad;
    const status: MigrationStatus = ok ? (ok.checksum === sha(await readFile(f.full)) ? 'applied' : 'changed') : bad ? 'failed' : f.folder === 'managed' ? 'notRun' : 'unknown';
    return { name: f.name, folder: f.folder, status, runnable: f.name.endsWith('.sql'), at: row?.at ?? null, by: row?.applied_by ?? null, error: ok ? null : bad?.error_message ?? null };
  }));
  const pasted = log.filter((r) => r.migration_name.startsWith('pasted-')).slice(0, 50)
    .map((r) => ({ name: r.migration_name, status: r.status, at: r.at, by: r.applied_by, ms: r.execution_time_ms == null ? null : Number(r.execution_time_ms), error: r.error_message }));
  return { files, pasted };
}

/** Only a name from the list is ever opened, so a request cannot reach any other file. */
export async function readMigration(name: string): Promise<{ sql: string; checksum: string } | null> {
  const f = (await filesOnDisk()).find((x) => x.name === name);
  if (!f) return null;
  const body = await readFile(f.full);
  return { sql: body.toString('utf8'), checksum: sha(body) };
}

/** Password again before every run, counted by the same guard as sign-in. */
export async function confirmPassword(user: ControlUser, password: string, ip: string | null): Promise<string | null> {
  const { failures, secondsSinceLast } = await recentFailures(user.email);
  const gate = throttleDecision(failures, secondsSinceLast);
  if (gate.blocked) return `Too many wrong passwords. Try again in ${gate.retryAfterSec} seconds.`;
  const rows = (await query(`SELECT password_hash FROM control_users WHERE id = ? AND status = 'active' LIMIT 1`, [user.id])) as any[];
  if (rows[0] && password && (await verifyPassword(password, rows[0].password_hash))) return null;
  await recordLoginAttempt(user.email, ip, false);
  return 'Wrong password.';
}

export interface RunResult { ok: boolean; name: string; done: number; total: number; skipped: number; ms: number; error?: string; failedSql?: string; notes: string[] }
export class RunRefused extends Error {}

export async function runMigration(job: { file: string; checksum: string } | { sql: string }, user: ControlUser, ip: string | null): Promise<RunResult> {
  let name: string, sql: string, checksum: string;
  if ('file' in job) {
    const f = await readMigration(job.file);
    if (!f) throw new RunRefused('Migration not found.');
    if (!job.file.endsWith('.sql')) throw new RunRefused('This migration is a script. Run it with: node scripts/db/migrate.mjs');
    if (f.checksum !== job.checksum) throw new RunRefused('The file has changed since you opened it. Open it again first.');
    ({ sql, checksum } = f); name = job.file;
  } else {
    sql = job.sql; checksum = sha(sql);
    name = `pasted-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, '')}-${checksum.slice(0, 8)}`;
  }
  const split = splitSql(sql);
  if (split.ok === false) throw new RunRefused(split.error);
  if (!split.statements.length) throw new RunRefused('There is no SQL to run.');

  await query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       id BIGINT PRIMARY KEY AUTO_INCREMENT, migration_name VARCHAR(255) NOT NULL, checksum CHAR(64) NOT NULL,
       applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, applied_by VARCHAR(120) DEFAULT NULL, environment VARCHAR(160) DEFAULT NULL,
       execution_time_ms INT DEFAULT NULL, status ENUM('success','failed') NOT NULL, error_message TEXT DEFAULT NULL,
       UNIQUE KEY uk_name_success (migration_name, status), KEY idx_name (migration_name)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`, [],
  );
  const conn: any = await getConnection();
  const total = split.statements.length, notes: string[] = [], started = Date.now();
  let done = 0, skipped = 0;
  try {
    const [lock] = await conn.query(`SELECT GET_LOCK(?, 0) AS got`, [LOCK]);
    if (Number(lock[0]?.got) !== 1) throw new RunRefused('Another migration is running. Wait for it to finish.');
    if ('file' in job) {
      const [had] = await conn.query(`SELECT 1 FROM schema_migrations WHERE migration_name = ? AND status = 'success' LIMIT 1`, [name]);
      if (had.length) throw new RunRefused('This migration has already been applied.');
    }
    const by = `${user.email} (Control Center)`.slice(0, 120);
    const clear = () => query(`DELETE FROM schema_migrations WHERE migration_name = ? AND status = 'failed'`, [name]);
    const log = (status: 'success' | 'failed', error: string | null) => query(
      `INSERT INTO schema_migrations (migration_name, checksum, applied_by, environment, execution_time_ms, status, error_message) VALUES (?, ?, ?, 'control-center', ?, ?, ?)`,
      [name, checksum, by, Date.now() - started, status, error],
    );
    await clear();
    await log('failed', NOT_FINISHED);
    await controlAudit(user.id, 'migration_started', name, { statements: total, checksum, ...('sql' in job ? { sql: sql.slice(0, 8000) } : {}) }, ip);

    let failure: { error: string; sql: string } | null = null;
    for (const { sql: one } of split.statements) {
      try {
        const [r] = await conn.query(one);
        if (Array.isArray(r)) notes.push(`Statement ${done + 1}: returned ${r.length} rows (not shown)`);
        else if (r?.affectedRows) notes.push(`Statement ${done + 1}: ${r.affectedRows} rows changed`);
      } catch (err: any) {
        if (!ALREADY_DONE.has(err?.errno)) { failure = { error: String(err?.message ?? err).slice(0, 1500), sql: one.slice(0, 1500) }; break; }
        skipped++; notes.push(`Statement ${done + 1}: already done before, skipped (${String(err.message).slice(0, 120)})`);
      }
      done++;
    }
    await clear();
    await log(failure ? 'failed' : 'success', failure ? `Statement ${done + 1} of ${total}: ${failure.error}` : null);
    const ms = Date.now() - started;
    await controlAudit(user.id, failure ? 'migration_failed' : 'migration_applied', name, { done, total, skipped, ms, ...(failure ? { error: failure.error } : {}) }, ip);
    return { ok: !failure, name, done, total, skipped, ms, notes: notes.slice(0, 200), ...(failure ? { error: failure.error, failedSql: failure.sql } : {}) };
  } finally {
    // Closed, not returned to the pool: a script may leave SET or an open transaction behind. Closing also frees the lock.
    conn.destroy();
  }
}

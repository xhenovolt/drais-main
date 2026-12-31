/**
 * The login page design (server only): a draft, what is live, and what was live before.
 * Kept in one platform setting; pictures are in `login_images` (migration 074, also made here).
 */
import { createHash } from 'node:crypto';
import { query } from '@/lib/control/db';
import { getSetting, setSetting } from '@/lib/control/platform-settings';
import { cleanGreetings, type GreetingSettings } from '@/lib/theme/greetings';
import { cleanDesign, type LoginDesign } from '@/lib/theme/login-design';

const KEY = 'login_design';
const KEEP = 10;
export interface Version { id: string; design: LoginDesign | null; at: string; by: string }
export interface DesignState { draft: LoginDesign | null; live: Version | null; past: Version[] }

export async function getDesignState(): Promise<DesignState> {
  let s: any = null;
  try { s = JSON.parse((await getSetting(KEY)) ?? 'null'); } catch { /* unreadable: start clean */ }
  const version = (v: any): Version => ({ id: String(v.id), at: String(v.at), by: String(v.by ?? ''), design: v.design ? cleanDesign(v.design) : null });
  return { draft: s?.draft ? cleanDesign(s.draft) : null, live: s?.live ? version(s.live) : null, past: Array.isArray(s?.past) ? s.past.slice(0, KEEP).map(version) : [] };
}

export async function saveDesignState(s: DesignState): Promise<void> {
  const text = JSON.stringify(s);
  await setSetting(KEY, text);
  // setSetting never throws, so make sure it is really there.
  if ((await getSetting(KEY)) !== text) throw new Error('The design could not be saved. Try again.');
}

/** Make `design` live (null = the original pages) and keep what was live before. */
export function published(s: DesignState, design: LoginDesign | null, by: string, now = new Date()): DesignState {
  const live: Version = { id: String(now.getTime()), design, at: now.toISOString(), by };
  return { draft: design ?? s.draft, live, past: [...(s.live ? [s.live] : []), ...s.past].slice(0, KEEP) };
}

const GREETINGS = 'login_greetings';
const parse = (v: unknown): any => { try { return JSON.parse(String(v ?? 'null')); } catch { return null; } };
export const getGreetings = async (): Promise<GreetingSettings> => cleanGreetings(parse(await getSetting(GREETINGS)));
export async function saveGreetings(s: GreetingSettings): Promise<void> {
  const text = JSON.stringify(s);
  await setSetting(GREETINGS, text);
  if ((await getSetting(GREETINGS)) !== text) throw new Error('The greetings could not be saved. Try again.');
}

/** What visitors get. Throws when the database cannot be reached, so a cached page is kept instead. */
export async function getLiveLogin(): Promise<{ design: LoginDesign | null; greetings: GreetingSettings }> {
  const rows = (await query(`SELECT key_name, value_text FROM platform_settings WHERE key_name IN (?, ?)`, [KEY, GREETINGS]).catch((e: any) => { if (e?.code === 'ER_NO_SUCH_TABLE') return []; throw e; })) as any[];
  const of = (k: string) => parse(rows.find((r) => r.key_name === k)?.value_text);
  const live = of(KEY)?.live?.design;
  return { design: live ? cleanDesign(live) : null, greetings: cleanGreetings(of(GREETINGS)) };
}

/** The real type of a picture, from its first bytes. SVG is not accepted: it can carry scripts. */
export function imageType(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export async function addLoginImage(data: Buffer, mime: string, by: number): Promise<string> {
  await query(`CREATE TABLE IF NOT EXISTS login_images (id CHAR(40) NOT NULL PRIMARY KEY, mime VARCHAR(20) NOT NULL, data MEDIUMBLOB NOT NULL, created_by BIGINT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP)`, []);
  const id = createHash('sha256').update(data).digest('hex').slice(0, 40);
  await query(`INSERT INTO login_images (id, mime, data, created_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE mime = VALUES(mime)`, [id, mime, data, by]);
  return id;
}
export async function getLoginImage(id: string): Promise<{ mime: string; data: Buffer } | null> {
  const r = (await query(`SELECT mime, data FROM login_images WHERE id = ? LIMIT 1`, [id])) as any[];
  return r[0] ? { mime: String(r[0].mime), data: r[0].data } : null;
}

/**
 * Per-school SMS provider routing.
 *
 * The platform operator (Control Center) can decide, per school, which SMS provider/account sends
 * that school's messages:
 *   inherit  no explicit route: legacy behaviour, unchanged.
 *   central  a specific central provider (Yoola, UgaText, Africa's Talking, ...).
 *   own      the school's own credentials (comm_settings), ignoring the platform-wide active provider.
 *   same_as  "school A uses whatever school B uses" — resolved live, so NO secret is ever copied and a
 *            change to B's account is followed automatically.
 *
 * Resolution is pure (resolveRoutePlan) and cycle-safe; the DB layer only loads rows and credentials.
 * A misconfigured route FAILS LOUDLY with a reason instead of silently falling back to a different
 * account (which would hide an outage and bill the wrong owner).
 */
import { query } from '@/lib/db';
import { decryptProviderConfig, sendWithAdapter, SMS_PROVIDER_ADAPTERS, type SmsProviderType } from '@/lib/sms/providers';
import { smsSegments } from '@/lib/sms/usage';
import { sendAfricasTalkingSMS, type SMSResponse } from '@/lib/africastalking';

export type RouteMode = 'inherit' | 'central' | 'own' | 'same_as';
export const ROUTE_MODES: RouteMode[] = ['inherit', 'central', 'own', 'same_as'];

export interface RouteRow { mode: RouteMode; centralProviderId: number | null; sourceSchoolId: number | null }

export type RoutePlan =
  | { kind: 'legacy' }
  | { kind: 'central'; providerId: number; via: number[] }
  | { kind: 'own'; schoolId: number; via: number[] }
  | { kind: 'error'; reason: string; via: number[] };

const MAX_DEPTH = 5;

/**
 * PURE: what does `schoolId` resolve to? `routes` = explicit rows; `hasOwnCreds(id)` = does that school hold
 * its own credentials; `activeCentralId` = the platform-wide active provider (or null).
 */
export function resolveRoutePlan(
  schoolId: number,
  routes: Map<number, RouteRow>,
  hasOwnCreds: (id: number) => boolean,
  activeCentralId: number | null,
): RoutePlan {
  const via: number[] = [];
  const seen = new Set<number>();
  let cur = schoolId;
  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    if (seen.has(cur)) return { kind: 'error', reason: 'Schools are set to use each other in a loop', via };
    seen.add(cur); via.push(cur);
    const row = routes.get(cur);
    const mode = row?.mode ?? 'inherit';

    if (mode === 'central') {
      return row?.centralProviderId ? { kind: 'central', providerId: row.centralProviderId, via } : { kind: 'error', reason: 'No provider was chosen', via };
    }
    if (mode === 'own') {
      return hasOwnCreds(cur) ? { kind: 'own', schoolId: cur, via } : { kind: 'error', reason: `School ${cur} has no SMS account credentials of its own`, via };
    }
    if (mode === 'same_as') {
      if (!row?.sourceSchoolId) return { kind: 'error', reason: 'No school was chosen to copy', via };
      cur = row.sourceSchoolId;
      continue;
    }
    // inherit — no EXPLICIT Control Center override for this school. Control
    // Center's active central provider is the source of truth by default:
    // a school keeps using its own legacy comm_settings credentials only
    // when there is no active central provider at all (bootstrap/empty
    // platform state), or when Control Center has EXPLICITLY set mode:
    // 'own' for it (handled above, before this branch is ever reached).
    // Previously this returned 'legacy' unconditionally for the school
    // being resolved, which meant switching the platform's active provider
    // silently did nothing for any school that already had its own
    // comm_settings credentials sitting from before this routing system
    // existed — confirmed live: Nakifuma kept sending via its own Africa's
    // Talking account for days after the founder switched the platform
    // provider to Yoola in Control Center, with no explicit 'own' route
    // ever set for it.
    if (cur === schoolId) {
      if (activeCentralId) return { kind: 'central', providerId: activeCentralId, via };
      return { kind: 'legacy' };
    }
    // A school we were pointed at (via same_as) has no explicit route:
    // prefer the platform provider too, for the same reason; fall back to
    // its own account only if the platform has none configured.
    if (activeCentralId) return { kind: 'central', providerId: activeCentralId, via };
    if (hasOwnCreds(cur)) return { kind: 'own', schoolId: cur, via };
    return { kind: 'error', reason: `School ${cur} has no SMS account to share`, via };
  }
  return { kind: 'error', reason: 'Route chain is too long', via };
}

/** Would saving `proposed` for `targets` create a loop or a dangling source? Returns an error message or null. */
export function validateProposedRoute(
  targets: number[], proposed: RouteRow, current: Map<number, RouteRow>,
  hasOwnCreds: (id: number) => boolean, activeCentralId: number | null,
): string | null {
  if (proposed.mode === 'same_as') {
    if (!proposed.sourceSchoolId) return 'Choose the school to copy';
    if (targets.includes(proposed.sourceSchoolId)) return 'A school cannot copy itself — remove the source school from the selection';
  }
  const next = new Map(current);
  for (const t of targets) next.set(t, proposed);
  for (const t of targets) {
    const plan = resolveRoutePlan(t, next, hasOwnCreds, activeCentralId);
    if (plan.kind === 'error') return `School ${t}: ${plan.reason}`;
  }
  return null;
}

// ── DB layer ───────────────────────────────────────────────────────────────

export async function ensureRoutesTable(): Promise<void> {
  await query(`CREATE TABLE IF NOT EXISTS school_sms_routes (
    school_id BIGINT NOT NULL PRIMARY KEY, mode VARCHAR(12) NOT NULL DEFAULT 'inherit',
    central_provider_id BIGINT DEFAULT NULL, source_school_id BIGINT DEFAULT NULL, note VARCHAR(255) DEFAULT NULL,
    updated_by BIGINT DEFAULT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, KEY idx_route_source (source_school_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`, []).catch(() => undefined);
}

export async function loadRoutes(): Promise<Map<number, RouteRow>> {
  const rows = (await query(`SELECT school_id, mode, central_provider_id, source_school_id FROM school_sms_routes`, []).catch(() => [])) as any[];
  return new Map(rows.map((r) => [Number(r.school_id), {
    mode: (ROUTE_MODES.includes(r.mode) ? r.mode : 'inherit') as RouteMode,
    centralProviderId: r.central_provider_id != null ? Number(r.central_provider_id) : null,
    sourceSchoolId: r.source_school_id != null ? Number(r.source_school_id) : null,
  }]));
}

export async function schoolsWithOwnCreds(): Promise<Set<number>> {
  const rows = (await query(
    `SELECT school_id FROM comm_settings
      WHERE provider_username IS NOT NULL AND provider_username <> '' AND provider_api_key IS NOT NULL AND provider_api_key <> ''`, [],
  ).catch(() => [])) as any[];
  return new Set(rows.map((r) => Number(r.school_id)));
}

export async function getActiveCentralId(): Promise<number | null> {
  const r = ((await query(`SELECT id FROM sms_provider_configs WHERE is_active = 1 AND enabled = 1 LIMIT 1`, []).catch(() => [])) as any[])[0];
  return r ? Number(r.id) : null;
}

async function ownCreds(schoolId: number): Promise<{ username: string; apiKey: string; senderName: string | null } | null> {
  const r = ((await query(
    `SELECT provider_username, provider_api_key, sender_name FROM comm_settings WHERE school_id = ? LIMIT 1`, [schoolId],
  ).catch(() => [])) as any[])[0];
  if (!r?.provider_username || !r?.provider_api_key) return null;
  return { username: String(r.provider_username), apiKey: String(r.provider_api_key), senderName: r.sender_name ?? null };
}

/** `platform`: the school follows the platform's main provider, so the platform's fallback applies to it too. */
type SchoolPlan = RoutePlan & { platform?: boolean };
const cache = new Map<number, { exp: number; plan: SchoolPlan }>();
export function clearRouteCache() { cache.clear(); }

export async function planForSchool(schoolId: number): Promise<SchoolPlan> {
  const c = cache.get(schoolId);
  if (c && c.exp > Date.now()) return c.plan;
  const routes = await loadRoutes();
  // Always resolve through resolveRoutePlan, even with no explicit row —
  // it correctly falls through to the platform's active central provider
  // in that case now. A shortcut here used to jump straight to 'legacy'
  // without even checking activeCentralId, which silently defeated that
  // fallback for the (common) case of a school with no row at all.
  const plan: SchoolPlan = resolveRoutePlan(schoolId, routes, await hasCredsFn(), await getActiveCentralId());
  if (plan.kind === 'central') plan.platform = routes.get(plan.via[plan.via.length - 1])?.mode !== 'central';
  cache.set(schoolId, { exp: Date.now() + 30_000, plan });
  return plan;
}

async function hasCredsFn(): Promise<(id: number) => boolean> {
  const set = await schoolsWithOwnCreds();
  return (id) => set.has(id);
}

export interface RoutedSend { response: SMSResponse; provider: string; routeLabel: string }

/**
 * Send through the school's explicit route. Returns null when the school has NO explicit route
 * (the caller keeps its legacy behaviour). Never falls back silently when a route is broken.
 */
export async function sendViaSchoolRoute(
  schoolId: number, msg: { to: string; body: string; senderName?: string | null; recipientName?: string },
): Promise<RoutedSend | null> {
  const plan = await planForSchool(schoolId);
  if (plan.kind === 'legacy') return null;
  if (plan.kind === 'error') {
    return { response: { success: false, error: `SMS route problem: ${plan.reason}. Fix it in Control Center → SMS → School routing.` }, provider: 'none', routeLabel: 'misconfigured' };
  }
  if (plan.kind === 'own') {
    const creds = await ownCreds(plan.schoolId);
    if (!creds) return { response: { success: false, error: 'SMS route problem: the school this one copies has no credentials any more.' }, provider: 'none', routeLabel: 'misconfigured' };
    const response = await sendAfricasTalkingSMS(msg.to, msg.body, msg.recipientName, msg.senderName ?? creds.senderName ?? undefined, { username: creds.username, apiKey: creds.apiKey });
    return { response, provider: 'africas_talking', routeLabel: plan.schoolId === schoolId ? 'own account' : `account of school ${plan.schoolId}` };
  }
  return sendThroughProvider(plan.providerId, msg, { schoolId, useFallback: !!plan.platform });
}

/** After the provider refuses our key, wait this long before asking it again. One message is
 *  then allowed through as a probe; if it is accepted, everything that was held follows. */
export const KEY_REFUSED_PAUSE_SECONDS = 180;

const FALLBACK_KEY = 'sms_fallback_provider_id';
/** The provider used when the main one refuses a message. Null = none chosen. */
export async function fallbackId(): Promise<number | null> {
  const { getSetting } = await import('@/lib/control/platform-settings');
  return Number(await getSetting(FALLBACK_KEY).catch(() => null)) || null;
}
export async function saveFallbackId(id: number | null): Promise<void> {
  const { setSetting } = await import('@/lib/control/platform-settings');
  await setSetting(FALLBACK_KEY, id === null ? null : String(id));
}

interface ProviderRow { id: number; type: SmsProviderType; config: Record<string, any>; keyRefusedJustNow: boolean }
async function loadProvider(id: number | null): Promise<ProviderRow | string> {
  const row = id === null ? null : ((await query(
    `SELECT provider_type, encrypted_config, enabled, status, TIMESTAMPDIFF(SECOND, last_failure_at, NOW()) AS since_failure FROM sms_provider_configs WHERE id = ? LIMIT 1`, [id]).catch(() => [])) as any[])[0];
  if (!row || Number(row.enabled) !== 1) return 'SMS route problem: the chosen provider is missing or disabled.';
  try {
    return { id: id!, type: row.provider_type, config: decryptProviderConfig(String(row.encrypted_config)), keyRefusedJustNow: row.status === 'authentication_failed' && row.since_failure != null && Number(row.since_failure) < KEY_REFUSED_PAUSE_SECONDS };
  } catch { return 'SMS route problem: the chosen provider\'s secret could not be read.'; }
}
export async function loadFallback(mainId: number): Promise<ProviderRow | null> {
  const id = await fallbackId();
  if (id === null || id === mainId) return null;
  const p = await loadProvider(id);
  return typeof p === 'string' ? null : p;
}

/**
 * Send through one central provider and record it. With `useFallback`, a message the provider certainly did not take
 * goes to the fallback. When it is unclear whether it was taken, it is never sent a second time.
 */
export async function sendThroughProvider(
  providerId: number, msg: { to: string; body: string; senderName?: string | null }, opts: { schoolId?: number | null; useFallback: boolean; skipMain?: boolean },
): Promise<RoutedSend> {
  const main = await loadProvider(providerId);
  if (typeof main === 'string') return { response: { success: false, error: main }, provider: 'none', routeLabel: 'misconfigured' };
  // Sender ID precedence: the school's own (Communications → Settings), else the provider's
  // (Control Center), else the adapter's account default. None of them is required.
  const via = async (p: ProviderRow, fallbackFor?: number): Promise<RoutedSend> => {
    const response = await sendWithAdapter(p.type, msg.to, msg.body, { ...p.config, senderId: msg.senderName || p.config.senderId, accountSenderId: p.config.senderId });
    await recordProviderSend(p.id, p.type, msg.to, response, opts.schoolId, { body: msg.body, fallbackFor });
    return { response, provider: p.type, routeLabel: `central ${SMS_PROVIDER_ADAPTERS[p.type]?.displayName ?? p.type}` };
  };
  const spare = opts.useFallback && (opts.skipMain || main.keyRefusedJustNow) ? await loadFallback(main.id) : null;
  const first = spare ? null : await via(main);
  if (first && (first.response.success || !first.response.refused || !opts.useFallback)) return first;
  const other = spare ?? await loadFallback(main.id);
  if (!other) return first!;
  const second = await via(other, main.id);
  if (second.response.success || second.response.maybeSent) return second;
  // Neither took it. The main provider's answer decides what happens next (wait, retry or give up).
  const held: RoutedSend = first ?? { ...second, provider: main.type, response: { success: false, authRejected: true, error: 'The main SMS provider is refusing the login' } };
  return { ...held, response: { ...held.response, error: `${held.response.error} (fallback: ${second.response.error})` } };
}

export interface ProviderPacing {
  providerId: number; limit: number; used: number; remaining: number;
  /** > 0 while the provider is refusing our key and the pause has not run out: send nothing. */
  holdSeconds: number;
}

/**
 * How many more messages may go to this school's provider right now. Null = the provider has no
 * known per-minute cap (or the school is not on a central provider), so no pacing applies.
 *
 * `used` counts every send recorded against the provider in the last 60 seconds, whichever school
 * or code path made it, because the provider's cap is per ACCOUNT. It is a read, not a lock:
 * two overlapping runs can each see the same room, which is why a "rate limit" reply is also
 * handled gracefully by the caller — this just keeps us from walking into it.
 */
export async function providerPacingForSchool(schoolId: number): Promise<ProviderPacing | null> {
  const plan = await planForSchool(schoolId);
  if (plan.kind !== 'central') return null;
  const row = ((await query(
    `SELECT provider_type, encrypted_config, status, TIMESTAMPDIFF(SECOND, last_failure_at, NOW()) AS since_failure
       FROM sms_provider_configs WHERE id = ? LIMIT 1`, [plan.providerId],
  ).catch(() => [])) as any[])[0];
  if (!row) return null;
  // recordProviderSend() sets 'authentication_failed' on a 401/403 and clears it on the next success.
  const since = row.since_failure == null ? null : Number(row.since_failure);
  const refusing = row.status === 'authentication_failed' && since != null && since >= 0 && since < KEY_REFUSED_PAUSE_SECONDS;
  // With a fallback there is no need to wait: messages go through that one meanwhile.
  const holdSeconds = refusing && !(plan.platform && await loadFallback(plan.providerId)) ? KEY_REFUSED_PAUSE_SECONDS - since! : 0;
  let configured = NaN;
  try { configured = Number(decryptProviderConfig(String(row.encrypted_config)).rateLimitPerMinute); } catch { /* use the adapter default */ }
  const limit = Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : SMS_PROVIDER_ADAPTERS[row.provider_type as SmsProviderType]?.defaultRateLimitPerMinute;
  if (!limit) return holdSeconds > 0 ? { providerId: plan.providerId, limit: Number.MAX_SAFE_INTEGER, used: 0, remaining: 0, holdSeconds } : null;
  const used = Number((((await query(
    `SELECT COUNT(*) AS n FROM sms_provider_operations WHERE provider_id = ? AND operation = 'send' AND created_at > DATE_SUB(NOW(), INTERVAL 60 SECOND)`, [plan.providerId],
  ).catch(() => [])) as any[])[0])?.n ?? 0);
  return { providerId: plan.providerId, limit, used, remaining: holdSeconds > 0 ? 0 : Math.max(0, limit - used), holdSeconds };
}

/** Keep Control Center's provider health truthful for routed sends too (last success/failure +
 *  the operations log) — previously only the platform-default path recorded these, so a revoked
 *  key on a school-routed provider still showed "connected". Best-effort, never blocks a send. */
export async function recordProviderSend(providerId: number, type: string, phone: string, result: SMSResponse, schoolId?: number | null, more: { body?: string; fallbackFor?: number; batchOf?: number; userId?: number } = {}): Promise<void> {
  const ok = result.success ? 1 : 0;
  await query(
    `UPDATE sms_provider_configs SET last_success_at = CASE WHEN ? = 1 THEN NOW() ELSE last_success_at END,
       last_failure_at = CASE WHEN ? = 1 THEN last_failure_at ELSE NOW() END,
       last_provider_message_id = COALESCE(?, last_provider_message_id),
       status = CASE WHEN ? = 0 AND ? IN (401, 403) THEN 'authentication_failed' WHEN ? = 1 AND status = 'authentication_failed' THEN 'connected' ELSE status END,
       status_message = CASE WHEN ? = 0 AND ? IN (401, 403) THEN ? WHEN ? = 1 AND status = 'authentication_failed' THEN NULL ELSE status_message END
     WHERE id = ?`,
    [ok, ok, result.messageId || null, ok, httpStatusOf(result), ok, ok, httpStatusOf(result), (result.error || '').slice(0, 500), ok, providerId],
  ).catch(() => {});
  await query(
    `INSERT INTO sms_provider_operations (provider_id, provider_type, operation, success, http_status, provider_message_id, recipient_phone, error_message, metadata_json, control_user_id)
     VALUES (?, ?, 'send', ?, ?, ?, ?, ?, ?, ?)`,
    [providerId, type, ok, httpStatusOf(result), result.messageId || null, phone, result.error ? result.error.slice(0, 500) : null,
      JSON.stringify({
        status: result.status || null, cost: result.cost || null, schoolId: schoolId ?? null,
        parts: more.body ? smsSegments(more.body) : undefined, fallbackFor: more.fallbackFor, batchOf: more.batchOf, maybeSent: result.maybeSent || undefined,
        senderIdUsed: (result.details as any)?.sender_id_used ?? null,
        // Evidence for the provider's support when a key is refused: their id for the request, and
        // whether the second way of presenting the credentials was tried (or is what worked).
        requestId: result.requestId ?? null,
        ...(result.authRejected ? { keyRefused: true, triedAlternateAuth: !!result.triedAlternateAuth } : {}),
        ...((result.details as any)?.auth_alternate_used ? { acceptedViaAlternateAuth: true } : {}),
      }), more.userId ?? null],
  ).catch(() => {});
}

function httpStatusOf(result: SMSResponse): number | null {
  const m = String(result.status ?? '').match(/^HTTP (\d{3})$/);
  if (m) return Number(m[1]);
  if (result.authRejected) return 401;
  return /revoked|invalid .*api key|unauthori[sz]ed/i.test(result.error || '') ? 401 : null;
}

/**
 * DRAIS Subscription & Trial Utility
 *
 * Server-side helpers for evaluating school subscription state.
 * These run inside API routes and server components — never on Edge Runtime.
 */

import { query } from '@/lib/db';
import { dayOf, schoolState, today } from '@/lib/subscriptions/rules';

// ============================================
// TYPES
// ============================================

export type SubscriptionStatus = 'active' | 'inactive' | 'trial' | 'expired';
export type SubscriptionType   = 'none' | 'trial' | 'monthly' | 'yearly';

export interface SubscriptionInfo {
  schoolId: number;
  schoolName: string;
  subscriptionStatus: SubscriptionStatus;
  subscriptionType: SubscriptionType;
  trialStartDate: Date | null;
  trialEndDate: Date | null;
  subscriptionStartDate: Date | null;
  subscriptionEndDate: Date | null;
  /** Days remaining in trial (null if not on trial or already expired) */
  trialDaysRemaining: number | null;
  /** Days remaining on paid subscription (null if not active paid plan) */
  subscriptionDaysRemaining: number | null;
  isTrialExpired: boolean;
  isSubscriptionExpired: boolean;
  /** The school may sign in and change things: active or in the grace period. */
  hasAccess: boolean;
  state: 'active' | 'grace' | 'expired';
  graceDaysLeft: number | null;
  /** Days until access ends (trial or paid, whichever applies); null if open-ended/expired. */
  daysUntilExpiry: number | null;
  /** True when access is still valid but ends within EXPIRING_SOON_DAYS. */
  expiringSoon: boolean;
}

/** Warn "out loud" once a subscription/trial is this close to ending. */
export const EXPIRING_SOON_DAYS = 14;

/** How a school is paying: free trial vs a real paid plan. */
export type PlanKind = 'trial' | 'paid' | 'none';

export interface PlanClassification {
  plan_kind:      PlanKind;     // trial | paid | none
  is_trial:       boolean;      // convenience flag
  label:          string;       // human label e.g. "Free trial", "Paid (yearly)"
  status:         string;       // raw subscription_status
  expires_at:     string | null;// ISO date access ends (trial_end or subscription_end)
  days_remaining: number | null;// null = open-ended or already expired
  expiring_soon:  boolean;
  expired:        boolean;
}

/**
 * THE canonical trial-vs-paid classifier. Pure (no DB) so the platform API can
 * reuse it on an already-fetched school row. Business rule (per Xhenvolt):
 * a free trial is a one-month grant — so `trial` status OR a monthly/trial
 * plan-type is treated as FREE TRIAL; yearly (or any longer paid term) is PAID.
 */
export function classifyPlan(row: {
  subscription_status?: string | null;
  subscription_type?:   string | null;
  subscription_plan?:   string | null;
  trial_end_date?:      string | Date | null;
  subscription_end_date?: string | Date | null;
}, now: Date = new Date()): PlanClassification {
  const status = String(row.subscription_status || '').toLowerCase();
  const type   = String(row.subscription_type || row.subscription_plan || '').toLowerCase();
  const trialEnd = row.trial_end_date ? new Date(row.trial_end_date) : null;
  const subEnd   = row.subscription_end_date ? new Date(row.subscription_end_date) : null;

  // One-month / trial-type / trial-status ⇒ free trial. Yearly (or paid term) ⇒ paid.
  const is_trial = status === 'trial' || type === 'trial' || type === 'monthly';
  let plan_kind: PlanKind = 'none';
  if (is_trial) plan_kind = 'trial';
  else if (type === 'yearly' || (subEnd && (status === 'active' || status === 'expired'))) plan_kind = 'paid';

  const endDate = is_trial ? (trialEnd || subEnd) : (subEnd || trialEnd);
  const expired =
    status === 'expired' || status === 'inactive' ||
    (endDate != null && endDate.getTime() < now.getTime());

  const days_remaining =
    endDate && !expired ? Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / 86_400_000)) : null;

  const label =
    plan_kind === 'trial' ? 'Free trial'
    : plan_kind === 'paid' ? `Paid${type && type !== 'none' ? ` (${type})` : ''}`
    : 'No plan';

  return {
    plan_kind, is_trial, label, status,
    expires_at: endDate ? endDate.toISOString() : null,
    days_remaining,
    expiring_soon: !expired && days_remaining != null && days_remaining <= EXPIRING_SOON_DAYS,
    expired,
  };
}

export interface SubscriptionCheckResult {
  allowed: boolean;
  info: SubscriptionInfo | null;
  reason?: 'expired' | 'inactive' | 'not_found';
}

// ============================================
// HELPERS
// ============================================

function daysBetween(from: Date, to: Date): number {
  const ms = to.getTime() - from.getTime();
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}

// ============================================
// CORE: FETCH & EVALUATE SUBSCRIPTION
// ============================================

/**
 * Fetch school subscription row and compute derived access state.
 * Also auto-marks expired trials in the database.
 */
export async function getSubscriptionInfo(schoolId: number): Promise<SubscriptionInfo | null> {
  // Select only core columns that exist in the current schema.
  // Extended columns (trial/subscription dates, subscription_type) are optional
  // — they may not yet exist in older deployments so we handle their absence gracefully.
  // Read the date columns too — without them expiry can NEVER be detected.
  // Fall back to the minimal select on older schemas that lack these columns.
  let rows: any;
  try {
    rows = await query(
      `SELECT id, name, subscription_status, subscription_plan, subscription_type,
              trial_start_date, trial_end_date, subscription_start_date, subscription_end_date
         FROM schools
        WHERE id = ? AND deleted_at IS NULL
        LIMIT 1`,
      [schoolId]
    );
  } catch {
    rows = await query(
      `SELECT id, name, subscription_status, subscription_plan
         FROM schools WHERE id = ? AND deleted_at IS NULL LIMIT 1`,
      [schoolId]
    );
  }

  if (!rows || rows.length === 0) return null;
  const row = rows[0] as any;

  const now = new Date();

  // Date columns may not exist in this schema version — default to null
  const trialEndDate: Date | null    = row.trial_end_date          ? new Date(row.trial_end_date)          : null;
  const subEndDate: Date | null      = row.subscription_end_date   ? new Date(row.subscription_end_date)   : null;
  const trialStartDate: Date | null  = row.trial_start_date        ? new Date(row.trial_start_date)        : null;
  const subStartDate: Date | null    = row.subscription_start_date ? new Date(row.subscription_start_date) : null;

  const s = schoolState(row, today(now.getTime()));
  const status: SubscriptionStatus = s.state === 'expired' ? 'expired' : s.trial ? 'trial' : 'active';
  const ended = s.daysLeft != null && s.daysLeft < 0;
  const isTrialExpired = ended && (s.trial || !dayOf(row.subscription_end_date));
  const isSubscriptionExpired = ended && !isTrialExpired;
  // Record the end once the grace period is over (fire-and-forget, to keep this path fast).
  if (s.state === 'expired' && ended && ['active', 'trial'].includes(row.subscription_status)) {
    query(`UPDATE schools SET subscription_status = 'expired', updated_at = NOW() WHERE id = ? AND subscription_status = ?`, [schoolId, row.subscription_status]).catch(() => {});
  }

  const left = s.state !== 'expired' && s.daysLeft != null ? Math.max(0, s.daysLeft) : null;
  const trialDaysRemaining: number | null = s.trial ? left : null;
  const subscriptionDaysRemaining: number | null = s.trial ? null : left;

  const hasAccess = s.state !== 'expired';

  // Whichever clock applies (trial vs paid). Null = open-ended or already gone.
  const daysUntilExpiry =
    trialDaysRemaining != null ? trialDaysRemaining
    : subscriptionDaysRemaining != null ? subscriptionDaysRemaining
    : null;
  const expiringSoon = s.state === 'active' && daysUntilExpiry != null && daysUntilExpiry <= EXPIRING_SOON_DAYS;

  return {
    schoolId:                   Number(row.id),
    schoolName:                 row.name,
    subscriptionStatus:         status,
    subscriptionType:           (row.subscription_plan || row.subscription_type || 'none') as SubscriptionType,
    trialStartDate,
    trialEndDate,
    subscriptionStartDate:      subStartDate,
    subscriptionEndDate:        subEndDate,
    trialDaysRemaining,
    subscriptionDaysRemaining,
    isTrialExpired,
    isSubscriptionExpired,
    hasAccess,
    state: s.state,
    graceDaysLeft: s.graceDaysLeft,
    daysUntilExpiry,
    expiringSoon,
  };
}

/**
 * Shortcut: returns `true` if the school may use the system, `false` otherwise.
 * Handles all status branches (active, trial, expired, inactive).
 */
export async function schoolHasAccess(schoolId: number): Promise<SubscriptionCheckResult> {
  const info = await getSubscriptionInfo(schoolId);
  if (!info) return { allowed: false, info: null, reason: 'not_found' };

  if (!info.hasAccess) {
    return {
      allowed: false,
      info,
      reason: info.subscriptionStatus === 'expired' ? 'expired' : 'inactive',
    };
  }

  return { allowed: true, info };
}

// ============================================
// TRIAL INITIALIZATION
// ============================================

/**
 * Called right after a new school is created during signup.
 * Sets a 30-day free trial on the school record.
 */
export async function initializeFreeTrial(schoolId: number): Promise<void> {
  const trialStart = new Date();
  const trialEnd = new Date(trialStart.getTime() + 30 * 24 * 60 * 60 * 1000);

  // Update core columns always present, then attempt to set date/type columns
  // (they may be absent on older deployments — failures are intentionally swallowed)
  await query(
    `UPDATE schools
     SET
       subscription_status = 'trial',
       subscription_plan   = 'trial',
       updated_at          = NOW()
     WHERE id = ?`,
    [schoolId]
  );

  // Attempt to set extended trial columns (added via migration)
  await query(
    `UPDATE schools
     SET
       subscription_type  = 'trial',
       trial_start_date   = ?,
       trial_end_date     = ?,
       updated_at         = NOW()
     WHERE id = ?`,
    [trialStart, trialEnd, schoolId]
  ).catch(() => {
    // Columns may not exist yet — safe to ignore, trial will still function
  });
}

// ============================================
// ADMIN: ACTIVATE SUBSCRIPTION
// ============================================

export interface ActivateSubscriptionOpts {
  schoolId: number;
  type: 'monthly' | 'yearly';
  /** Override start date; defaults to NOW() */
  startDate?: Date;
}

export async function activateSubscription(opts: ActivateSubscriptionOpts): Promise<void> {
  const { schoolId, type } = opts;
  const start = opts.startDate ?? new Date();
  const months = type === 'yearly' ? 12 : 1;
  const end = new Date(start);
  end.setMonth(end.getMonth() + months);

  // 1. Always update core status column (present in all schema versions)
  await query(
    `UPDATE schools
     SET subscription_status = 'active', updated_at = NOW()
     WHERE id = ?`,
    [schoolId]
  );

  // 2. Update extended columns — wrapped in catch because older deployments
  //    that haven't run migration 017/018 may not have these columns yet.
  await query(
    `UPDATE schools
     SET
       subscription_type       = ?,
       trial_start_date        = NULL,
       trial_end_date          = NULL,
       subscription_start_date = ?,
       subscription_end_date   = ?,
       updated_at              = NOW()
     WHERE id = ?`,
    [type, start, end, schoolId]
  ).catch((err) => {
    console.warn('[Subscription] Extended column UPDATE skipped (run migration 018):', err?.code ?? err?.message);
  });
}

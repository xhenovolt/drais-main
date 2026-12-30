/**
 * What one school may open: the single decision used by the middleware (enforcement), the school menus and the
 * Control Center (preview). PURE and Edge-safe: no database here, see school-access.ts for where the facts come from.
 */
import type { ModuleCode } from '@/lib/school-modules-codes';
import { NON_SCHOOL_AUTH_PREFIXES } from '@/lib/routes/auth-scope';
import { UNGATED_BY_DESIGN, moduleForPath } from './route-map';
import { routeMatches } from './route-match';

export interface SchoolAccess {
  /** Features switched off, by an operator for this school ("school") or because the plan leaves them out ("plan"). */
  off: Array<{ code: ModuleCode; by: 'school' | 'plan' }>;
  /** Exact routes blocked on the school's plan. Each also blocks everything below it. */
  routes: string[];
}
export const OPEN_ACCESS: SchoolAccess = { off: [], routes: [] };

export type Decision = { allowed: true } | { allowed: false; module: ModuleCode | null; route: string | null };

/** Signing in, the home screen and the app's own plumbing. Blocking these would lock a school out completely. */
const ALWAYS_OPEN = [
  '/login', '/signup', '/auth', '/api/auth', '/forgot-password', '/reset-password', '/feature-blocked',
  '/unauthorized', '/forbidden', '/server-error', '/maintenance', '/not-implemented', '/school-selection', '/setup',
  '/api/schools/select', '/api/schools/available', '/api/schools/create', '/api/health', '/api/heartbeat', '/api/db-mode', '/api/version', '/api/desktop', '/api/feature-flags',
  '/api/admin/school-modules', '/api/school-config', '/api/school-info', '/api/system-status', '/api/profile', '/profile',
  '/download', '/api/downloads', '/api/localization', '/subscription', '/api/subscription',
];
/** Open themselves, while what is below them can still be blocked. */
const OPEN_EXACT = ['/dashboard', '/api/dashboard', '/api/dashboard/overview'];

export function isAlwaysOpen(pathname: string): boolean {
  const path = '/' + pathname.split(/[?#]/)[0].split('/').filter(Boolean).join('/');
  return path === '/' || OPEN_EXACT.includes(path) ||
    ALWAYS_OPEN.some((p) => routeMatches(p, path)) ||
    NON_SCHOOL_AUTH_PREFIXES.some((p) => routeMatches(p, path)) ||
    // Same depth only: the entry names one route, not a folder.
    Object.keys(UNGATED_BY_DESIGN).some((p) => routeMatches(p, path) && p.split('/').length === path.split('/').length);
}

export function decideAccess(pathname: string, access: SchoolAccess): Decision {
  if ((!access.off.length && !access.routes.length) || isAlwaysOpen(pathname)) return { allowed: true };
  const route = access.routes.find((r) => routeMatches(r, pathname));
  if (route) return { allowed: false, module: null, route };
  const feature = moduleForPath(pathname);
  return feature && access.off.some((o) => o.code === feature) ? { allowed: false, module: feature, route: null } : { allowed: true };
}

/** Which features a plan takes away: only when the plan is set to enforce its feature list. */
export function planOff(all: readonly ModuleCode[], features: unknown, enforce: unknown): ModuleCode[] {
  if (Number(enforce) !== 1 || !Array.isArray(features)) return [];
  return all.filter((c) => !features.includes(c));
}

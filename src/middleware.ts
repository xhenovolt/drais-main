import { NextRequest, NextResponse } from 'next/server';
import { NON_SCHOOL_AUTH_PREFIXES } from '@/lib/routes/auth-scope';
import { OPEN_ACCESS, decideAccess, isAlwaysOpen, type SchoolAccess } from '@/lib/modules/access';
import { actionFor, type RoleAccess } from '@/lib/rbac/role-access';
import { blockedWhileExpired, EXPIRED_MESSAGE } from '@/lib/subscriptions/rules';
import { downloadIn, fileAddress, headersForFile, headersForVisitor } from '@/lib/downloads/releases';
import { shouldEnforceForcedPasswordReset } from '@/lib/auth/password-reset-policy';

/**
 * DRAIS V1 Middleware
 * Handles session-based authentication and route protection
 */

// ============================================
// ROUTE CONFIGURATION
// ============================================

/**
 * Routes that are publicly accessible (don't require authentication)
 */
const PUBLIC_ROUTES = [
  '/',
  '/login',
  '/signup',
  '/auth/login',
  '/auth/signup',
  '/forgot-password',
  '/reset-password',
  '/unauthorized',
  '/forbidden',
  '/server-error',
  '/api/auth/login',
  '/api/auth/signup',
  '/api/auth/logout',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  // Public pre-login connection metadata; never exposes database credentials.
  '/api/db-mode',
  // First-run local-sqlite setup (Phase 7 sub-effort 41) — reached from the
  // login screen, before any session exists. /api/desktop/import-drs never
  // returns bundled passphrases to the client; see that route's own header.
  '/setup',
  '/api/desktop',
  // Reads only the caller's own session cookie; safe public (returns
  // impersonating:false when there's no session). Drives the control banner.
  '/api/auth/impersonation-status',
  '/api/health',
  '/api/feature-flags',
  // Get DRAIS apps: installers are for everyone, also before signing in.
  '/download',
  '/api/downloads',
  // A sample screen with made-up data that shows a theme. Framed by Settings and by the Control Center.
  '/theme-preview',
  // Pictures of the login pages, which are open to everyone.
  '/api/login-design',
  // Blank report designs that ship with DRAIS, needed by QR checks and parents. No school's data.
  '/api/drce/builtin',
  // Every surface owned by a DIFFERENT auth domain (Control Center, parent
  // portal) or authenticated per-request by key/token rather than a session
  // cookie. Single source of truth — see src/lib/routes/auth-scope.ts for why
  // this must not be re-listed by hand.
  ...NON_SCHOOL_AUTH_PREFIXES,
];

/**
 * Routes allowed during school setup (when setup_complete = false)
 */
const SETUP_ALLOWED_ROUTES = [
  '/dashboard',
  '/settings/school-setup',
  '/api/auth/logout',
  '/api/auth/me',
  '/api/settings/school',
  '/api/settings/school-setup',
];

/**
 * Session cookie name
 */
const SESSION_COOKIE_NAME = 'drais_session';

// ============================================
// RBAC ROUTE GUARDS
// Role checks use the `drais_role` cookie set at login.
// This is Edge-compatible (no DB calls needed).
// ============================================

/**
 * Routes that require specific roles.
 *
 * ⚠️ A STAND-IN ONLY. The real decision is step 0 of the middleware, from the person's roles in the database
 * (src/lib/rbac/role-access-server.ts). This list is used when that answer could not be had.
 *
 * The check below reads the `drais_role` cookie, which login sets with
 * `httpOnly: false` — deliberately, because middleware runs on the Edge runtime
 * and cannot open a database connection to resolve the real role. Anything the
 * browser can read, the browser can rewrite: `document.cookie = 'drais_role=Admin'`
 * passes every guard in this list.
 *
 * That is acceptable ONLY because it is not the thing standing between a user
 * and a privileged action. Authorization is enforced inside the route handlers
 * against the server-side session, via `checkPermission` / `checkAnyPermission`
 * from `src/lib/rbac.ts`, which resolve the user's real roles from the database
 * on every request and cannot be influenced by a cookie.
 *
 * What this list actually buys: a user who is not an administrator gets a clean
 * redirect instead of a page that loads and then 403s on every fetch.
 *
 * ➜ Adding a route here does NOT protect it. Add the permission check in the
 *   handler. Phase 1 (2026-08) closed 20 such handlers across 15 routes that
 *   were relying on this list alone.
 */
const ROLE_PROTECTED: { prefix: string; roles: string[] }[] = [
  { prefix: '/admin/users',   roles: ['Admin', 'Super Admin'] },
  { prefix: '/finance',       roles: ['Admin', 'Super Admin', 'Bursar'] },
  { prefix: '/api/admin',     roles: ['Admin', 'Super Admin'] },
  { prefix: '/api/finance',   roles: ['Admin', 'Super Admin', 'Bursar'] },
];

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Check if a route is public (doesn't require authentication)
 */
function isPublicRoute(pathname: string): boolean {
  // Exact matches or prefix matches
  if (PUBLIC_ROUTES.some(route => pathname === route || pathname.startsWith(route + '/'))) {
    return true;
  }

  // Prefix matches for auth routes
  if (pathname.startsWith('/auth/')) {
    return true;
  }

  // Static files
  if (
    pathname.startsWith('/_next/') ||
    pathname.startsWith('/static/') ||
    pathname.includes('.') // Files with extensions
  ) {
    return true;
  }

  return false;
}

/**
 * The report print page, opened from a QR code or the parents' portal: neither
 * has a staff sign-in. The page is an empty sheet; the marks come from
 * /api/verify/<token>/… and /api/portal/…, which check the token or the parent themselves.
 */
function isGuestReportPage(request: NextRequest): boolean {
  const { pathname, searchParams: q } = request.nextUrl;
  return pathname.startsWith('/print-snapshot/') && (Boolean(q.get('verify_token')) || q.get('parent') === '1');
}

/**
 * Check if a route is allowed during school setup
 */
function isAllowedDuringSetup(pathname: string): boolean {
  return SETUP_ALLOWED_ROUTES.some(route =>
    pathname === route ||
    pathname.startsWith(route + '/') ||
    pathname.startsWith(route + '?')
  );
}

/**
 * Create redirect response
 */
function createRedirect(request: NextRequest, destination: string, preserveQuery = false): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = destination;
  
  if (!preserveQuery) {
    url.search = '';
  }
  
  // Add redirect parameter for returning after login
  if (destination === '/login') {
    const currentPath = request.nextUrl.pathname;
    if (currentPath !== '/' && !isPublicRoute(currentPath)) {
      url.searchParams.set('redirect', currentPath);
    }
  }
  
  return NextResponse.redirect(url);
}

/**
 * Create JSON error response for API routes
 */
function createApiError(message: string, code: string, status: number): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: { message, code },
    },
    { status }
  );
}

// ============================================
// WHAT THE SCHOOL'S SUBSCRIPTION AND THE PERSON'S ROLES ALLOW
// ============================================

/** How long one session's answer is reused. A change in the Control Center reaches every school within this time. */
const ACCESS_TTL_MS = 20_000;
/** `role` is missing when the answer is unknown: then only the cookie guard below stands in for it. */
type Access = SchoolAccess & { role?: RoleAccess; refused?: Set<string>; /** The subscription has run out: look and pay, no changes. */ expired?: boolean };
const accessCache = new Map<string, { access: Access; until: number }>();

/**
 * The Edge runtime cannot open a database connection, so ask our own API, which resolves the school from the
 * real session (never from a cookie the browser can edit). If it cannot answer, the request continues: the
 * handlers still refuse disabled features themselves, and an outage here must not lock every school out.
 */
async function accessFor(request: NextRequest, token: string): Promise<Access> {
  const hit = accessCache.get(token);
  if (hit && hit.until > Date.now()) return hit.access;
  try {
    const res = await fetch(new URL('/api/auth/access', request.nextUrl.origin), {
      headers: { cookie: request.headers.get('cookie') ?? '' }, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401) return OPEN_ACCESS; // no valid session: the handler answers 401 itself
    if (!res.ok) throw new Error(`status ${res.status}`);
    const access = (await res.json()) as Access;
    if (!Array.isArray(access?.off) || !Array.isArray(access?.routes)) throw new Error('unexpected answer');
    if (Array.isArray(access.role?.refused)) access.refused = new Set(access.role.refused);
    if (accessCache.size > 5000) accessCache.clear();
    accessCache.set(token, { access, until: Date.now() + (access.expired ? 5_000 : ACCESS_TTL_MS) });
    return access;
  } catch (e) {
    console.error('[middleware] access check failed:', e instanceof Error ? e.message : e);
    return hit?.access ?? OPEN_ACCESS; // the last known answer is better than none
  }
}

/** A refusal when the school, or this person's roles, may not open this path, else null. */
function refuseIfBlocked(request: NextRequest, access: Access): NextResponse | null {
  const { pathname } = request.nextUrl;
  if (access.expired && blockedWhileExpired(request.method, pathname)) {
    return NextResponse.json({ success: false, error: EXPIRED_MESSAGE, message: EXPIRED_MESSAGE, code: 'SUBSCRIPTION_EXPIRED' }, { status: 402 });
  }
  const d = decideAccess(pathname, access);
  if (d.allowed !== false) {
    if (!access.refused?.size) return null;
    const action = actionFor(request.method, pathname);
    if (!action || !access.refused.has(action)) return null;
    if (pathname.startsWith('/api/')) {
      const message = 'Your role is not allowed to do this';
      return NextResponse.json({ success: false, error: message, message, code: 'ROLE_BLOCKED' }, { status: 403 });
    }
    const url = request.nextUrl.clone();
    url.pathname = '/feature-blocked';
    url.search = '?why=role';
    return NextResponse.redirect(url);
  }
  if (pathname.startsWith('/api/')) {
    return NextResponse.json(
      { error: "This is not part of your school's subscription", code: d.module ? 'MODULE_DISABLED' : 'ROUTE_BLOCKED', module: d.module },
      { status: 403 },
    );
  }
  const url = request.nextUrl.clone();
  url.pathname = '/feature-blocked';
  url.search = d.module ? `?feature=${d.module}` : '';
  return NextResponse.redirect(url);
}

// ============================================
// MIDDLEWARE
// ============================================

/**
 * Main middleware function
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isApiRoute = pathname.startsWith('/api/');

  // An app download: pass the file through, so the address stays DRAIS's own. On Vercel this is a rewrite, because
  // a function's time limit would cut a large file off on a slow connection.
  const download = downloadIn(pathname);
  if (download) {
    const address = await fileAddress(download);
    const headers = headersForFile(request.headers);
    if (address && process.env.VERCEL) return NextResponse.rewrite(address, { request: { headers } });
    // Next's own server re-encodes a rewritten address, which breaks its signature: stream the file instead.
    const file = address && await fetch(address, { headers, cache: 'no-store' }).catch(() => null);
    if (file && (file.ok || file.status === 304)) return new NextResponse(file.body, { status: file.status, headers: headersForVisitor(file.headers) });
    return NextResponse.redirect(new URL('/download?failed=1', request.url));
  }

  // ========================================
  // 0. SUBSCRIPTION AND ROLES
  // Before the public check: that one lets any path containing a "." through, which must not open a blocked route.
  // ========================================
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  let rolesKnown = false;
  if (token && !isAlwaysOpen(pathname) && !pathname.startsWith('/_next/')) {
    const access = await accessFor(request, token);
    rolesKnown = !!access.refused;
    const refused = refuseIfBlocked(request, access);
    if (refused) return refused;
  }

  // ========================================
  // 1. ALLOW PUBLIC ROUTES
  // ========================================
  if (isPublicRoute(pathname) || isGuestReportPage(request)) {
    return NextResponse.next();
  }

  // ========================================
  // 2. CHECK SESSION
  // ========================================
  const sessionToken = token;

  if (!sessionToken) {
    // No session - redirect to login or return 401 for API
    if (isApiRoute) {
      return createApiError('Unauthorized', 'UNAUTHORIZED', 401);
    }
    return createRedirect(request, '/login');
  }

  // ========================================
  // 3a. AUTHENTICATED USER ON AUTH PAGES
  // ========================================
  // If the user is already logged in, redirect them away from auth pages
  const authOnlyPaths = ['/login', '/signup', '/auth/login', '/auth/signup'];
  if (authOnlyPaths.includes(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }

  // ========================================
  // 3b. FORCE PASSWORD RESET CHECK
  // ========================================
  const forceReset = request.cookies.get('drais_force_reset')?.value;
  const isSetPasswordPage = pathname === '/auth/set-password';
  const isChangePasswordApi = pathname === '/api/auth/change-password';
  const isLogoutApi = pathname === '/api/auth/logout';

  const enforceForcedReset = shouldEnforceForcedPasswordReset();
  if (enforceForcedReset && forceReset === '1' && !isSetPasswordPage && !isChangePasswordApi && !isLogoutApi) {
    if (isApiRoute) {
      return NextResponse.json(
        { success: false, error: { message: 'Password change required', code: 'PASSWORD_RESET_REQUIRED' } },
        { status: 403 }
      );
    }
    const url = request.nextUrl.clone();
    url.pathname = '/auth/set-password';
    url.search   = '';
    return NextResponse.redirect(url);
  }

  // ========================================
  // 4. RBAC — ROLE-BASED ROUTE PROTECTION
  // ========================================
  const userRole = request.cookies.get('drais_role')?.value ?? '';

  // Step 0 has already decided from the real roles; the cookie is only the stand-in for when it could not.
  for (const guard of rolesKnown || isAlwaysOpen(pathname) ? [] : ROLE_PROTECTED) {
    if (pathname.startsWith(guard.prefix)) {
      // Compare role IDENTITY, not spelling. The cookie carries the role's
      // NAME as the school typed it, while the guards are written in slug
      // convention — so JIPRA's "SuperAdmin" never matched 'super_admin' and
      // its holder (Katiti Enoch, a genuine super admin whose session
      // resolves isSuperAdmin = TRUE and whose API access is unrestricted)
      // was bounced from the very screens he owns. A school naming its role
      // "Super Admin", "SuperAdmin" or "super-admin" must not change who can
      // get in, so strip separators from both sides before comparing.
      const roleKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
      const allowed = guard.roles.some(r => roleKey(r) === roleKey(userRole));
      if (!allowed) {
        if (isApiRoute) {
          return NextResponse.json(
            { success: false, error: { message: 'Forbidden', code: 'INSUFFICIENT_ROLE' } },
            { status: 403 },
          );
        }
        const url = request.nextUrl.clone();
        url.pathname = '/unauthorized';
        url.search   = '';
        return NextResponse.redirect(url);
      }
      break; // first match wins
    }
  }

  // ========================================
  // 3b. SESSION EXISTS - ALLOW REQUEST
  // ========================================
  // Note: Full session validation happens in API routes
  // The middleware only checks for cookie presence
  // This is optimal for Vercel Edge Runtime which has DB limitations
  
  // Add session info to request headers for downstream handlers
  const response = NextResponse.next();
  
  // Pass school_id from cookie to header for multi-tenant isolation
  const schoolId = request.cookies.get('drais_school_id')?.value;
  if (schoolId) {
    response.headers.set('x-school-id', schoolId);
  }

  return response;
}

// ============================================
// MIDDLEWARE CONFIG
// ============================================

/**
 * Configure which routes the middleware runs on
 * Excludes static files and Next.js internals
 */
export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder files
     * - iclock/ + api/zk-handler — ZKTeco ADMS device traffic. Excluded at the
     *   matcher so the middleware never even runs for an attendance device.
     *   The PUBLIC_ROUTES entry would be enough, but this path must not be one
     *   list edit away from breaking again: a device that receives a redirect
     *   drops the batch, and the loss is silent — no error surfaces anywhere in
     *   the app, attendance simply stops arriving. Belt and braces is correct
     *   here. See src/lib/routes/auth-scope.ts for the protocol reasoning.
     */
    '/((?!_next/static|_next/image|favicon.ico|public/|iclock/|m/[^/]+/iclock/|api/zk-handler).*)',
  ],
};


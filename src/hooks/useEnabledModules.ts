/**
 * Phase A — client hook for the current school's enabled modules.
 *
 * Components consume this hook to decide whether to render module-gated
 * UI (sidebar items, dashboard cards, action buttons). SWR caches the
 * response so navigating around does not refetch.
 *
 * The server-side gate is `requireModule` in `src/lib/auth/requireModule.ts`
 * — UI hiding alone is insufficient; APIs must enforce the gate too.
 * Phase F wires the gate into every gated route.
 */
import useSWR from 'swr';
import { useCallback, useMemo } from 'react';
import { OPEN_ACCESS, decideAccess, type SchoolAccess } from '@/lib/modules/access';
import type { RoleAccess } from '@/lib/rbac/role-access';
import { MODULE_CODES, type ModuleCode } from '@/lib/school-modules-codes';
import type { ModuleDescriptor } from '@/lib/school-modules';

interface ModuleApiRow {
  code:       ModuleCode;
  isEnabled:  boolean;
  enabledAt:  string | null;
  expiresAt:  string | null;
}

interface ModuleApiResponse {
  success:  boolean;
  schoolId: number;
  catalog:  ModuleDescriptor[];
  modules:  ModuleApiRow[];
  access:   SchoolAccess;
  role?:    RoleAccess;
}

const fetcher = (url: string) =>
  fetch(url, { credentials: 'same-origin' }).then(r => r.json());

export interface UseEnabledModulesResult {
  isLoading:   boolean;
  error:       Error | null;
  /** Set of currently-enabled module codes. Constant-time membership check. */
  enabled:     Set<ModuleCode>;
  /** Full catalog rows joined with per-school status. Sorted by category. */
  modules:     ModuleApiRow[];
  catalog:     ModuleDescriptor[];
  /** Imperative check: is this module enabled? */
  isEnabled:   (code: ModuleCode) => boolean;
  /** May this person open this page (school and roles)? True until the answer is known; the server decides for real. */
  canOpen:     (href: string) => boolean;
  /** A page normally kept for other roles that this person was allowed. */
  isShown:     (href: string) => boolean;
  /** Refetch — call after a toggle write. */
  refresh:     () => void;
}

export function useEnabledModules(): UseEnabledModulesResult {
  const { data, error, isLoading, mutate } = useSWR<ModuleApiResponse>(
    '/api/admin/school-modules',
    fetcher,
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );

  const enabled = useMemo(() => {
    // OPT-OUT: until we know a school's disabled modules, assume ALL are
    // enabled (show everything). The authoritative gate is server-side
    // (requireModule); fail-open here just avoids hiding the sidebar on a
    // slow/failed fetch. Once loaded, the set is "all except explicitly disabled".
    if (!data?.modules) return new Set<ModuleCode>(MODULE_CODES);
    const set = new Set<ModuleCode>();
    for (const m of data.modules) if (m.isEnabled) set.add(m.code);
    return set;
  }, [data]);

  const access = data?.access ?? OPEN_ACCESS;
  const role = data?.role;
  const page = (href: string) => 'PAGE ' + href.split(/[?#]/)[0];
  const refused = useMemo(() => new Set(role?.refused), [role]);
  const shown = useMemo(() => new Set(role?.shown), [role]);
  const canOpen = useCallback((href: string) => !refused.has(page(href)) && decideAccess(href, access).allowed, [access, refused]);
  const isShown = useCallback((href: string) => shown.has(page(href)), [shown]);

  return {
    isLoading,
    error:     error ? (error instanceof Error ? error : new Error(String(error))) : null,
    enabled,
    modules:   data?.modules ?? [],
    catalog:   data?.catalog ?? [],
    isEnabled: (code: ModuleCode) => enabled.has(code),
    canOpen,
    isShown,
    refresh:   () => { mutate(); },
  };
}

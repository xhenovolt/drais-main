'use client';

/** The school app's menu for the signed-in person. Used by the sidebar and by the menu across the top. */
import { useMemo } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { getNavigationItems, filterMenuByRole } from '@/lib/navigationConfig';
import { useAuth } from '@/contexts/AuthContext';
import { useEnabledModules } from '@/hooks/useEnabledModules';

export function useNavItems() {
  const { t, lang } = useI18n();
  const { user } = useAuth() || {};
  const { enabled: enabledModules, canOpen, isShown } = useEnabledModules();

  const navigationItems = useMemo(() => {
    // Forward the fallback into t() — the new I18nProvider signature uses
    // it on dictionary miss to prevent raw key paths leaking to the UI.
    const tWrapper = (key: string, fallback?: string) => t(key, fallback);
    const items    = getNavigationItems(tWrapper, lang);
    // Deliberately the SAME nav regardless of DB mode (user's explicit call,
    // Phase 7 sub-effort 27 — reverting sub-effort 26's local-sqlite-only
    // filtering). A page that doesn't work offline now says so clearly
    // instead (OfflineUnavailableGate in src/app/layout.tsx) rather than
    // being hidden from the menu or left silently blank.
    if (!user) return items;
    const hasRole = (slug: string) => {
      if (!user.roles) return false;
      return typeof user.roles[0] === 'string'
        ? (user.roles as string[]).some(r => r.toLowerCase() === slug.toLowerCase())
        : (user.roles as any[]).some((r: any) => (r.slug || r.name || '').toLowerCase() === slug.toLowerCase());
    };
    return filterMenuByRole(items, hasRole, !!user.isSuperAdmin, enabledModules, canOpen, isShown);
  }, [t, lang, user, enabledModules, canOpen, isShown]);

  return navigationItems;
}

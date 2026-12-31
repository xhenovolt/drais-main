'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { BrandBadge, BrandLockup } from '@/components/brand/Logo';
import type { MenuItem } from '@/lib/navigationConfig';
import { useSchoolConfig } from '@/hooks/useSchoolConfig';
import { useNavItems } from '@/hooks/useNavItems';
import { useThemeStore } from '@/hooks/useThemeStore';

/**
 * Enterprise Sidebar — Desktop only (hidden on mobile).
 * Reads navigation from navigationConfig — no hardcoded routes.
 * Features: role-based filtering, active-route highlight, smooth group collapse.
 */
export const Sidebar = () => {
  const pathname = usePathname();
  const { t } = useI18n();
  const { school } = useSchoolConfig();
  const navigationItems = useNavItems();
  // The "mini" layout: icons only, opening over the page while pointed at or used by keyboard.
  const mini = useThemeStore((st) => st.school?.look?.layout === 'mini');
  const [peek, setPeek] = useState(false);
  const slim = mini && !peek;

  // Determine which groups should start expanded (ones that contain the current path)
  const defaultExpanded = useMemo(() => {
    const expanded = new Set<string>();
    // Restore from localStorage
    try {
      const stored = localStorage.getItem('drais-sidebar-expanded');
      if (stored) {
        const parsed = JSON.parse(stored) as string[];
        parsed.forEach(k => expanded.add(k));
      }
    } catch {}
    // Always expand groups containing the active route
    for (const item of navigationItems) {
      if (item.children?.some(c => c.href && (pathname === c.href || pathname.startsWith(c.href + '/')))) {
        expanded.add(item.key);
      }
    }
    return expanded;
  }, [navigationItems, pathname]);

  const [expanded, setExpanded] = useState<Set<string>>(defaultExpanded);

  // Sync expanded state to localStorage
  useEffect(() => {
    try { localStorage.setItem('drais-sidebar-expanded', JSON.stringify(Array.from(expanded))); } catch {}
  }, [expanded]);

  const toggle = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) { next.delete(key); } else { next.add(key); }
      return next;
    });
  };

  const isActive = (href?: string) =>
    !!href && (pathname === href || pathname.startsWith(href + '/'));

  const hasActiveChild = (item: MenuItem) =>
    item.children?.some(c => isActive(c.href)) ?? false;

  const renderItem = (item: MenuItem) => {
    const active      = isActive(item.href);
    const childActive = hasActiveChild(item);
    const open        = expanded.has(item.key);

    if (item.href && !item.children?.length) {
      // Leaf link
      return (
        <Link
          key={item.key}
          href={item.href}
          title={slim ? item.label : undefined}
          aria-label={slim ? item.label : undefined}
          className={`group flex items-center gap-2.5 px-3 py-2 ${slim ? 'justify-center' : ''} rounded-lg text-sm transition-all ${
            active
              ? 'bg-primary/10 text-primary font-semibold border-s-2 border-primary'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/50 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <span className="flex-shrink-0 w-4 h-4 flex items-center justify-center">{item.icon}</span>
          {!slim && <span className="flex-1 truncate">{item.label}</span>}
        </Link>
      );
    }

    if (slim) {
      return (
        <button key={item.key} onClick={() => { setPeek(true); setExpanded((p) => new Set(p).add(item.key)); }} title={item.label} aria-label={item.label}
          className={`flex w-full items-center justify-center rounded-lg py-2.5 ${childActive ? 'bg-primary/10 text-primary' : 'text-slate-600 dark:text-slate-400'}`}>
          {item.icon}
        </button>
      );
    }

    // Group with children
    return (
      <div key={item.key} className="space-y-0.5">
        <button
          onClick={() => toggle(item.key)}
          className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all text-start ${
            childActive || open
              ? 'text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-700/40'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/30 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <span className={`flex-shrink-0 w-4 h-4 flex items-center justify-center ${childActive ? 'text-primary' : ''}`}>
            {item.icon}
          </span>
          <span className="flex-1 truncate font-medium">{item.label}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 flex-shrink-0 transition-transform text-slate-400 ${open ? '-rotate-180' : ''}`}
          />
        </button>

        {open && item.children && (
          <div className="ms-3 ps-3 border-s border-slate-200 dark:border-slate-700 space-y-0.5">
            {item.children.map(child => {
              const childIsActive = isActive(child.href);
              return (
                <Link
                  key={child.key}
                  href={child.href || '#'}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[13px] transition-all ${
                    childIsActive
                      ? 'bg-primary/10 text-primary font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700/40 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex-shrink-0 w-3.5 h-3.5 flex items-center justify-center">{child.icon}</span>
                  <span className="truncate">{child.label}</span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      data-surface="sidebar"
      {...(mini ? {
        onMouseEnter: () => setPeek(true),
        onMouseLeave: () => setPeek(false),
        onFocus: () => setPeek(true),
        onBlur: (e: React.FocusEvent<HTMLElement>) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPeek(false); },
      } : {})}
      className={`hidden md:flex flex-col h-full bg-white dark:bg-slate-900 border-e border-slate-200 dark:border-slate-800 flex-shrink-0 ${
        mini ? `absolute inset-y-0 start-0 z-40 ${slim ? 'w-16' : 'w-60 shadow-xl'}` : 'w-60'}`}
    >
      {/* Logo */}
      <div className={`py-4 border-b border-slate-200 dark:border-slate-800 ${slim ? 'flex justify-center' : 'px-4'}`}>
        {slim ? <BrandBadge size={34} /> : <BrandLockup size={34} subtitle={school?.name ?? t('shell.schoolOs', 'School OS')} />}
      </div>

      {/* Nav — scrollable */}
      <nav className="flex-1 overflow-y-auto px-2 py-3 space-y-0.5 custom-scroll">
        {navigationItems.length > 0
          ? navigationItems.map(item => renderItem(item))
          : <p className="text-xs text-slate-400 px-3 py-2">{t('shell.noModules', 'No modules available')}</p>
        }
      </nav>

      {/* Footer */}
      {school && !slim && (
        <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate">{school.name}</div>
          <div className="text-xs text-slate-400 dark:text-slate-500">{t('shell.multiTenant', 'Multi-tenant · DRAIS v4')}</div>
        </div>
      )}
    </aside>
  );
};

'use client';

import React, { useState, ReactNode } from 'react';
import { Topbar } from './Topbar';
import { Sidebar } from './Sidebar';
import { BottomNav } from './BottomNav';
import { MobileDrawer } from './MobileDrawer';
import { SubscriptionBanner } from './SubscriptionBanner';
import { CapacityBanner } from './CapacityBanner';
import MaintenanceBanner from './MaintenanceBanner';
import { SchoolThemeApplier } from '@/components/theme/SchoolThemeApplier';
import { TopMenu } from './TopMenu';
import { useThemeStore } from '@/hooks/useThemeStore';
import { useRouteValidator } from '@/hooks/useRouteValidator';

interface MainLayoutProps {
  children: ReactNode;
}

/**
 * GLOBAL LAYOUT ARCHITECTURE
 *
 * Desktop (lg+): Topbar + Sidebar (left) + Content
 *                The school's look can change this: a small sidebar, a menu across the top
 *                instead of the sidebar, a header that scrolls away, or a centred page.
 * Mobile (<lg):  NO Topbar — Bottom Navigation (4 items + More drawer)
 *
 * RULES:
 * - Topbar NEVER visible on mobile (hidden lg:block)
 * - BottomNav ALWAYS visible on mobile (lg:hidden)
 * - Sidebar NEVER visible on mobile
 * - Content bottom-padded on mobile to clear BottomNav
 * - No horizontal scroll (overflow-x: hidden via globals.css)
 */
export const MainLayout = ({ children }: MainLayoutProps) => {
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  const look = useThemeStore((s) => s.school?.look);
  const across = look?.layout === 'horizontal';
  const scrolls = look?.header === 'static';

  // Monitor route validity on app startup
  useRouteValidator();

  return (
    <div data-app-shell className="app-backdrop flex flex-col h-screen bg-gray-50 dark:bg-gray-900 overflow-x-hidden">
      {/* Platform maintenance notice (Phase 23) — spans the full width on top. */}
      <MaintenanceBanner />
      {/* Apply this school's brand theme (Phase 3) as the baseline for staff UI. */}
      <SchoolThemeApplier />
      {/* MOBILE DRAWER (full-screen, triggered by BottomNav "More") */}
      <MobileDrawer
        isOpen={mobileDrawerOpen}
        onClose={() => setMobileDrawerOpen(false)}
      />

      {/* TOPBAR — Desktop only (hidden on mobile) */}
      {!scrolls && (
        <div className="relative hidden lg:block has-[.top-menu-panel]:z-[60]">
          <Topbar onMenuClick={() => setMobileDrawerOpen(true)} />
          {across && <TopMenu />}
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <div className="relative flex flex-1 overflow-hidden">
        {/* SIDEBAR — Desktop only */}
        {!across && (
          <div className={`hidden lg:flex lg:flex-shrink-0 ${look ? (look.frame === 'floating' ? (look.layout === 'mini' ? 'lg:w-[4.75rem] lg:pe-3' : 'lg:w-[15.75rem] lg:pe-3') : look.layout === 'mini' ? 'lg:w-16' : 'lg:w-60') : 'lg:w-64'}`}>
            <Sidebar />
          </div>
        )}

        {/* CONTENT — Scrollable, padded bottom on mobile for BottomNav */}
        <main className={`flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0 ${look ? '' : 'lg:pt-16'}`}>
          {scrolls && (
            <div className="relative z-30 hidden lg:block has-[.top-menu-panel]:z-[60]">
              <Topbar onMenuClick={() => setMobileDrawerOpen(true)} />
              {across && <TopMenu />}
            </div>
          )}
          <SubscriptionBanner />
          {/* Running out of TIME vs running out of ROOM — both can be true at
              once and the remedies differ, so they are separate bars. */}
          <CapacityBanner />
          <div className="app-content">{children}</div>
        </main>
      </div>

      {/* BOTTOM NAVIGATION — Mobile only (4 items: Dashboard, Students, Attendance, More) */}
      <BottomNav onMoreClick={() => setMobileDrawerOpen(true)} />
    </div>
  );
};

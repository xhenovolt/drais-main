'use client';

/**
 * DRAIS Control Center shell — the Xhenvolt operating console.
 * It shares the main app's look (control-theme.css): same logo, blue, cards and
 * sidebar. The "Control Center" name and the "Xhenvolt internal" tag in the header
 * tell an operator which one they are in. Session checks hit
 * /api/control-center/auth — never the school session.
 *
 * Navigation: a grouped sidebar on desktop (lg+), a 3-item bottom nav plus a
 * "More" drawer on mobile — replaces the old horizontally-scrolling topbar,
 * which stopped scaling once the link count grew.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { canOpenPath, controlCan } from '@/lib/control/permissions';
import { BrandLockup } from '@/components/brand/Logo';
import { ControlAccessProvider } from '@/components/control/ControlAccess';
import { ShieldCheck, LayoutDashboard, School, Activity, ScrollText, Users, HardDrive, CreditCard, TrendingUp, LogOut, Loader2, Monitor, Sun, Moon, Contrast, MessageSquare, Send, BookOpen, Lock, KeyRound, BadgeCheck, Menu, X, BarChart3, PenSquare, ShieldOff, Cloud, Database, Wallet, CalendarClock, Receipt, Settings, Banknote } from 'lucide-react';
import './control-theme.css';

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; perm?: string };
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Overview',
    items: [
      { href: '/control/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      // Everybody: their own pay. Super admins also pay staff here.
      { href: '/control/pay', label: 'Pay', icon: Banknote },
    ],
  },
  {
    label: 'Schools',
    items: [
      { href: '/control/schools', label: 'Schools', icon: School },
      { href: '/control/devices', label: 'Devices', icon: HardDrive },
      { href: '/control/plans', label: 'Plans', icon: CreditCard },
      { href: '/control/subscriptions', label: 'Subscriptions', icon: CalendarClock },
      { href: '/control/payments', label: 'Payments', icon: CreditCard },
      { href: '/control/wallet', label: 'Balance & Withdrawals', icon: Wallet },
      { href: '/control/bills', label: 'Bills & Airtime', icon: Receipt },
      { href: '/control/id-cards/watermark', label: 'ID Card Watermark', icon: BadgeCheck },
    ],
  },
  {
    label: 'Messaging',
    items: [
      { href: '/control/sms', label: 'SMS', icon: MessageSquare },
      { href: '/control/sms/compose', label: 'Compose SMS', icon: PenSquare, perm: 'sms.send' },
      { href: '/control/sms/accounting', label: 'SMS Accounting', icon: BarChart3 },
      { href: '/control/sms/providers', label: 'SMS Providers', icon: ShieldCheck },
      { href: '/control/sms/routing', label: 'School SMS Routing', icon: Send },
      { href: '/control/sms/pricing', label: 'SMS Pricing & Top-ups', icon: CreditCard },
      // Distinct from SMS (billing/quota economics): Comms is cross-channel
      // message oversight (delivery/history), starting with WhatsApp.
      { href: '/control/comm', label: 'Comms', icon: Send },
    ],
  },
  {
    label: 'Monitoring',
    items: [
      { href: '/control/bi', label: 'Business', icon: TrendingUp },
      { href: '/control/system-health', label: 'System Health', icon: Activity },
      // Distinct from System Health (current metrics): Sentinel is the
      // incident-detection, self-monitoring, and SMS-alerting layer.
      { href: '/control/sentinel', label: 'Sentinel', icon: ShieldCheck },
    ],
  },
  {
    label: 'Access & security',
    items: [
      { href: '/control/operators', label: 'Operators', icon: Users },
      { href: '/control/sessions', label: 'Sessions', icon: Monitor },
      // Placed next to Operators, not under Schools: an operator looking for
      // "someone cannot sign in" reaches for people, not for a school record.
      { href: '/control/user-locks', label: 'Account Locks', icon: Lock },
      { href: '/control/database-settings', label: 'Database Access', icon: KeyRound },
      { href: '/control/migrations', label: 'Migrations', icon: Database },
      { href: '/control/storage', label: 'Cloud Storage', icon: Cloud },
      { href: '/control/audit', label: 'Audit Log', icon: ScrollText },
      { href: '/control/settings', label: 'Settings', icon: Settings },
    ],
  },
  {
    label: 'Help',
    items: [
      { href: '/control/docs', label: 'Docs', icon: BookOpen },
    ],
  },
];

// Bottom nav (mobile) surfaces only the highest-traffic destinations;
// everything else lives behind "More".
const MOBILE_PRIMARY_HREFS = ['/control/dashboard', '/control/schools', '/control/sms'];

/** The menu this operator may use: links they cannot open are not shown at all. */
function navFor(user: any) {
  return NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => canOpenPath(user, i.href) && (!i.perm || controlCan(user, i.perm))) }))
    .filter((g) => g.items.length);
}

/** Active link = the longest matching href, so /control/sms/compose does not also light up SMS. */
function activeHref(groups: { items: NavItem[] }[], pathname: string): string | null {
  let best: string | null = null;
  for (const g of groups) for (const i of g.items) if ((pathname === i.href || pathname.startsWith(`${i.href}/`)) && (!best || i.href.length > best.length)) best = i.href;
  return best;
}

function NavLinks({ onNavigate, pathname, groups }: { onNavigate?: () => void; pathname: string; groups: { label: string; items: NavItem[] }[] }) {
  const active = activeHref(groups, pathname);
  return (
    <nav className="px-2 py-3 space-y-5">
      {groups.map((group) => (
        <div key={group.label}>
          <div className="px-2 mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{group.label}</div>
          <div className="space-y-0.5">
            {group.items.map(({ href, label, icon: Icon }) => (
              <Link
                key={href} href={href} onClick={onNavigate}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-all ${
                  active === href
                    ? 'bg-indigo-500/10 text-indigo-400 font-semibold border-s-2 border-indigo-500'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/50'}`}
              >
                <Icon className="w-4 h-4 shrink-0" /> <span className="truncate">{label}</span>
              </Link>
            ))}
          </div>
        </div>
      ))}
    </nav>
  );
}

export default function ControlLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [state, setState] = useState<'loading' | 'anon' | 'authed'>('loading');
  const [user, setUser] = useState<any>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Theme: light like DRAIS unless this operator picked another. Kept per browser.
  const [theme, setTheme] = useState<'system' | 'light' | 'dark' | 'contrast'>('light');
  // 'system' is resolved to a concrete light/dark in JS so the CSS only needs
  // light + contrast blocks (no media-query duplication).
  const [resolved, setResolved] = useState<'light' | 'dark' | 'contrast'>('light');
  useEffect(() => {
    const saved = (typeof localStorage !== 'undefined' && localStorage.getItem('drais_control_theme')) as any;
    if (saved) setTheme(saved);
  }, []);
  useEffect(() => {
    if (theme !== 'system') { setResolved(theme); return; }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => setResolved(mq.matches ? 'dark' : 'light');
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  // Components shared with the school app (Backup) follow the page's `dark` class.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.classList.contains('dark');
    root.classList.toggle('dark', resolved !== 'light');
    return () => { root.classList.toggle('dark', before); };
  }, [resolved]);
  const cycleTheme = useCallback(() => {
    setTheme((t) => {
      const order = ['system', 'light', 'dark', 'contrast'] as const;
      const next = order[(order.indexOf(t) + 1) % order.length];
      try { localStorage.setItem('drais_control_theme', next); } catch { /* ignore */ }
      return next;
    });
  }, []);

  useEffect(() => { setDrawerOpen(false); }, [pathname]);

  // Signed in without the dashboard (e.g. a support or finance operator): land on
  // the first area they can use rather than on a "no access" panel.
  useEffect(() => {
    if (state !== 'authed' || pathname !== '/control/dashboard' || canOpenPath(user, pathname)) return;
    const first = navFor(user).flatMap((g) => g.items)[0]?.href;
    if (first) router.replace(first);
  }, [state, user, pathname, router]);

  const check = useCallback(async () => {
    try {
      const r = await fetch('/api/control-center/auth', { cache: 'no-store' });
      const j = await r.json();
      if (j.authenticated) { setUser(j.user); setState('authed'); }
      else {
        setState('anon');
        if (pathname !== '/control') router.replace('/control');
      }
    } catch { setState('anon'); }
  }, [pathname, router]);
  useEffect(() => { check(); }, [check]);

  const logout = useCallback(async () => {
    await fetch('/api/control-center/auth', { method: 'DELETE' });
    router.replace('/control');
    setState('anon'); setUser(null);
  }, [router]);

  // The entry page (/control) renders its own setup/login card unauthenticated.
  if (pathname === '/control') return <div data-theme={resolved} className="ctl min-h-screen">{children}</div>;

  if (state === 'loading') {
    return <div data-theme={resolved} className="ctl min-h-screen flex items-center justify-center"><Loader2 className="w-7 h-7 animate-spin text-indigo-400" /></div>;
  }
  if (state === 'anon') return null; // redirecting

  const groups = navFor(user);
  const flatNav = groups.flatMap((g) => g.items);
  const firstAllowed = flatNav[0]?.href ?? '/control/sessions';
  // Typed or bookmarked a page outside this operator's permissions: say so
  // instead of rendering a page whose every request would be refused.
  const navItem = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.perm && (pathname === i.href || pathname.startsWith(`${i.href}/`)));
  const blocked = !canOpenPath(user, pathname) || (!!navItem?.perm && !controlCan(user, navItem.perm));
  const roleLabel = user?.role === 'XHENVOLT_SUPER_ADMIN' ? 'Super admin' : user?.school_scope ? 'Limited to some schools' : (user?.role || '').replace('XHENVOLT_', '').toLowerCase();
  const mobilePrimary = (MOBILE_PRIMARY_HREFS.map((href) => flatNav.find((i) => i.href === href)).filter(Boolean) as typeof flatNav).concat(flatNav).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3);

  return (
    <div data-theme={resolved} className="ctl min-h-screen control-print-area [--ctl-header-h:3.5rem]">
      {/* Scrolling model: the DOCUMENT scrolls (so printing and window scroll keep
          working); the header and the desktop sidebar are position: sticky against it.
          --ctl-header-h is the one height both are derived from. Sticky only works
          because globals.css clips overflow with `clip`, not `hidden` — see there. */}
      {/* Top chrome — branding, theme, sign out. Navigation lives in the
          sidebar (desktop) / bottom nav (mobile) below, not here. */}
      <header className="no-print border-b border-slate-800 bg-slate-900 shadow-sm sticky top-0 z-40">
        <div className="w-full px-3 sm:px-4 h-[var(--ctl-header-h)] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
            <BrandLockup size={34} subtitle="Control Center" />
            <span className="hidden md:inline text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 font-semibold uppercase shrink-0">Xhenvolt internal</span>
          </div>
          <div className="flex items-center gap-2 sm:gap-3 text-sm shrink-0">
            <span className="text-slate-400 hidden lg:inline">{user?.name} · <span className="text-slate-500 capitalize">{roleLabel}</span></span>
            <button onClick={cycleTheme} title={`Theme: ${theme} (click to change)`}
              className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-slate-300 hover:bg-slate-800/60 text-xs capitalize">
              {theme === 'system' ? <Monitor className="w-3.5 h-3.5" /> : theme === 'light' ? <Sun className="w-3.5 h-3.5" /> : theme === 'contrast' ? <Contrast className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{theme}</span>
            </button>
            <button onClick={logout} title="Sign out" className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-slate-300 hover:bg-slate-800/60 text-xs"><LogOut className="w-3.5 h-3.5" /><span className="hidden sm:inline">Sign out</span></button>
          </div>
        </div>
      </header>

      <div className="flex">
        {/* Desktop sidebar — grouped, sticky under the header, its own scroll.
            Exactly the visible height below the header (self-start stops the flex row
            stretching it to the page's height): a sidebar as tall as a long page has
            nowhere to stick, and one taller than the viewport hides its last links. */}
        <aside className="no-print hidden lg:block self-start w-64 shrink-0 border-r border-slate-800 bg-slate-900 sticky top-[var(--ctl-header-h)] h-[calc(100dvh-var(--ctl-header-h))] overflow-y-auto overscroll-contain">
          <NavLinks pathname={pathname} groups={groups} />
        </aside>

        <main className="flex-1 min-w-0 max-w-7xl mx-auto px-4 py-6 pb-20 lg:pb-6">
          <ControlAccessProvider user={user}>
            {blocked ? (
              <div className="max-w-md mx-auto mt-16 text-center rounded-2xl border border-slate-800 bg-slate-900/60 p-8">
                <ShieldOff className="w-10 h-10 mx-auto text-slate-500" />
                <h1 className="mt-3 text-lg font-semibold">You do not have access to this page</h1>
                <p className="mt-1 text-sm text-slate-400">Contact the SuperAdmin for more clarity.</p>
                <Link href={firstAllowed} className="inline-block mt-5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm text-white">Go to an area you can use</Link>
              </div>
            ) : children}
          </ControlAccessProvider>
        </main>
      </div>

      {/* Mobile bottom nav — 3 highest-traffic links plus "More". */}
      <nav className="no-print lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-800 bg-slate-900/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-4">
          {mobilePrimary.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href}
              className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${
                activeHref(groups, pathname) === href ? 'text-indigo-300' : 'text-slate-400'}`}>
              <Icon className="w-5 h-5" /> {label}
            </Link>
          ))}
          <button onClick={() => setDrawerOpen(true)}
            className={`flex flex-col items-center gap-0.5 py-2 text-[11px] ${drawerOpen ? 'text-indigo-300' : 'text-slate-400'}`}>
            <Menu className="w-5 h-5" /> More
          </button>
        </div>
      </nav>

      {/* Mobile "More" drawer — the full grouped nav, off the bottom bar. */}
      {drawerOpen && (
        <div className="no-print lg:hidden fixed inset-0 z-50 flex justify-end">
          <div className="modal-overlay absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <div className="relative w-72 max-w-[85vw] h-full bg-slate-900 border-l border-slate-800 overflow-y-auto">
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-800">
              <span className="text-sm font-semibold">Menu</span>
              <button onClick={() => setDrawerOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-800"><X className="w-4 h-4" /></button>
            </div>
            <NavLinks pathname={pathname} groups={groups} onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      )}
    </div>
  );
}

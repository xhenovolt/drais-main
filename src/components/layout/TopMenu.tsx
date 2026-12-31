'use client';

/**
 * The menu across the top, for looks with the "horizontal" layout. Desktop only: phones keep the
 * bottom bar and the drawer. Same items as the sidebar. What does not fit goes under "More".
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useNavItems } from '@/hooks/useNavItems';
import type { MenuItem } from '@/lib/navigationConfig';

const MORE_WIDTH = 104;

export function TopMenu() {
  const { t } = useI18n();
  const items = useNavItems();
  const pathname = usePathname();
  const bar = useRef<HTMLElement | null>(null);
  const ruler = useRef<HTMLDivElement | null>(null);
  const [fits, setFits] = useState(items.length);
  const [open, setOpen] = useState<string | null>(null);

  useLayoutEffect(() => {
    if (!bar.current || !ruler.current) return;
    const measure = () => {
      const room = bar.current!.clientWidth - 24;
      const widths = [...ruler.current!.children].map((c) => (c as HTMLElement).offsetWidth + 4);
      if (widths.reduce((a, b) => a + b, 0) <= room) { setFits(widths.length); return; }
      let used = MORE_WIDTH; let n = 0;
      for (const w of widths) { if (used + w > room) break; used += w; n++; }
      setFits(n);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(bar.current); ro.observe(ruler.current);
    return () => ro.disconnect();
  }, [items]);

  useEffect(() => { setOpen(null); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const isActive = (href?: string) => !!href && (pathname === href || pathname.startsWith(href + '/'));
  const activeIn = (i: MenuItem) => isActive(i.href) || !!i.children?.some((c) => isActive(c.href));
  const tab = (on: boolean) => `flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-primary/10 font-semibold text-primary' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/50 dark:hover:text-slate-100'}`;
  const row = (on: boolean) => `flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] ${on ? 'bg-primary/10 font-semibold text-primary' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700/50 dark:hover:text-slate-100'}`;
  const panel = 'top-menu-panel absolute top-full z-50 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-800';
  const link = (c: MenuItem) => (
    <Link key={c.key} href={c.href || '#'} onClick={() => setOpen(null)} className={row(isActive(c.href))}>
      <span className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center">{c.icon}</span><span className="truncate">{c.label}</span>
    </Link>
  );
  const button = (key: string, on: boolean, icon: React.ReactNode, label: string) => (
    <button type="button" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)} className={tab(on || open === key)}>
      <span className="flex h-4 w-4 items-center justify-center">{icon}</span>{label}<ChevronDown className={`h-3.5 w-3.5 opacity-60 ${open === key ? 'rotate-180' : ''}`} />
    </button>
  );

  const rest = items.slice(fits);
  return (
    <nav ref={bar} data-surface="sidebar" aria-label={t('shell.mainMenu', 'Main menu')} className="relative border-b border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center gap-1">
        {items.slice(0, fits).map((i) => (!i.children?.length
          ? <Link key={i.key} href={i.href || '#'} className={tab(isActive(i.href))}><span className="flex h-4 w-4 items-center justify-center">{i.icon}</span>{i.label}</Link>
          : (
            <div key={i.key} className="relative">
              {button(i.key, activeIn(i), i.icon, i.label)}
              {open === i.key && <div className={`${panel} start-0 grid w-max max-w-[36rem] gap-0.5 ${i.children.length > 8 ? 'grid-cols-2' : 'min-w-[13rem]'}`}>{i.children.map(link)}</div>}
            </div>
          )))}
        {rest.length > 0 && (
          <div className="ms-auto">
            {button('more', rest.some(activeIn), <MoreHorizontal className="h-4 w-4" />, t('shell.more', 'More'))}
            {open === 'more' && (
              <div className={`${panel} end-3 w-[min(60rem,calc(100vw-3rem))] columns-3 gap-4 xl:columns-4`}>
                {rest.map((i) => (
                  <div key={i.key} className="mb-3 break-inside-avoid">
                    {i.children?.length ? <><p className="px-2.5 pb-1 text-xs font-semibold text-slate-500 dark:text-slate-400">{i.label}</p>{i.children.map(link)}</> : link(i)}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {/* Widths are measured on this hidden copy, so nothing jumps when the window changes size. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden"><div ref={ruler} className="invisible flex w-max gap-1">
        {items.map((i) => <span key={i.key} className={tab(true)}><span className="h-4 w-4" />{i.label}{i.children?.length ? <span className="h-3.5 w-3.5" /> : null}</span>)}
      </div></div>
    </nav>
  );
}

'use client';
/**
 * Holiday greeting, countdown to reopening and a short look back at last term.
 * Shows nothing on normal school days, and nothing if the status cannot be loaded.
 */
import React from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Award, CalendarDays, Flag, Gift, Moon, PartyPopper, Sun, TrendingUp, Users } from 'lucide-react';
import OpeningDayForecast from '@/components/attendance/OpeningDayForecast';
import { useI18n } from '@/components/i18n/I18nProvider';
import { usePublicHolidayName } from '@/hooks/usePublicHolidayName';
import type { Greeting, HolidayState, Improved } from '@/lib/attendance/insights/holiday';
import type { TermRecap } from '@/lib/attendance/insights/holiday-data';

type Data = Omit<HolidayState, 'lastTerm'> & {
  recap?: (Omit<TermRecap, 'improved' | 'improvedStaff'> & { improved: Improved[] | null; improvedStaff: Improved[] | null }) | null;
  ownClassesOnly?: boolean; canSetDates?: boolean;
};

const ICON: Record<Greeting, React.ElementType> = {
  christmas: Gift, newYear: PartyPopper, easter: Sun, eid: Moon, independence: Flag, general: Sun,
};

const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('Failed to load');
  return res.json();
};

export default function HolidayBanner() {
  const { t, formatDate, formatNumber, formatPercent } = useI18n();
  const holidayName = usePublicHolidayName();
  const { data } = useSWR<Data>('/api/attendance/holiday-status', fetcher, { refreshInterval: 3_600_000, shouldRetryOnError: false });
  if (!data || data.kind === 'none') return null;

  const greeting: Record<Greeting, string> = {
    christmas: t('holidayBanner.christmas'), newYear: t('holidayBanner.newYear'), easter: t('holidayBanner.easter'),
    eid: t('holidayBanner.eid'), independence: t('holidayBanner.independence'), general: t('holidayBanner.general'),
  };
  const Icon = ICON[data.greeting];
  const rate = (n: number) => formatPercent(n, false, 1);
  const date = data.reopens && formatDate(new Date(`${data.reopens}T00:00:00`), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const likely = data.reopenSource !== 'system'; // not a date this school has set
  const { recap } = data;

  const box = (icon: React.ReactNode, title: string, body: React.ReactNode) => (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-300">{icon} {title}</p>
      {body}
    </div>
  );
  const people = (list: Improved[]) => (list.length === 0 ? <p className="text-sm text-slate-500">{t('holidayBanner.none')}</p> : (
    <ol className="space-y-1.5 text-sm">
      {list.map((p, i) => (
        <li key={i}>
          <span className="font-medium text-slate-800 dark:text-slate-100">{p.name}</span>
          {p.className && <span className="text-slate-500"> · {p.className}</span>}
          <span className="block text-xs tabular-nums text-emerald-700 dark:text-emerald-400">{t('holidayBanner.change', { from: rate(p.from), to: rate(p.to) })}</span>
        </li>
      ))}
    </ol>
  ));

  return (
    <section aria-label={greeting[data.greeting]} className="overflow-hidden rounded-2xl border border-indigo-200 dark:border-indigo-900 bg-white dark:bg-slate-900">
      <div className="flex flex-col gap-4 bg-gradient-to-r rtl:bg-gradient-to-l from-indigo-700 to-violet-700 p-5 text-white sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Icon className="mt-0.5 h-8 w-8 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="text-2xl font-bold">{greeting[data.greeting]}</h2>
            <p className="text-sm text-indigo-50">{data.name ? t('holidayBanner.messageDay', { name: holidayName(data.publicKey, data.name) }) : t('holidayBanner.messageBreak')}</p>
            {data.expected && <p className="text-xs text-indigo-100">{t('publicHolidays.moon')}</p>}
            <p className="text-sm font-semibold">
              <CalendarDays className="me-1.5 inline h-4 w-4 align-[-3px]" aria-hidden="true" />
              {!date ? t('holidayBanner.reopenUnknown') : likely ? t('holidayBanner.likelyReopens', { date }) : t('holidayBanner.reopens', { date })}
              {(!date || likely) && data.canSetDates && <Link href="/terms/list" className="ms-1.5 underline">{t('holidayBanner.setDates')}</Link>}
            </p>
            {date && likely && <p className="text-xs text-indigo-100">{data.reopenSource === 'ministry' ? t('holidayBanner.fromMinistry') : t('holidayBanner.fromPattern')}</p>}
          </div>
        </div>
        {data.daysLeft != null && (
          <div className="shrink-0 rounded-xl bg-white/15 px-5 py-3 text-center">
            {data.daysLeft === 1 && !likely ? <p className="font-bold">{t('holidayBanner.tomorrow')}</p> : (
              <><p className="text-4xl font-bold leading-none tabular-nums">{formatNumber(data.daysLeft)}</p><p className="mt-1 text-xs">{likely ? t('holidayBanner.daysLikely') : t('holidayBanner.daysToGo')}</p></>
            )}
          </div>
        )}
      </div>

      {recap && (
        <div className="space-y-3 p-4">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t('holidayBanner.recapTitle', { term: recap.term })}</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {box(<Users className="h-4 w-4 text-indigo-600" />, data.ownClassesOnly ? t('holidayBanner.myRate') : t('holidayBanner.schoolRate'), (
              <><p className="text-3xl font-bold tabular-nums text-slate-900 dark:text-white">{rate(recap.rate)}</p><p className="text-xs text-slate-500">{t('holidayBanner.basedOn', { n: formatNumber(recap.days) })}</p></>
            ))}
            {recap.bestClasses.length > 0 && box(<Award className="h-4 w-4 text-amber-600" />, t('holidayBanner.bestClasses'), (
              <ol className="space-y-1.5 text-sm">
                {recap.bestClasses.map((c) => (
                  <li key={c.name} className="flex justify-between gap-2 text-slate-800 dark:text-slate-100"><span className="font-medium">{c.name}</span><span className="tabular-nums">{rate(c.rate)}</span></li>
                ))}
              </ol>
            ))}
            {recap.improved && box(<TrendingUp className="h-4 w-4 text-emerald-600" />, t('holidayBanner.improvedLearners'), people(recap.improved))}
            {recap.improvedStaff && !data.ownClassesOnly && box(<TrendingUp className="h-4 w-4 text-emerald-600" />, t('holidayBanner.improvedStaff'), people(recap.improvedStaff))}
          </div>
          {recap.improved && <p className="text-xs text-slate-500">{t('holidayBanner.howImproved')}</p>}
          {recap.improved && <OpeningDayForecast />}
        </div>
      )}
    </section>
  );
}

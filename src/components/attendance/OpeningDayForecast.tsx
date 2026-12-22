'use client';
/** In the holiday banner: who will likely report on opening day, who late. Only for people allowed to see names; otherwise shows nothing. */
import React from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { useI18n } from '@/components/i18n/I18nProvider';
import { usePredictionText } from '@/hooks/usePredictionText';
import type { Predictions } from '@/lib/attendance/insights/prediction-data';

const fetcher = async (url: string): Promise<Partial<Predictions>> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('Failed to load');
  return res.json();
};
const NAMES = 5;

export default function OpeningDayForecast() {
  const { t, formatNumber } = useI18n();
  const { opening } = usePredictionText();
  const { data } = useSWR('/api/attendance/predictions?role=student', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const people = data?.openings;
  if (!people?.length) return null;
  const known = people.some((p) => p.when !== 'notEnough');
  return (
    <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">{t('predictions.bannerTitle')}</h3>
        <span className="rounded bg-indigo-600 px-1.5 py-0.5 text-xs font-semibold text-white">{t('predictions.estimate')}</span>
        <Link href="/attendance/predictions" className="ms-auto text-sm text-indigo-700 underline dark:text-indigo-300">{t('predictions.seeAll')}</Link>
      </div>
      {!known ? <p className="text-sm text-slate-600 dark:text-slate-300">{t('predictions.bannerNone')}</p> : (
        <div className="grid gap-3 sm:grid-cols-3">
          {(['dayOne', 'late', 'notEnough'] as const).map((k) => {
            const group = people.filter((p) => p.when === k);
            return (
              <div key={k} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">{t(`predictions.opening_${k}`)}</p>
                <p className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white">{formatNumber(group.length)}</p>
                {k === 'late' && (
                  <ul className="mt-1 space-y-1 text-sm">
                    {group.slice(0, NAMES).map((p) => (
                      <li key={p.personId}><span className="font-medium text-slate-800 dark:text-slate-100">{p.name}</span>{p.group && <span className="text-slate-500"> · {p.group}</span>}<span className="block text-xs text-slate-500">{opening(p)}</span></li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

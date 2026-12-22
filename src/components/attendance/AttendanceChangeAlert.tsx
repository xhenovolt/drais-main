'use client';
/** One line on the dashboards when learners or a class changed suddenly in the last 5 school days. Hidden otherwise. */
import React from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { TrendingDown } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

const fetcher = async (url: string) => { const r = await fetch(url, { credentials: 'include' }); if (!r.ok) throw new Error('Failed'); return r.json(); };

export default function AttendanceChangeAlert() {
  const { t, formatNumber } = useI18n();
  const { data } = useSWR<{ current?: boolean; people?: Array<{ what: string }>; classes?: unknown[] }>(
    '/api/attendance/insight-reports?report=changes&role=student', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const n = (what: string) => (data?.people ?? []).filter((p) => p.what === what).length;
  const absent = n('absent'), late = n('late'), classes = data?.classes?.length ?? 0;
  if (!data?.current || !(absent + late + classes)) return null;
  const parts = [
    absent && t('attendanceReports.alertAbsent', { n: formatNumber(absent) }), late && t('attendanceReports.alertLate', { n: formatNumber(late) }),
    classes && t('attendanceReports.alertClasses', { n: formatNumber(classes) }),
  ].filter(Boolean);
  return (
    <Link href="/attendance/reports?report=changes" className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-100">
      <TrendingDown className="h-5 w-5 shrink-0" />
      <span className="flex-1"><strong>{t('attendanceReports.alertTitle')}</strong> {parts.join(' · ')}</span>
      <span className="shrink-0 font-medium underline">{t('attendanceReports.alertSee')}</span>
    </Link>
  );
}

'use client';
/**
 * Plain-language guide for school staff: how every attendance number is worked out.
 * When a limit changes in src/lib/attendance/insights, change the words here too (locale keys attendanceGuide.*).
 */
import React from 'react';
import Link from 'next/link';
import { ArrowRight, Printer } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useSchoolConfig } from '@/hooks/useSchoolConfig';
import { printTables } from '@/lib/attendance/export/reportOutput';

/** section → number of points, and the page it explains */
const SECTIONS: Array<[key: string, points: number, href?: string]> = [
  ['basics', 5], ['daily', 4, '/dashboard'], ['person', 4], ['reports', 8, '/attendance/reports'], ['groups', 4, '/attendance/analysis'],
  ['predictions', 7, '/attendance/predictions'], ['holidays', 4], ['access', 4], ['trust', 4],
];

export default function AttendanceGuidePage() {
  const { t, lang, digits } = useI18n();
  const { school } = useSchoolConfig();
  const g = (k: string) => digits(t(`attendanceGuide.${k}`));
  const points = (key: string, n: number) => Array.from({ length: n }, (_, i) => g(`${key}.p${i + 1}`));
  const print = () => printTables(
    [(lang === 'ar' && school?.arabicName) || school?.name || '', g('title')],
    SECTIONS.map(([key, n]) => ({ title: g(`${key}.title`), head: [], rows: points(key, n).map((s) => [{ v: s, s }]) })), [], { lang },
  );
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{g('title')}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{g('subtitle')}</p>
        </div>
        <button type="button" onClick={print} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"><Printer className="h-4 w-4" /> {t('attendanceReports.print')}</button>
      </div>
      {SECTIONS.map(([key, n, href]) => (
        <section key={key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-700 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900 dark:text-white">{g(`${key}.title`)}</h2>
            {href && <Link href={href} className="inline-flex items-center gap-1 text-sm text-indigo-700 hover:underline dark:text-indigo-300">{g('open')} <ArrowRight className="h-4 w-4 rtl:rotate-180" /></Link>}
          </div>
          <ul className="mt-2 list-disc space-y-1.5 ps-5 text-sm text-slate-700 dark:text-slate-200">{points(key, n).map((s, i) => <li key={i}>{s}</li>)}</ul>
        </section>
      ))}
    </div>
  );
}

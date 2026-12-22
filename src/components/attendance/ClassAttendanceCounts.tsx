'use client';
/**
 * Every class's attendance for one day, on the main dashboard: how many are present, absent and late,
 * each split into boys, girls and total. Counts only — no percentages. Classes with several streams
 * open to show each stream. Phones get one block per class instead of a wide table.
 */
import React, { useState } from 'react';
import useSWR from 'swr';
import { ChevronDown, ChevronRight, Users } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { toLocalDateStr } from '@/lib/datetime/local-date';
import type { ClassCountsResult, GroupCounts, Split } from '@/lib/attendance/insights/class-counts';

interface Data extends ClassCountsResult { success: boolean; offline?: boolean; date: string; isToday: boolean; ownClassesOnly: boolean }

/** Not apiFetch: that raises an error toast, and users without attendance access must just not see this card. */
const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};

const KINDS = [
  ['present', 'text-emerald-700 dark:text-emerald-400'],
  ['absent', 'text-red-700 dark:text-red-400'],
  ['late', 'text-amber-700 dark:text-amber-400'],
] as const;
const PARTS: Array<keyof Split> = ['boys', 'girls', 'total'];

export default function ClassAttendanceCounts() {
  const { t, formatNumber } = useI18n();
  const today = toLocalDateStr();
  const [date, setDate] = useState(today);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const { data, error, isLoading } = useSWR<Data>(`/api/attendance/class-counts?date=${date}`, fetcher, {
    // No keepPreviousData: one day's numbers must never sit under another day's date while loading.
    refreshInterval: date === today ? 60_000 : 0, shouldRetryOnError: false,
  });

  // Users without attendance access simply do not see the card.
  if (error?.status === 401 || error?.status === 403) return null;

  const L = {
    present: t('classCounts.present'), absent: t('classCounts.absent'), late: t('classCounts.late'),
    boys: t('classCounts.boys'), girls: t('classCounts.girls'), total: t('classCounts.total'),
  };
  const classes = data?.classes ?? [];
  const showWaiting = (data?.totals?.waiting.total ?? 0) > 0;
  const nameOf = (n: string | null) => n ?? t('classCounts.noClass');

  const cells = (g: GroupCounts) => (
    <>
      {KINDS.map(([k, tone]) => PARTS.map((p) => (
        <td key={`${k}-${p}`} className={`px-2 py-2 text-center tabular-nums ${p === 'boys' ? 'border-s border-slate-200 dark:border-slate-700' : ''} ${p === 'total' ? `font-bold ${tone}` : 'text-slate-600 dark:text-slate-300'}`}>
          {formatNumber(g[k][p])}
        </td>
      )))}
      {showWaiting && <td className="px-2 py-2 text-center tabular-nums border-s border-slate-200 dark:border-slate-700 text-slate-500">{formatNumber(g.waiting.total)}</td>}
      <td className="px-3 py-2 text-center tabular-nums font-semibold border-s border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">{formatNumber(g.learners.total)}</td>
    </>
  );

  const block = (g: GroupCounts) => (
    <div className="grid grid-cols-4 gap-y-1 text-sm">
      <span />
      {PARTS.map((p) => <span key={p} className="text-center text-xs text-slate-500">{L[p]}</span>)}
      {KINDS.map(([k, tone]) => (
        <React.Fragment key={k}>
          <span className={`font-medium ${tone}`}>{L[k]}</span>
          {PARTS.map((p) => <span key={p} className={`text-center tabular-nums ${p === 'total' ? `font-bold ${tone}` : 'text-slate-700 dark:text-slate-200'}`}>{formatNumber(g[k][p])}</span>)}
        </React.Fragment>
      ))}
      {g.waiting.total > 0 && <span className="col-span-4 text-xs text-slate-500">{t('classCounts.waitingN', { n: formatNumber(g.waiting.total) })}</span>}
    </div>
  );

  const toggle = (id: string) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const toggleButton = (id: string, name: string, streams: number) => (streams > 1 ? (
    <button type="button" onClick={() => toggle(id)} aria-expanded={!!open[id]} className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-100 hover:text-indigo-600">
      {open[id] ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4 rtl:rotate-180" />}{name}
    </button>
  ) : <span className="font-semibold text-slate-800 dark:text-slate-100">{name}</span>);

  const message = data?.offline ? t('classCounts.offline')
    : error && !data ? t('classCounts.failed')
    : data && classes.length === 0 ? (data.offDay > 0 ? t('classCounts.notSchoolDay') : data.ownClassesOnly ? t('classCounts.noOwnClasses') : t('classCounts.noData'))
    : null;

  return (
    <section aria-label={t('classCounts.title')} className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <Users className="w-5 h-5 text-indigo-600" /> {t('classCounts.title')}
        </h2>
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)} aria-label={t('classCounts.date')}
          className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100" />
      </div>

      {isLoading && !data && <div className="h-40 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />}
      {message && <p className="py-6 text-center text-sm text-slate-500">{message}</p>}

      {!message && data && (
        <>
          {/* Phones */}
          <div className="md:hidden space-y-2">
            <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-3">
              <p className="mb-1 font-bold text-slate-900 dark:text-white">{data.ownClassesOnly ? t('classCounts.myClasses') : t('classCounts.wholeSchool')} · {formatNumber(data.totals.learners.total)}</p>
              {block(data.totals)}
            </div>
            {classes.map((c) => {
              const id = String(c.id);
              return (
                <div key={id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                  <div className="mb-1 flex items-center justify-between">{toggleButton(id, nameOf(c.name), c.streams.length)}<span className="text-xs text-slate-500">{t('classCounts.learnersN', { n: formatNumber(c.learners.total) })}</span></div>
                  {block(c)}
                  {open[id] && c.streams.map((s) => (
                    <div key={String(s.id)} className="mt-2 border-t border-slate-200 dark:border-slate-700 pt-2">
                      <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{s.name ?? t('classCounts.noStream')}</p>
                      {block(s)}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>

          {/* Tablets and computers */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-slate-500 dark:text-slate-400">
                <tr>
                  <th rowSpan={2} scope="col" className="px-3 py-2 text-start align-bottom">{t('classCounts.class')}</th>
                  {KINDS.map(([k, tone]) => <th key={k} colSpan={3} scope="colgroup" className={`px-2 pt-2 text-center border-s border-slate-200 dark:border-slate-700 ${tone}`}>{L[k]}</th>)}
                  {showWaiting && <th rowSpan={2} scope="col" className="px-2 py-2 text-center align-bottom border-s border-slate-200 dark:border-slate-700">{t('classCounts.waiting')}</th>}
                  <th rowSpan={2} scope="col" className="px-3 py-2 text-center align-bottom border-s border-slate-200 dark:border-slate-700">{t('classCounts.learners')}</th>
                </tr>
                <tr>
                  {KINDS.map(([k]) => PARTS.map((p) => <th key={`${k}-${p}`} scope="col" className={`px-2 pb-2 text-center text-xs font-medium ${p === 'boys' ? 'border-s border-slate-200 dark:border-slate-700' : ''}`}>{L[p]}</th>))}
                </tr>
              </thead>
              <tbody>
                {classes.map((c) => {
                  const id = String(c.id);
                  return (
                    <React.Fragment key={id}>
                      <tr className="border-t border-slate-200 dark:border-slate-700">
                        <th scope="row" className="px-3 py-2 text-start">{toggleButton(id, nameOf(c.name), c.streams.length)}</th>{cells(c)}
                      </tr>
                      {open[id] && c.streams.map((s) => (
                        <tr key={String(s.id)} className="border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                          <th scope="row" className="ps-9 pe-3 py-2 text-start font-normal text-slate-600 dark:text-slate-300">{s.name ?? t('classCounts.noStream')}</th>{cells(s)}
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800">
                  <th scope="row" className="px-3 py-2 text-start font-bold text-slate-900 dark:text-white">{data.ownClassesOnly ? t('classCounts.myClasses') : t('classCounts.wholeSchool')}</th>{cells(data.totals)}
                </tr>
              </tfoot>
            </table>
          </div>

          {data.unknownGender > 0 && <p className="text-xs text-slate-500">{t('classCounts.unknownGender', { n: formatNumber(data.unknownGender) })}</p>}
        </>
      )}
    </section>
  );
}

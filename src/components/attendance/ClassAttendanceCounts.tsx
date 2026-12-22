'use client';
/**
 * Attendance for one chosen day, on the main dashboard. Numbers only — no percentages.
 *   Learners: every class   — present / absent / late, each as boys, girls, day, boarding, total.
 *   Staff:    every department — present / absent / late, each as men, women, total.
 * A class opens to its streams, a department to its positions. Phones get one block per group.
 */
import React, { useState } from 'react';
import { Briefcase, CalendarDays, ChevronDown, ChevronRight, Users } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useAttendanceCounts } from '@/hooks/useAttendanceCounts';
import { toLocalDateStr } from '@/lib/datetime/local-date';
import type { CountsResult, GroupCounts, Split } from '@/lib/attendance/insights/class-counts';

const KINDS = [
  ['present', 'text-emerald-700 dark:text-emerald-400'],
  ['absent', 'text-red-700 dark:text-red-400'],
  ['late', 'text-amber-700 dark:text-amber-400'],
] as const;
const LINE = 'border-slate-200 dark:border-slate-700';

interface TableText { group: string; people: string; peopleN: (n: string) => string; all: string; noGroup: string; noSub: string; unknownGender: (n: string) => string }

function CountsCard({ title, icon, data, parts, text, empty }: {
  title: string; icon: React.ReactNode; data: CountsResult;
  parts: Array<[keyof Split, string]>; text: TableText; empty: string;
}) {
  const { t, formatNumber } = useI18n();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const L = { present: t('classCounts.present'), absent: t('classCounts.absent'), late: t('classCounts.late') };
  const showWaiting = data.totals.waiting.total > 0;

  const cells = (g: GroupCounts) => (
    <>
      {KINDS.map(([k, tone]) => parts.map(([p], i) => (
        <td key={`${k}-${p}`} className={`px-1.5 py-2 text-center tabular-nums ${i === 0 ? `border-s ${LINE}` : ''} ${p === 'total' ? `font-bold ${tone}` : 'text-slate-600 dark:text-slate-300'}`}>
          {formatNumber(g[k][p])}
        </td>
      )))}
      {showWaiting && <td className={`px-2 py-2 text-center tabular-nums border-s ${LINE} text-slate-500`}>{formatNumber(g.waiting.total)}</td>}
      <td className={`px-2 py-2 text-center tabular-nums font-semibold border-s ${LINE} text-slate-800 dark:text-slate-100`}>{formatNumber(g.people.total)}</td>
    </>
  );

  const block = (g: GroupCounts) => (
    <div className="grid gap-y-1 text-sm" style={{ gridTemplateColumns: `auto repeat(${parts.length}, minmax(min-content, 1fr))` }}>
      <span />
      {parts.map(([p, label]) => <span key={p} className="px-0.5 text-center text-[11px] text-slate-500">{label}</span>)}
      {KINDS.map(([k, tone]) => (
        <React.Fragment key={k}>
          <span className={`font-medium ${tone}`}>{L[k]}</span>
          {parts.map(([p]) => <span key={p} className={`text-center tabular-nums ${p === 'total' ? `font-bold ${tone}` : 'text-slate-700 dark:text-slate-200'}`}>{formatNumber(g[k][p])}</span>)}
        </React.Fragment>
      ))}
      {g.waiting.total > 0 && <span className="col-span-full text-xs text-slate-500">{t('classCounts.waitingN', { n: formatNumber(g.waiting.total) })}</span>}
    </div>
  );

  const heading = (key: string, name: string, subs: number) => (subs > 1 ? (
    <button type="button" onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))} aria-expanded={!!open[key]}
      className="inline-flex items-center gap-1 text-start font-semibold text-slate-800 dark:text-slate-100 hover:text-indigo-600">
      {open[key] ? <ChevronDown className="w-4 h-4 shrink-0" /> : <ChevronRight className="w-4 h-4 shrink-0 rtl:rotate-180" />}{name}
    </button>
  ) : <span className="font-semibold text-slate-800 dark:text-slate-100">{name}</span>);

  return (
    <section aria-label={title} className={`rounded-2xl border ${LINE} bg-white dark:bg-slate-900 p-4 space-y-3`}>
      <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">{icon} {title}</h2>
      {data.groups.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">{empty}</p> : (
        <>
          {/* Phones */}
          <div className="md:hidden space-y-2">
            <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-3">
              <p className="mb-1 flex items-center justify-between font-bold text-slate-900 dark:text-white">{text.all}<span className="text-xs font-normal text-slate-500">{text.peopleN(formatNumber(data.totals.people.total))}</span></p>
              {block(data.totals)}
            </div>
            {data.groups.map((g) => (
              <div key={g.key} className={`rounded-xl border ${LINE} p-3`}>
                <div className="mb-1 flex items-center justify-between gap-2">{heading(g.key, g.name ?? text.noGroup, g.subs.length)}<span className="text-xs text-slate-500">{text.peopleN(formatNumber(g.people.total))}</span></div>
                {block(g)}
                {open[g.key] && g.subs.map((s) => (
                  <div key={s.key} className={`mt-2 border-t ${LINE} pt-2`}>
                    <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{s.name ?? text.noSub}</p>
                    {block(s)}
                  </div>
                ))}
              </div>
            ))}
          </div>

          {/* Tablets and computers */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-slate-500 dark:text-slate-400">
                <tr>
                  <th rowSpan={2} scope="col" className="px-3 py-2 text-start align-bottom">{text.group}</th>
                  {KINDS.map(([k, tone]) => <th key={k} colSpan={parts.length} scope="colgroup" className={`px-2 pt-2 text-center border-s ${LINE} ${tone}`}>{L[k]}</th>)}
                  {showWaiting && <th rowSpan={2} scope="col" className={`px-2 py-2 text-center align-bottom text-xs border-s ${LINE}`}>{t('classCounts.waiting')}</th>}
                  <th rowSpan={2} scope="col" className={`px-2 py-2 text-center align-bottom text-xs border-s ${LINE}`}>{text.people}</th>
                </tr>
                <tr>
                  {KINDS.map(([k]) => parts.map(([p, label], i) => <th key={`${k}-${p}`} scope="col" className={`px-1.5 pb-2 text-center text-xs font-medium ${i === 0 ? `border-s ${LINE}` : ''}`}>{label}</th>))}
                </tr>
              </thead>
              <tbody>
                {data.groups.map((g) => (
                  <React.Fragment key={g.key}>
                    <tr className={`border-t ${LINE}`}>
                      <th scope="row" className="px-3 py-2 text-start">{heading(g.key, g.name ?? text.noGroup, g.subs.length)}</th>{cells(g)}
                    </tr>
                    {open[g.key] && g.subs.map((s) => (
                      <tr key={s.key} className="border-t border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40">
                        <th scope="row" className="ps-9 pe-3 py-2 text-start font-normal text-slate-600 dark:text-slate-300">{s.name ?? text.noSub}</th>{cells(s)}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-800">
                  <th scope="row" className="px-3 py-2 text-start font-bold text-slate-900 dark:text-white">{text.all}</th>{cells(data.totals)}
                </tr>
              </tfoot>
            </table>
          </div>
          {data.unknownGender > 0 && <p className="text-xs text-slate-500">{text.unknownGender(formatNumber(data.unknownGender))}</p>}
        </>
      )}
    </section>
  );
}

export default function ClassAttendanceCounts() {
  const { t } = useI18n();
  const today = toLocalDateStr();
  const [date, setDate] = useState(today);
  const { data, error } = useAttendanceCounts(date);

  // Users without attendance access simply do not see this part of the dashboard.
  if (error?.status === 401 || error?.status === 403) return null;

  const total: [keyof Split, string] = ['total', t('classCounts.total')];
  const { learners, staff } = data ?? {};
  // Day / boarding columns only where the school has boarders.
  const residence: Array<[keyof Split, string]> = learners && learners.totals.people.boarding > 0
    ? [['day', t('classCounts.day')], ['boarding', t('classCounts.boarding')]] : [];
  const emptyText = (r: CountsResult) => (data?.holiday ? t('classCounts.holidayToday') : r.offDay > 0 ? t('classCounts.notSchoolDay') : t('classCounts.noData'));

  return (
    <div className="space-y-3">
      <label className="flex items-center justify-end gap-2 text-sm text-slate-600 dark:text-slate-300">
        <CalendarDays className="w-4 h-4" /> {t('classCounts.date')}
        <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value || today)}
          className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100" />
      </label>

      {!data && !error && <div className="h-40 rounded-2xl bg-slate-100 dark:bg-slate-800 animate-pulse" />}
      {!data && error && <p className="py-6 text-center text-sm text-slate-500">{t('classCounts.failed')}</p>}
      {data?.offline && <p className="py-6 text-center text-sm text-slate-500">{t('classCounts.offline')}</p>}

      {data && learners && (
        <CountsCard
          title={t('classCounts.title')} icon={<Users className="w-5 h-5 text-indigo-600" />} data={learners}
          parts={[['boys', t('classCounts.boys')], ['girls', t('classCounts.girls')], ...residence, total]}
          empty={data.ownClassesOnly && !learners.offDay && !data.holiday ? t('classCounts.noOwnClasses') : emptyText(learners)}
          text={{
            group: t('classCounts.class'), people: t('classCounts.learners'), peopleN: (n) => t('classCounts.learnersN', { n }),
            all: data.ownClassesOnly ? t('classCounts.myClasses') : t('classCounts.wholeSchool'),
            noGroup: t('classCounts.noClass'), noSub: t('classCounts.noStream'), unknownGender: (n) => t('classCounts.unknownGender', { n }),
          }}
        />
      )}
      {staff && (
        <CountsCard
          title={t('classCounts.staffTitle')} icon={<Briefcase className="w-5 h-5 text-indigo-600" />} data={staff}
          parts={[['boys', t('classCounts.men')], ['girls', t('classCounts.women')], total]} empty={emptyText(staff)}
          text={{
            group: t('classCounts.department'), people: t('classCounts.staff'), peopleN: (n) => t('classCounts.staffN', { n }),
            all: t('classCounts.allStaff'), noGroup: t('classCounts.noDepartment'), noSub: t('classCounts.noPosition'),
            unknownGender: (n) => t('classCounts.unknownGenderStaff', { n }),
          }}
        />
      )}
    </div>
  );
}

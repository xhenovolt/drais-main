'use client';
/** Group analysis: how the school, a class, a stream or a gender attends, and on which days it attends worse. Rules: src/lib/attendance/insights/group.ts */
import React, { useState } from 'react';
import useSWR from 'swr';
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { toast } from 'react-hot-toast';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useSchoolConfig } from '@/hooks/useSchoolConfig';
import { downloadCsv, downloadExcel, printTables, type Cell, type ReportTable } from '@/lib/attendance/export/reportOutput';
import type { Breakdown, Finding, GroupRow, Slice } from '@/lib/attendance/insights/group';
import type { GroupAnalysis } from '@/lib/attendance/insights/group-data';
import type { PeriodKind } from '@/lib/attendance/insights/timeline';

type Data = Partial<GroupAnalysis> & { success: boolean; ownClassesOnly?: boolean; noTerm?: boolean; offline?: boolean };
const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};
const at = (d: string) => new Date(`${d}T12:00:00`);
const MONDAY = at('2024-01-01').getTime();
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40';
const box = 'rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-800 dark:text-slate-100';
const card = 'rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm';
const h2 = 'text-sm font-semibold text-slate-900 dark:text-white';

export default function GroupAnalysisPage() {
  const { t, lang, formatDate, formatNumber, formatPercent, digits } = useI18n();
  const { school } = useSchoolConfig();
  const [kind, setKind] = useState<PeriodKind>('term');
  const [date, setDate] = useState('');
  const [classId, setClassId] = useState('');
  const [sex, setSex] = useState('');
  const [wanted, setBy] = useState<Breakdown>('class');
  // One class cannot be broken down by class, nor one gender by gender.
  const choices = (['class', 'stream', 'gender', 'residence'] as const).filter((b) => !(b === 'class' && classId) && !(b === 'gender' && sex));
  const by = choices.includes(wanted) ? wanted : choices[0];
  const { data, error } = useSWR<Data>(
    `/api/attendance/group-analysis?period=${kind}&by=${by}${date ? `&date=${date}` : ''}${classId ? `&class=${classId}` : ''}${sex ? `&sex=${sex}` : ''}`,
    fetcher, { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const { period, total, previous, lastYear, groups = [], review, weekdays = [], months = [], events = [], ordinary, daily = [] } = data ?? {};
  // Classes stay listed while the next answer is loading.
  const { data: base } = useSWR<Data>(`/api/attendance/group-analysis?period=${kind}&by=class${date ? `&date=${date}` : ''}`, fetcher, { shouldRetryOnError: false, revalidateOnFocus: false, keepPreviousData: true });
  const classes = base?.classes ?? [];

  const g = (k: string, v?: Record<string, string | number>) => t(`groupAnalysis.${k}`, v);
  const pct = (n: number | null | undefined) => (n == null ? '—' : formatPercent(n, false, 1));
  const change = (n: number | null) => (n == null ? '—' : `${n > 0 ? '▲ ' : n < 0 ? '▼ ' : ''}${digits(Math.abs(n))}`);
  const day = (d: string) => formatDate(at(d), { day: 'numeric', month: 'short', year: 'numeric' });
  const span = (p: { from: string; to: string; termName?: string }) => `${p.termName ? `${p.termName}: ` : ''}${day(p.from)} – ${day(p.to)}`;
  const weekday = (k: string) => formatDate(new Date(MONDAY + Number(k) * 86_400_000), { weekday: 'long' });
  const month = (k: string) => formatDate(at(`${k}-01`), { month: 'long', year: 'numeric' });
  const groupName = (r: GroupRow) => (['gender', 'residence'].includes(by) ? g(r.key) : r.name ?? g('noClass'));

  const say = (f: Finding): string => {
    const v = { now: pct(f.now), before: pct(f.before) };
    switch (f.code) {
      case 'weekday': return g('fWeekday', { ...v, day: weekday(f.key!) });
      case 'event': return g(`f_${f.key}`, v);
      case 'gender': return g(f.key === 'male' ? 'fBoys' : 'fGirls', v);
      default: return g(f.code, v);
    }
  };
  const cards = review && period ? ([['best', review.best], ['worst', review.worst], ['improved', review.improved], ['declined', review.declined]] as const).filter(([, r]) => r) : [];
  const patterns = ([['weekdays', weekdays, weekday], ['months', months, month], ['events', events, (k: string) => g(k)]] as Array<[string, Slice[], (k: string) => string]>)
    .filter(([k, list]) => (k === 'months' ? list.length > 1 : k === 'weekdays' ? kind !== 'week' && list.length > 0 : list.length > 0));

  /* the same numbers as files and on paper */
  const c = (v: string | number | null, s = String(v ?? '—')): Cell => ({ v, s });
  const p = (n: number | null): Cell => ({ v: n, s: pct(n), pct: true });
  const tables: ReportTable[] = !total ? [] : [
    {
      title: g(`by_${by}`), head: [g('group'), g('learners'), g('rate'), g('before'), ...(lastYear ? [g('lastYear')] : []), g('change'), g('late'), g('absent')],
      rows: groups.map((r) => [c(groupName(r)), c(r.learners, formatNumber(r.learners)), p(r.now.rate), p(r.before), ...(lastYear ? [p(r.lastYear)] : []), c(r.change, change(r.change)), p(r.now.late), p(r.now.absent)]),
    },
    ...patterns.map(([k, list, name]) => ({
      title: g(k), head: [g('dayKind'), g('schoolDays'), g('absent'), g('late')],
      rows: [...list, ...(k === 'events' && ordinary?.counted ? [{ ...ordinary, key: 'ordinary' }] : [])].map((s) => [c(name(s.key)), c(s.days, formatNumber(s.days)), p(s.absent), p(s.late)]),
    })),
    { title: g('daily'), head: [g('date'), g('learnersCounted'), g('rate')], rows: daily.map((d) => [c(d.date, day(d.date)), c(d.counted, formatNumber(d.counted)), p(d.rate)]) },
  ];
  const who = [classId ? classes.find((x) => String(x.id) === classId)?.name : g(data?.ownClassesOnly ? 'myClasses' : 'wholeSchool'), sex && g(sex)].filter(Boolean).join(' · ');
  const heading = [(lang === 'ar' && school?.arabicName) || school?.name || '', g('title'), who, period ? span(period) : ''].filter(Boolean);
  const save = (f: () => void | Promise<void>) => async () => { try { await f(); } catch { toast.error(t('attendanceReports.exportFailed')); } };
  const file = `group-analysis-${period?.from ?? ''}`, ready = !!total?.counted;

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{g('title')}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{g('subtitle')}</p>
      </div>

      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <select className={box} value={kind} onChange={(e) => { setKind(e.target.value as PeriodKind); setDate(''); }} aria-label={t('personAttendance.view')}>
            {(['week', 'month', 'term', 'year'] as const).map((k) => <option key={k} value={k}>{t(`personAttendance.${k}`)}</option>)}
          </select>
          <select className={box} value={classId} onChange={(e) => setClassId(e.target.value)} aria-label={g('class')}>
            <option value="">{g(base?.ownClassesOnly ? 'myClasses' : 'wholeSchool')}</option>
            {classes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <select className={box} value={sex} onChange={(e) => setSex(e.target.value)} aria-label={g('by_gender')}>
            <option value="">{g('boysAndGirls')}</option><option value="male">{g('male')}</option><option value="female">{g('female')}</option>
          </select>
          <div className="ms-auto flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={!ready} onClick={save(() => downloadExcel(file, heading, tables))}><FileSpreadsheet className="h-4 w-4" /> Excel</button>
            <button type="button" className={btn} disabled={!ready} onClick={save(() => downloadCsv(file, heading, tables))}><FileText className="h-4 w-4" /> CSV</button>
            <button type="button" className={btn} disabled={!ready} onClick={save(() => printTables(heading, tables, [(data?.findings ?? []).map(say).join(' '), g('how')], { lang }))}><Printer className="h-4 w-4" /> {t('attendanceReports.print')}</button>
          </div>
        </div>

        {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />}
        {(error || data?.offline || data?.noTerm) && (
          <p className="py-8 text-center text-sm text-slate-500">{error ? g((error as { status?: number }).status === 403 ? 'noAccess' : 'failed') : t(data?.offline ? 'personAttendance.offline' : 'personAttendance.noTerm')}</p>
        )}

        {period && total && (
          <>
            <div className="flex items-center justify-between gap-2">
              <button type="button" disabled={!data?.prevDate} onClick={() => setDate(data!.prevDate!)} aria-label={t('personAttendance.previous')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronLeft className="h-5 w-5 rtl:rotate-180" /></button>
              <p className="text-center text-sm font-semibold text-slate-800 dark:text-slate-100">{span(period)}<span className="block text-xs font-normal text-slate-500">{t('attendanceReports.schoolDays', { n: formatNumber(data?.days ?? 0) })}</span></p>
              <button type="button" disabled={!data?.nextDate} onClick={() => setDate(data!.nextDate!)} aria-label={t('personAttendance.next')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronRight className="h-5 w-5 rtl:rotate-180" /></button>
            </div>
            {data?.ownClassesOnly && <p className="text-xs text-slate-500">{t('attendanceReports.ownClasses')}</p>}
            {data?.unfinished && ready && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">{t('attendanceReports.unfinished')}</p>}
            {!ready ? <p className="py-8 text-center text-sm text-slate-500">{g('noData')}</p> : (
              <>
                <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100">{(data?.findings ?? []).map(say).join(' ')}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([['rate', total.rate], ['late', total.late], ['absent', total.absent], ['before', previous?.rate ?? null], ...(lastYear ? [['lastYear', lastYear.rate]] : [])] as Array<[string, number | null]>).map(([k, n]) => (
                    <div key={k} className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2"><p className="text-xs text-slate-500 dark:text-slate-400">{g(k)}</p><p className="text-lg font-bold text-slate-900 dark:text-white">{pct(n)}</p></div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </section>

      {ready && daily.length > 1 && (
        <section className={card}>
          <h2 className={h2}>{g('daily')}</h2>
          <div className="mt-2 h-56 text-indigo-600 dark:text-indigo-400" dir="ltr" role="img" aria-label={g('daily')}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={daily} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} className="stroke-slate-200 dark:stroke-slate-700" />
                <XAxis dataKey="date" tickFormatter={(d) => formatDate(at(d), { day: 'numeric', month: 'short' })} tick={{ fontSize: 11, fill: '#64748b' }} minTickGap={36} tickLine={false} axisLine={false} />
                <YAxis domain={[(min: number) => Math.max(0, Math.floor((min - 2) / 10) * 10), 100]} tickFormatter={(n) => formatPercent(n)} tick={{ fontSize: 11, fill: '#64748b' }} width={44} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ stroke: '#94a3b8' }} content={({ active, payload }) => {
                  const d = payload?.[0]?.payload as { date: string; rate: number; counted: number } | undefined;
                  return active && d ? (
                    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 shadow dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                      <p className="font-semibold">{formatDate(at(d.date), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
                      <p>{g('rate')}: {pct(d.rate)}</p><p>{g('learnersCounted')}: {formatNumber(d.counted)}</p>
                    </div>
                  ) : null;
                }} />
                <Line dataKey="rate" stroke="currentColor" strokeWidth={2} dot={daily.length <= 31 ? { r: 3, fill: 'currentColor', strokeWidth: 0 } : false} activeDot={{ r: 5 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      )}

      {ready && (
        <section className={`${card} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className={h2}>{g(kind === 'term' ? 'termReview' : 'compare')}</h2>
            <div className="flex flex-wrap gap-1" role="group" aria-label={g('compare')}>
              {choices.map((b) => <button key={b} type="button" aria-pressed={b === by} onClick={() => setBy(b)} className={`rounded-lg px-3 py-1.5 text-sm ${b === by ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'}`}>{g(`by_${b}`)}</button>)}
            </div>
          </div>
          {(by === 'class' || by === 'stream') && cards.length > 0 && (
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {cards.map(([k, r]) => (
                <div key={k} className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{g(k)}</p>
                  <p className="font-bold text-slate-900 dark:text-white">{groupName(r!)}</p>
                  <p className="text-sm text-slate-700 dark:text-slate-200">{k === 'best' || k === 'worst' ? pct(r!.now.rate) : g('fromTo', { before: pct(r!.before), now: pct(r!.now.rate) })}</p>
                </div>
              ))}
            </div>
          )}
          <Table table={tables[0]} />
          {!previous && <p className="text-xs text-slate-500">{g('noPrevious')}</p>}
        </section>
      )}

      {ready && patterns.length > 0 && (
        <section className={`${card} space-y-4`}>
          <div><h2 className={h2}>{g('patterns')}</h2><p className="text-xs text-slate-500">{g('patternsHelp')}</p></div>
          <div className="grid gap-6 lg:grid-cols-2">
            {patterns.map(([k, list, name]) => {
              const rows = [...list, ...(k === 'events' && ordinary?.counted ? [{ ...ordinary, key: 'ordinary' }] : [])];
              const max = Math.max(1, ...rows.map((s) => s.absent ?? 0));
              return (
                <div key={k}>
                  <h3 className="mb-2 text-sm font-medium text-slate-800 dark:text-slate-100">{g(k)}</h3>
                  <ul className="space-y-2">
                    {rows.map((s) => (
                      <li key={s.key} title={g('barTitle', { absent: pct(s.absent), late: pct(s.late), days: formatNumber(s.days) })} className="grid grid-cols-[8.5rem_1fr_3.5rem] items-center gap-2 text-sm">
                        <span className="text-slate-700 dark:text-slate-200">{name(s.key)}<span className="block text-[11px] text-slate-500">{g('daysN', { n: formatNumber(s.days) })}</span></span>
                        <span className="h-3"><span className="block h-3 rounded-e bg-indigo-600 dark:bg-indigo-400" style={{ width: `${((s.absent ?? 0) / max) * 100}%` }} /></span>
                        <span className="text-end tabular-nums text-slate-800 dark:text-slate-100">{pct(s.absent)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <p className="text-xs text-slate-500">{g('how')}</p>
    </div>
  );
}

function Table({ table }: { table: ReportTable }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 dark:bg-slate-800"><tr>{table.head.map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-3 py-2 text-start text-xs font-medium text-slate-600 dark:text-slate-300">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {table.rows.map((r, i) => <tr key={i} className="text-slate-800 dark:text-slate-100">{r.map((x, k) => <td key={k} className={`px-3 py-2 tabular-nums ${k ? '' : 'whitespace-nowrap font-medium'}`}>{x.s}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

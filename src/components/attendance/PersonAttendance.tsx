'use client';
/**
 * One person's attendance: calendar, numbers and a plain-language summary for a week, month, term or year.
 * Sits on the student and staff profiles, and on /attendance/person/[personId].
 * Every colour also carries a letter or a time, and tapping a day spells it out below the calendar.
 */
import React, { useState } from 'react';
import useSWR from 'swr';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { usePublicHolidayName } from '@/hooks/usePublicHolidayName';
import type { DayKind, Note, PeriodKind, TimelineDay } from '@/lib/attendance/insights/timeline';
import type { Timeline } from '@/lib/attendance/insights/timeline-data';

type Data = Partial<Timeline> & { success: boolean; name?: string; today?: string; noTerm?: boolean; offline?: boolean };

const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};
const TONE: Record<DayKind, string> = {
  present: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100',
  late: 'bg-amber-200 text-amber-950 dark:bg-amber-800/60 dark:text-amber-50',
  absent: 'bg-red-600 text-white dark:bg-red-700',
  holiday: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100',
  off: 'text-slate-400 dark:text-slate-600',
  none: 'border border-dashed border-slate-300 text-slate-500 dark:border-slate-600',
  future: 'text-slate-500',
};
/** Midday, so no browser time zone can move it to another date. */
const at = (d: string) => new Date(`${d}T12:00:00`);
const MONDAY = '2024-01-01';

export default function PersonAttendance({ personId, role, showName = false }: { personId: number; role: 'student' | 'staff'; showName?: boolean }) {
  const { t, formatDate, formatNumber, formatPercent, digits } = useI18n();
  const holidayName = usePublicHolidayName();
  const [kind, setKind] = useState<PeriodKind>('term');
  const [date, setDate] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const { data, error } = useSWR<Data>(
    `/api/attendance/person-timeline?personId=${personId}&role=${role}&period=${kind}${date ? `&date=${date}` : ''}`, fetcher,
    { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const status = (error as { status?: number } | undefined)?.status;
  const hidden = status === 401 || status === 403 || status === 404;
  if (hidden && !showName) return null; // on a profile, people without access just do not see the section

  const kinds: Array<[PeriodKind, string]> = [
    ['week', t('personAttendance.week')], ['month', t('personAttendance.month')], ['term', t('personAttendance.term')], ['year', t('personAttendance.year')],
  ];
  const label: Record<DayKind, string> = {
    present: t('personAttendance.present'), late: t('personAttendance.late'), absent: t('personAttendance.absent'), holiday: t('personAttendance.holiday'),
    off: t('personAttendance.off'), none: t('personAttendance.none'), future: t('personAttendance.future'),
  };
  const letter: Partial<Record<DayKind, string>> = { present: t('personAttendance.p'), late: t('personAttendance.l'), absent: t('personAttendance.a'), holiday: t('personAttendance.h') };
  const clock = (m: number) => digits(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  const pct = (n: number | null) => (n == null ? '—' : formatPercent(n, false, 1));
  const weekday = (i: number, style: 'long' | 'short' = 'long') => formatDate(new Date(at(MONDAY).getTime() + i * 86_400_000), { weekday: style });
  const range = (p: { from: string; to: string }) => `${formatDate(at(p.from), { day: 'numeric', month: 'short', year: 'numeric' })} – ${formatDate(at(p.to), { day: 'numeric', month: 'short', year: 'numeric' })}`;

  const detail = (d: TimelineDay) => {
    const parts = [formatDate(at(d.date), { weekday: 'long', day: 'numeric', month: 'long' }), d.holiday ? holidayName(d.holidayKey, d.holiday) : label[d.kind]];
    if (d.arrivalMin != null) parts.push(t('personAttendance.arrived', { time: clock(d.arrivalMin) }));
    if (d.lateMinutes) parts.push(t('personAttendance.lateBy', { n: formatNumber(d.lateMinutes) }));
    return parts.join(' · ');
  };
  const note = (n: Note): string => {
    const now = pct(n.now ?? null), before = pct(n.before ?? null), day = n.weekday == null ? '' : weekday(n.weekday);
    switch (n.code) {
      case 'fell': return t('personAttendance.fell', { before, now });
      case 'rose': return t('personAttendance.rose', { before, now });
      case 'steady': return t('personAttendance.steady', { now });
      case 'only': return t('personAttendance.only', { now });
      case 'absentDay': return t('personAttendance.absentDay', { day });
      case 'lateDay': return t('personAttendance.lateDay', { day });
      case 'perfect': return t('personAttendance.perfect');
      default: return t('personAttendance.notEnough');
    }
  };

  const go = (d: string | null | undefined) => { if (d) { setDate(d); setPicked(null); } };
  const { period, days, summary, previous, lastYear } = data ?? {};
  const months = new Map<string, TimelineDay[]>();
  for (const d of days ?? []) { const k = kind === 'week' ? 'week' : d.date.slice(0, 7); months.set(k, [...(months.get(k) ?? []), d]); }
  const chosen = days?.find((d) => d.date === picked);
  const small = kind === 'year';

  const calendar = (key: string, list: TimelineDay[]) => (
    <div key={key}>
      {key !== 'week' && <p className="mb-1 text-xs font-semibold text-slate-600 dark:text-slate-300">{formatDate(at(`${key}-01`), { month: 'long', year: 'numeric' })}</p>}
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 7 }, (_, i) => <span key={i} className="truncate text-center text-[10px] text-slate-500">{weekday(i, 'short')}</span>)}
        {Array.from({ length: (at(list[0].date).getDay() + 6) % 7 }, (_, i) => <span key={`gap${i}`} />)}
        {list.map((d) => (
          <button key={d.date} type="button" onClick={() => setPicked(d.date === picked ? null : d.date)} title={detail(d)} aria-label={detail(d)} aria-pressed={d.date === picked}
            className={`flex flex-col items-center justify-center rounded-md tabular-nums leading-tight ${small ? 'h-8' : 'h-11'} ${TONE[d.kind]} ${d.date === picked ? 'ring-2 ring-indigo-600' : d.date === data?.today ? 'ring-1 ring-slate-500' : ''}`}>
            <span className="text-[11px]">{formatNumber(Number(d.date.slice(8)))}</span>
            {letter[d.kind] && <span className="text-[10px] font-bold">{!small && d.arrivalMin != null && (d.kind === 'late' || kind !== 'term') ? clock(d.arrivalMin) : letter[d.kind]}</span>}
          </button>
        ))}
      </div>
    </div>
  );

  const stat = (name: string, value: string, tone = 'text-slate-900 dark:text-white') => (
    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2"><p className="text-[11px] text-slate-500 dark:text-slate-400">{name}</p><p className={`text-lg font-bold tabular-nums ${tone}`}>{value}</p></div>
  );

  return (
    <section aria-label={t('personAttendance.title')} className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-white">
          <CalendarDays className="h-5 w-5 text-indigo-600" /> {t('personAttendance.title')}{showName && data?.name ? `: ${data.name}` : ''}
        </h2>
        <div className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600 text-sm" role="group" aria-label={t('personAttendance.view')}>
          {kinds.map(([k, name]) => (
            <button key={k} type="button" aria-pressed={k === kind} onClick={() => { setKind(k); setPicked(null); }}
              className={`px-3 py-1.5 ${k === kind ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'}`}>{name}</button>
          ))}
        </div>
      </div>

      {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />}
      {(error || data?.offline || data?.noTerm) && (
        <p className="py-6 text-center text-sm text-slate-500">
          {hidden ? t('personAttendance.noAccess') : error ? t('personAttendance.failed') : data?.offline ? t('personAttendance.offline') : t('personAttendance.noTerm')}
        </p>
      )}

      {period && summary && days && (
        <>
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={!data?.prevDate} onClick={() => go(data?.prevDate)} aria-label={t('personAttendance.previous')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronLeft className="h-5 w-5 rtl:rotate-180" /></button>
            <p className="text-center text-sm font-semibold text-slate-800 dark:text-slate-100">{period.termName && <span className="block">{period.termName}</span>}<span className={period.termName ? 'text-xs font-normal text-slate-500' : ''}>{range(period)}</span></p>
            <button type="button" disabled={!data?.nextDate} onClick={() => go(data?.nextDate)} aria-label={t('personAttendance.next')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronRight className="h-5 w-5 rtl:rotate-180" /></button>
          </div>

          <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100">
            {(data?.notes ?? []).map(note).join(' ')}
            {lastYear?.summary.rate != null && ` ${t('personAttendance.lastYear', { rate: pct(lastYear.summary.rate) })}`}
          </p>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {stat(t('personAttendance.rate'), pct(summary.rate))}
            {stat(t('personAttendance.daysPresent'), formatNumber(summary.present + summary.late), 'text-emerald-700 dark:text-emerald-400')}
            {stat(t('personAttendance.daysAbsent'), formatNumber(summary.absent), 'text-red-700 dark:text-red-400')}
            {stat(t('personAttendance.timesLate'), formatNumber(summary.late), 'text-amber-700 dark:text-amber-400')}
            {stat(t('personAttendance.avgArrival'), summary.avgArrivalMin == null ? '—' : clock(summary.avgArrivalMin))}
            {stat(t('personAttendance.longest'), t('personAttendance.daysN', { n: formatNumber(summary.longestAbsence) }))}
          </div>

          <div className={kind === 'week' || kind === 'month' ? 'max-w-xl' : `grid gap-4 sm:grid-cols-2 ${small ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
            {[...months].map(([k, list]) => calendar(k, list))}
          </div>
          <p className="min-h-5 text-sm font-medium text-slate-800 dark:text-slate-100" aria-live="polite">{chosen ? detail(chosen) : <span className="font-normal text-slate-500">{t('personAttendance.tap')}</span>}</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
            {(['present', 'late', 'absent', 'holiday', 'none'] as const).map((k) => (
              <span key={k} className="flex items-center gap-1.5"><span className={`flex h-4 w-4 items-center justify-center rounded text-[9px] font-bold ${TONE[k]}`}>{letter[k]}</span>{label[k]}</span>
            ))}
          </div>

          {(previous || lastYear) && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-xs text-slate-500">
                  {[t('personAttendance.compare'), t('personAttendance.rate'), t('personAttendance.daysAbsent'), t('personAttendance.timesLate'), t('personAttendance.avgArrival')].map((h, i) => <th key={i} scope="col" className={`px-2 py-1.5 ${i ? 'text-center' : 'text-start'} font-medium`}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {[{ period, summary }, previous, lastYear].filter((x) => x != null).map((x) => (
                    <tr key={x.period.from} className="border-t border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100">
                      <th scope="row" className="px-2 py-1.5 text-start font-medium">{x.period.termName && `${x.period.termName} `}<span className="block text-xs font-normal text-slate-500">{range(x.period)}</span></th>
                      {[pct(x.summary.rate), formatNumber(x.summary.absent), formatNumber(x.summary.late), x.summary.avgArrivalMin == null ? '—' : clock(x.summary.avgArrivalMin)].map((v, i) => <td key={i} className="px-2 py-1.5 text-center tabular-nums">{v}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-slate-500">{t('personAttendance.how')}</p>
        </>
      )}
    </section>
  );
}

'use client';
/** Who is likely to be absent, late or early on the next school day, who is improving, and who is at risk. Estimates only. Rules: src/lib/attendance/insights/predictions.ts */
import React, { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { FileSpreadsheet, FileText, Printer, Settings } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useSchoolConfig } from '@/hooks/useSchoolConfig';
import { usePredictionText } from '@/hooks/usePredictionText';
import { downloadCsv, downloadExcel, printTables, type Cell, type ReportTable } from '@/lib/attendance/export/reportOutput';
import type { Accuracy, Confidence, ListName, OpeningGroup, Ranked } from '@/lib/attendance/insights/predictions';
import type { OpeningPerson, Predictions } from '@/lib/attendance/insights/prediction-data';

type Data = Partial<Predictions> & { success: boolean; admin?: boolean; ownClassesOnly?: boolean; offline?: boolean };
type Row = { personId: number; name: string; group: string | null; chance: number | null; confidence: Confidence | null; why: string };
type Tab = ListName | OpeningGroup | 'noHistory';
const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40';
const pill = (on: boolean) => `whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${on ? 'bg-indigo-600 text-white' : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'}`;
const card = 'rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm';
const SHOWN = 50;

export default function PredictionsPage() {
  const { t, lang, formatDate, formatNumber, formatPercent } = useI18n();
  const { school } = useSchoolConfig();
  const { reasons, opening } = usePredictionText();
  const [role, setRole] = useState<'student' | 'staff'>('student');
  const [picked, setTab] = useState<Tab | null>(null);
  const [all, setAll] = useState(false);
  const { data, error } = useSWR<Data>(`/api/attendance/predictions?role=${role}`, fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const g = (k: string, v?: Record<string, string | number>) => t(`predictions.${k}`, v);
  const { target, lists, openings, settings, accuracy } = data ?? {};

  const tabs: Tab[] = target?.opening ? ['dayOne', 'late', 'notEnough', 'improving', 'atRisk'] : ['absent', 'late', 'early', 'improving', 'atRisk', 'noHistory'];
  const tab: Tab = picked && tabs.includes(picked) ? picked : tabs[0];
  const isOpening = (k: Tab): k is OpeningGroup => !!target?.opening && ['dayOne', 'late', 'notEnough'].includes(k);
  const rowsOf = (k: Tab): Row[] => {
    if (!lists) return [];
    if (isOpening(k)) {
      return (openings ?? []).filter((p: OpeningPerson) => p.when === k).map((p) => ({
        ...p, chance: null, confidence: k === 'notEnough' ? null : p.confidence, why: opening(p),
      }));
    }
    if (k === 'noHistory') return lists.notEnough.map((p) => ({ ...p, chance: null, confidence: null, why: g('needsDays', { n: formatNumber(p.days), min: formatNumber(settings?.minDays ?? 0) }) }));
    return lists[k as ListName].map((p: Ranked) => ({ ...p, why: reasons(k as ListName, p.reasons, target?.date ?? '') }));
  };
  const label = (k: Tab) => g(isOpening(k) ? `opening_${k}` : `tab_${k}`);
  const rows = rowsOf(tab), noChance = tab === 'noHistory' || tab === 'notEnough', /* a percentage from two or three terms would claim too much */ plain = tab === 'improving' || tab === 'atRisk' || isOpening(tab), noDate = !!target && !target.date;
  const chanceText = (r: Row) => (r.chance == null ? '—' : formatPercent(r.chance));

  /* the same list as a file and on paper */
  const c = (v: string | number | null, s = String(v ?? '—')): Cell => ({ v, s });
  const cols = [g(role === 'staff' ? 'staffMember' : 'learner'), ...(role === 'student' ? [t('groupAnalysis.class')] : []), ...(noChance ? [] : [...(plain ? [] : [g('chance')]), g('confidence')]), g('reason')];
  const table: ReportTable = {
    title: `${label(tab)} (${g('estimate')})`, head: cols,
    rows: rows.map((r) => [c(r.name), ...(role === 'student' ? [c(r.group)] : []), ...(noChance ? [] : [...(plain ? [] : [{ v: r.chance, s: chanceText(r), pct: true } as Cell]), c(r.confidence && g(r.confidence))]), c(r.why)]),
  };
  const when = target?.date ? formatDate(new Date(`${target.date}T12:00:00`), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const heading = [(lang === 'ar' && school?.arabicName) || school?.name || '', g('title'), when, g('disclaimer')].filter(Boolean);
  const save = (f: () => void | Promise<void>) => async () => { try { await f(); } catch { toast.error(t('attendanceReports.exportFailed')); } };
  const file = `predictions-${tab}-${target?.date ?? ''}`;
  const checked = accuracy && (tab === 'absent' || tab === 'late') ? accuracy[tab] : null;
  const proof = (a: Accuracy) => g(tab === 'absent' ? 'provedAbsent' : 'provedLate', { days: formatNumber(a.days), right: formatPercent(a.right), everyone: formatPercent(a.everyone) });

  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{g('title')}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{g('subtitle')}</p>
        </div>
        {data?.admin && <Link href="/attendance/settings#predictions" className={btn}><Settings className="h-4 w-4" /> {g('settings')}</Link>}
      </div>

      <section className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-center gap-2">
          {data?.admin && (['student', 'staff'] as const).map((r) => <button key={r} type="button" aria-pressed={r === role} onClick={() => { setRole(r); setTab(null); setAll(false); }} className={pill(r === role)}>{g(r === 'student' ? 'learners' : 'staff')}</button>)}
          <div className="ms-auto flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={!rows.length} onClick={save(() => downloadExcel(file, heading, [table]))}><FileSpreadsheet className="h-4 w-4" /> Excel</button>
            <button type="button" className={btn} disabled={!rows.length} onClick={save(() => downloadCsv(file, heading, [table]))}><FileText className="h-4 w-4" /> CSV</button>
            <button type="button" className={btn} disabled={!rows.length} onClick={save(() => printTables(heading, [table], [g('how')], { lang }))}><Printer className="h-4 w-4" /> {t('attendanceReports.print')}</button>
          </div>
        </div>

        {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />}
        {(error || data?.offline) && <p className="py-8 text-center text-sm text-slate-500">{error ? g((error as { status?: number }).status === 403 ? 'noAccess' : 'failed') : t('personAttendance.offline')}</p>}

        {target && lists && (
          <>
            <div className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100">
              <p className="font-semibold"><span className="me-2 rounded bg-indigo-600 px-1.5 py-0.5 text-xs font-semibold text-white">{g('estimate')}</span>
                {noDate ? g('noDate') : g(target.opening ? (target.likely ? 'openingLikely' : 'openingFor') : 'forDay', { date: when })}</p>
              <p className="mt-1 text-xs">{g('disclaimer')}</p>
            </div>
            {data?.ownClassesOnly && <p className="text-xs text-slate-500">{t('attendanceReports.ownClasses')}</p>}

            <div className="flex gap-1 overflow-x-auto" role="group" aria-label={g('title')}>
              {tabs.map((k) => <button key={k} type="button" aria-pressed={k === tab} onClick={() => { setTab(k); setAll(false); }} className={pill(k === tab)}>{label(k)} <span className="tabular-nums opacity-75">({formatNumber(rowsOf(k).length)})</span></button>)}
            </div>
            <p className="text-xs text-slate-500">{g(isOpening(tab) ? `help_opening_${tab}` : `help_${tab}`, { chance: formatPercent(settings?.minChance ?? 0), early: formatNumber(settings?.earlyMinutes ?? 0), points: formatNumber(settings?.trendChange ?? 0), rate: formatPercent(settings?.atRiskRate ?? 0) })}</p>
            {checked && <p className="text-xs text-slate-600 dark:text-slate-300">{proof(checked)}</p>}

            {!rows.length ? <p className="py-8 text-center text-sm text-slate-500">{g(!noChance && !isOpening(tab) && data!.people === lists.notEnough.length ? 'notEnoughData' : 'nobody')}</p> : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800"><tr>{cols.map((h) => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 text-start text-xs font-medium text-slate-600 dark:text-slate-300">{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {(all ? rows : rows.slice(0, SHOWN)).map((r) => (
                      <tr key={r.personId} className="align-top text-slate-800 dark:text-slate-100">
                        <td className="px-3 py-2 font-medium"><Link href={`/attendance/person/${r.personId}?role=${role}`} className="hover:underline">{r.name}</Link></td>
                        {role === 'student' && <td className="whitespace-nowrap px-3 py-2">{r.group ?? '—'}</td>}
                        {!noChance && (
                          <>
                            {!plain && <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums">{chanceText(r)}</td>}
                            <td className="whitespace-nowrap px-3 py-2">{r.confidence && g(r.confidence)}</td>
                          </>
                        )}
                        <td className="min-w-[14rem] px-3 py-2 text-slate-600 dark:text-slate-300">{r.why}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {rows.length > SHOWN && !all && <button type="button" className={btn} onClick={() => setAll(true)}>{g('showAll', { n: formatNumber(rows.length) })}</button>}
          </>
        )}
      </section>
      <p className="text-xs text-slate-500">{g('how')}</p>
    </div>
  );
}

'use client';
/** Attendance Reports: seven ready-made reports, each with Excel, CSV and print. Rules: src/lib/attendance/insights/reports.ts */
import React, { Suspense, useMemo, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Award, BookOpen, CalendarX, ChevronLeft, ChevronRight, ClipboardList, Clock, Copy, FileSpreadsheet, FileText, Hourglass, Printer, TrendingDown } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useSchoolConfig } from '@/hooks/useSchoolConfig';
import { downloadCsv, downloadExcel, printCertificates, printTables, type Cell, type ReportTable } from '@/lib/attendance/export/reportOutput';
import type { ReportName, ReportResult } from '@/lib/attendance/insights/report-data';
import type { AwardRow, PunctualityRow, WeekClass } from '@/lib/attendance/insights/reports';
import type { PeriodKind } from '@/lib/attendance/insights/timeline';

type Data = ReportResult & { success: boolean; admin?: boolean; ownClassesOnly?: boolean; offline?: boolean };
type Of<N extends ReportName> = Extract<ReportResult, { report: N; period: unknown }>;

const fetcher = async (url: string): Promise<Data> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};
const TABS: Array<[ReportName, React.ElementType]> = [
  ['absence', CalendarX], ['changes', TrendingDown], ['weekly', ClipboardList], ['marks', BookOpen], ['punctuality', Clock], ['lost', Hourglass], ['certificates', Award],
];
const WITH_STAFF: ReportName[] = ['absence', 'changes', 'certificates'];
const PERIODS: Partial<Record<ReportName, PeriodKind[]>> = {
  absence: ['month', 'term', 'year'], punctuality: ['week', 'month', 'term', 'year'], lost: ['week', 'month', 'term', 'year'], certificates: ['month', 'term', 'year'],
};
const at = (d: string) => new Date(`${d}T12:00:00`);
const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40';
const box = 'rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1.5 text-sm text-slate-800 dark:text-slate-100';
/** A table on screen; ids makes the first column a link to that person's calendar. */
interface View extends ReportTable { groups?: Array<string | null>; ids?: number[] }

function Reports() {
  const { t, lang, formatDate, formatNumber, formatPercent, digits } = useI18n();
  const { school } = useSchoolConfig();
  const wanted = useSearchParams().get('report') as ReportName | null;
  const [report, setReport] = useState<ReportName>(TABS.some(([k]) => k === wanted) ? wanted! : 'absence');
  const [role, setRole] = useState<'student' | 'staff'>('student');
  const [kind, setKind] = useState<PeriodKind>('term');
  const [date, setDate] = useState('');
  const [group, setGroup] = useState('');
  const [exam, setExam] = useState('');
  const [award, setAward] = useState<'' | AwardRow['award']>('');

  const kinds = PERIODS[report];
  const period = kinds && !kinds.includes(kind) ? 'term' : kind;
  const who = report === 'punctuality' ? 'staff' : WITH_STAFF.includes(report) ? role : 'student';
  const { data, error } = useSWR<Data>(
    `/api/attendance/insight-reports?report=${report}&role=${who}&period=${period}${date ? `&date=${date}` : ''}${report === 'marks' && exam ? `&exam=${exam}` : ''}`,
    fetcher, { shouldRetryOnError: false, revalidateOnFocus: false },
  );
  // Whether to offer the staff choices; the server decides again on every request.
  const { data: me } = useSWR<Data>('/api/attendance/insight-reports?report=changes&role=student', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const admin = !!me?.admin;
  const denied = (error as { status?: number } | undefined)?.status === 403;

  const name = (r: ReportName) => t(`attendanceReports.${r}`);
  const text = (s: string | null | undefined): Cell => ({ v: s ?? '', s: s || '—' });
  const num = (n: number | null): Cell => ({ v: n, s: n == null ? '—' : formatNumber(n) });
  const pct = (n: number | null): Cell => ({ v: n, s: n == null ? '—' : formatPercent(n, false, 1), pct: true });
  const clock = (m: number | null): Cell => { const s = m == null ? '' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; return { v: s, s: s ? digits(s) : '—' }; };
  const day = (d: string) => formatDate(at(d), { day: 'numeric', month: 'short', year: 'numeric' });
  const h = (...keys: string[]) => keys.map((k) => t(`attendanceReports.col.${k}`));
  const groupHead = t(`attendanceReports.col.${who === 'staff' ? 'department' : 'class'}`);
  const noGroup = t('attendanceReports.noGroup');

  const spanText = (p: { from: string; to: string; termName?: string }) => `${p.termName ? `${p.termName}: ` : ''}${day(p.from)} – ${day(p.to)}`;
  const covers = !data || 'noTerm' in data || !('report' in data) ? '' : data.report === 'changes'
    ? data.now && data.before ? t('attendanceReports.changesSpan', { recent: spanText(data.now), usual: spanText(data.before) }) : ''
    : 'period' in data ? spanText(data.period) : '';

  const views = useMemo((): View[] => {
    if (!data || !('report' in data) || 'noTerm' in data) return [];
    const punctual = (rows: PunctualityRow[]) => rows.map((r) => [num(r.attended), num(r.late), pct(r.onTime), pct(r.before), num(r.avgLate), clock(r.avgArrival), num(r.absent)]);
    switch (data.report) {
      case 'absence': return [{
        head: [...h('name'), groupHead, ...h('days', 'absent', 'missed', 'missedBefore', 'level')], ids: data.list.map((r) => r.personId), groups: data.list.map((r) => r.group),
        rows: data.list.map((r) => [text(r.name), text(r.group), num(r.days), num(r.absent), pct(r.missed), pct(r.before), text(t(`attendanceReports.${r.severe ? 'severe' : 'chronic'}`))]),
      }];
      case 'changes': return [
        ...(data.classes.length ? [{
          title: t('attendanceReports.classDrops'), head: h('class', 'rateNow', 'rateUsual'), groups: data.classes.map((c) => c.name),
          rows: data.classes.map((c) => [text(c.name), pct(c.now), pct(c.before)]),
        }] : []),
        {
          title: t('attendanceReports.peopleChanges'), head: [...h('name'), groupHead, ...h('change', 'recent', 'usual')], ids: data.people.map((r) => r.personId), groups: data.people.map((r) => r.group),
          rows: data.people.map((r) => [text(r.name), text(r.group), text(t(`attendanceReports.now_${r.what}`)), text(t('attendanceReports.nOfDays', { n: formatNumber(r.recent), days: formatNumber(r.recentDays) })), pct(r.usual)]),
        }];
      case 'weekly': return [{
        head: h('class', 'learners', 'rate', 'lastWeek', 'absences', 'lates', 'perfect'), groups: data.classes.map((c) => c.name),
        rows: data.classes.map((c) => [text(c.name ?? noGroup), num(c.learners), pct(c.rate), pct(c.before), num(c.absences), num(c.lates), num(c.perfect)]),
      }];
      case 'marks': return data.learners.length ? [
        { title: t('attendanceReports.bands'), head: h('rate', 'learners', 'averageMark'), rows: data.bands.map((b) => [text(b.from ? `${formatPercent(b.from)} – ${formatPercent(b.to)}` : t('attendanceReports.below', { n: formatPercent(b.to) })), num(b.learners), num(b.average)]) },
        { title: t('attendanceReports.eachLearner'), head: h('name', 'class', 'rate', 'averageMark'), ids: data.learners.map((r) => r.personId), groups: data.learners.map((r) => r.group), rows: data.learners.map((r) => [text(r.name), text(r.group), pct(r.rate), num(r.mark)]) },
      ] : [];
      case 'punctuality': return [
        { title: t('attendanceReports.byDepartment'), head: h('department', 'people', 'attended', 'lates', 'onTime', 'onTimeBefore', 'avgLate', 'avgArrival', 'absent'), groups: data.departments.map((d) => d.name), rows: punctual(data.departments).map((c, i) => [text(data.departments[i].name ?? noGroup), num(data.departments[i].people), ...c]) },
        { title: t('attendanceReports.byPerson'), head: h('name', 'department', 'attended', 'lates', 'onTime', 'onTimeBefore', 'avgLate', 'avgArrival', 'absent'), ids: data.people.map((r) => r.personId), groups: data.people.map((r) => r.group), rows: punctual(data.people).map((c, i) => [text(data.people[i].name), text(data.people[i].group), ...c]) },
      ];
      case 'lost': {
        const hours = data.dayMinutes != null;
        const cells = (r: { absent: number; lateMinutes: number; hours: number | null }) => [num(r.absent), num(r.lateMinutes), ...(hours ? [num(r.hours)] : [])];
        return [
          { title: t('attendanceReports.byClass'), head: h('class', 'learners', 'daysMissed', 'lateMinutes', ...(hours ? ['hours', 'hoursEach'] : [])), groups: data.classes.map((c) => c.name), rows: data.classes.map((r) => [text(r.name ?? noGroup), num(r.learners), ...cells(r), ...(hours ? [num(r.hoursEach)] : [])]) },
          { title: t('attendanceReports.eachLearner'), head: h('name', 'class', 'daysMissed', 'lateMinutes', ...(hours ? ['hours'] : [])), ids: data.learners.map((r) => r.personId), groups: data.learners.map((r) => r.group), rows: data.learners.map((r) => [text(r.name), text(r.group), ...cells(r)]) },
        ];
      }
      default: {
        const list = data.awards.filter((a) => !award || a.award === award);
        return [{ head: [...h('name'), groupHead, ...h('award', 'days', 'rate', 'rateBefore')], ids: list.map((r) => r.personId), groups: list.map((r) => r.group), rows: list.map((r) => [text(r.name), text(r.group), text(t(`attendanceReports.award_${r.award}`)), num(r.days), pct(r.rate), pct(r.before)]) }];
      }
    }
  }, [data, lang, award]);

  const groups = [...new Set(views.flatMap((v) => v.groups ?? []))].filter((g): g is string => !!g);
  const chosen = groups.includes(group) ? group : '';
  const shown = views.map((v): View => {
    if (!chosen || !v.groups) return v;
    const keep = v.groups.map((g) => g === chosen);
    return { ...v, rows: v.rows.filter((_, i) => keep[i]), ids: v.ids?.filter((_, i) => keep[i]) };
  });
  const empty = shown.every((v) => !v.rows.length);

  const headline = ((): string => {
    if (!data || !('report' in data) || 'noTerm' in data) return '';
    switch (data.report) {
      case 'absence': return t('attendanceReports.absenceLine', { n: formatNumber(data.list.length), severe: formatNumber(data.list.filter((r) => r.severe).length), checked: formatNumber(data.checked) });
      case 'changes': return data.enough ? '' : t('attendanceReports.notEnough');
      case 'marks': return data.gap ? t('attendanceReports.marksLine', { high: digits(data.gap.high), low: digits(data.gap.low) }) : data.learners.length ? t('attendanceReports.marksFew') : t('attendanceReports.marksNone');
      case 'lost': return !data.total ? '' : data.total.hours == null
        ? t('attendanceReports.lostNoHours', { days: formatNumber(data.total.absent), minutes: formatNumber(data.total.lateMinutes) })
        : t('attendanceReports.lostLine', { hours: formatNumber(data.total.hours), each: formatNumber(data.total.hoursEach) });
      default: return '';
    }
  })();

  const heading = [(lang === 'ar' && school?.arabicName) || school?.name || '', name(report), covers, ...(chosen ? [chosen] : [])].filter(Boolean);
  const file = `${report}-${('period' in (data ?? {}) && (data as Of<'absence'>).period.from) || 'attendance'}`;
  const note = t(`attendanceReports.how_${report}`);
  const save = (f: () => void | Promise<void>) => async () => { try { await f(); } catch { toast.error(t('attendanceReports.exportFailed')); } };

  const weekText = (c: WeekClass, p: { from: string; to: string }) => {
    const people = (xs: WeekClass['absentOften']) => xs.map((x) => `${x.name} (${formatNumber(x.n)})`).join(lang === 'ar' ? '، ' : ', ');
    return [
      t('attendanceReports.weekTitle', { class: c.name ?? noGroup, week: spanText(p) }),
      c.before == null ? t('attendanceReports.weekRate', { rate: pct(c.rate).s }) : t('attendanceReports.weekRateBefore', { rate: pct(c.rate).s, before: pct(c.before).s }),
      t('attendanceReports.weekCounts', { absences: formatNumber(c.absences), lates: formatNumber(c.lates), perfect: formatNumber(c.perfect), learners: formatNumber(c.learners) }),
      ...(c.absentOften.length ? [t('attendanceReports.weekAbsent', { names: people(c.absentOften) })] : []),
      ...(c.lateOften.length ? [t('attendanceReports.weekLate', { names: people(c.lateOften) })] : []),
    ];
  };
  const printAwards = (data: Of<'certificates'>) => {
    const list = data.awards.filter((a) => (!award || a.award === award) && (!chosen || a.group === chosen));
    printCertificates({
      school: heading[0], logo: school?.logo ? new URL(school.logo, window.location.origin).href : '', motto: (lang === 'ar' && school?.arabicMotto) || school?.motto || '',
      intro: t('attendanceReports.certIntro'), date: t('attendanceReports.certDate', { date: formatDate(new Date(), { day: 'numeric', month: 'long', year: 'numeric' }) }),
      signatures: [t(who === 'staff' ? 'attendanceReports.certHeadOfDept' : 'attendanceReports.certTeacher'), t('attendanceReports.certHead')],
    }, list.map((a) => ({
      title: t(`attendanceReports.cert_${a.award}`), name: a.name, group: a.group ?? '',
      text: t(`attendanceReports.certText_${a.award}`, { days: formatNumber(a.days), rate: pct(a.rate).s, before: pct(a.before).s, period: spanText(data.period) }),
    })), { lang });
  };

  const nav = data && 'period' in data ? data : null;
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">{t('attendanceReports.title')}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('attendanceReports.subtitle')}</p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label={t('attendanceReports.title')}>
        {TABS.filter(([k]) => k !== 'punctuality' || admin).map(([k, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={k === report} onClick={() => { setReport(k); setDate(''); setGroup(''); }}
            className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${k === report ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'}`}>
            <Icon className="h-4 w-4" /> {name(k)}
          </button>
        ))}
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          {admin && WITH_STAFF.includes(report) && (
            <select className={box} value={role} onChange={(e) => { setRole(e.target.value as typeof role); setGroup(''); }} aria-label={t('attendanceReports.who')}>
              <option value="student">{t('attendanceReports.learners')}</option><option value="staff">{t('attendanceReports.staff')}</option>
            </select>
          )}
          {kinds && (
            <select className={box} value={period} onChange={(e) => { setKind(e.target.value as PeriodKind); setDate(''); }} aria-label={t('personAttendance.view')}>
              {kinds.map((k) => <option key={k} value={k}>{t(`personAttendance.${k}`)}</option>)}
            </select>
          )}
          {data && 'exams' in data && data.exams.length > 1 && (
            <select className={box} value={exam || String(data.examId ?? '')} onChange={(e) => setExam(e.target.value)} aria-label={t('attendanceReports.exam')}>
              {data.exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          )}
          {groups.length > 1 && (
            <select className={box} value={chosen} onChange={(e) => setGroup(e.target.value)} aria-label={groupHead}>
              <option value="">{t(who === 'staff' ? 'attendanceReports.allDepartments' : 'attendanceReports.allClasses')}</option>
              {groups.map((g) => <option key={g}>{g}</option>)}
            </select>
          )}
          {report === 'certificates' && (
            <select className={box} value={award} onChange={(e) => setAward(e.target.value as typeof award)} aria-label={t('attendanceReports.col.award')}>
              <option value="">{t('attendanceReports.allAwards')}</option>
              {(['perfect', 'full', 'improved'] as const).map((a) => <option key={a} value={a}>{t(`attendanceReports.award_${a}`)}</option>)}
            </select>
          )}
          <div className="ms-auto flex flex-wrap gap-2">
            {report === 'certificates' && data && 'awards' in data && (
              <button type="button" disabled={empty} onClick={save(() => printAwards(data))} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-40"><Award className="h-4 w-4" /> {t('attendanceReports.printCertificates')}</button>
            )}
            <button type="button" className={btn} disabled={empty} onClick={save(() => downloadExcel(file, heading, shown))}><FileSpreadsheet className="h-4 w-4" /> Excel</button>
            <button type="button" className={btn} disabled={empty} onClick={save(() => downloadCsv(file, heading, shown))}><FileText className="h-4 w-4" /> CSV</button>
            <button type="button" className={btn} disabled={empty} onClick={save(() => printTables(heading, shown, [headline, note].filter(Boolean), { lang }))}><Printer className="h-4 w-4" /> {t('attendanceReports.print')}</button>
          </div>
        </div>

        {nav && (
          <div className="flex items-center justify-between gap-2">
            <button type="button" disabled={!nav.prevDate} onClick={() => setDate(nav.prevDate!)} aria-label={t('personAttendance.previous')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronLeft className="h-5 w-5 rtl:rotate-180" /></button>
            <p className="text-center text-sm font-semibold text-slate-800 dark:text-slate-100">{covers}<span className="block text-xs font-normal text-slate-500">{t('attendanceReports.schoolDays', { n: formatNumber(nav.days) })}</span></p>
            <button type="button" disabled={!nav.nextDate} onClick={() => setDate(nav.nextDate!)} aria-label={t('personAttendance.next')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-30 dark:text-slate-300 dark:hover:bg-slate-800"><ChevronRight className="h-5 w-5 rtl:rotate-180" /></button>
          </div>
        )}
        {report === 'changes' && covers && <p className="text-sm text-slate-700 dark:text-slate-200">{covers}</p>}
        {data?.ownClassesOnly && <p className="text-xs text-slate-500">{t('attendanceReports.ownClasses')}</p>}
        {nav?.unfinished && nav.days > 0 && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">{t('attendanceReports.unfinished')}</p>}
        {headline && <p className="rounded-xl bg-indigo-50 p-3 text-sm text-indigo-950 dark:bg-indigo-950/50 dark:text-indigo-100">{headline}</p>}

        {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />}
        {error && <p className="py-8 text-center text-sm text-slate-500">{t(denied ? 'attendanceReports.noAccess' : 'attendanceReports.failed')}</p>}
        {data?.offline && <p className="py-8 text-center text-sm text-slate-500">{t('personAttendance.offline')}</p>}
        {data && 'noTerm' in data && <p className="py-8 text-center text-sm text-slate-500">{t('attendanceReports.noTerm')}</p>}
        {data && 'report' in data && !('noTerm' in data) && empty && !(data.report === 'changes' && !data.enough) && !(data.report === 'marks') && (
          <p className="py-8 text-center text-sm text-slate-500">{nav && !nav.days ? t('attendanceReports.noDays') : t(`attendanceReports.none_${report}`)}</p>
        )}

        {data && 'report' in data && !('noTerm' in data) && data.report === 'weekly' && data.classes.filter((c) => !chosen || c.name === chosen).map((c) => {
          const lines = weekText(c, data.period);
          return (
            <article key={c.name ?? ''} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-semibold text-slate-900 dark:text-white">{lines[0]}</h2>
                <button type="button" className={`${btn} shrink-0`} onClick={() => navigator.clipboard.writeText(lines.join('\n')).then(() => toast.success(t('attendanceReports.copied')), () => toast.error(t('attendanceReports.copyFailed')))}><Copy className="h-4 w-4" /> {t('attendanceReports.copy')}</button>
              </div>
              {lines.slice(1).map((l) => <p key={l} className="mt-1 text-sm text-slate-700 dark:text-slate-200">{l}</p>)}
            </article>
          );
        })}

        {shown.filter((v) => v.rows.length).map((v, i) => (
          <div key={i}>
            {v.title && <h2 className="mb-1 text-sm font-semibold text-slate-900 dark:text-white">{v.title}</h2>}
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800"><tr>{v.head.map((c, j) => <th key={j} scope="col" className="whitespace-nowrap px-3 py-2 text-start text-xs font-medium text-slate-600 dark:text-slate-300">{c}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {v.rows.map((r, j) => (
                    <tr key={j} className="text-slate-800 dark:text-slate-100">
                      {r.map((c, k) => (
                        <td key={k} className={`px-3 py-2 tabular-nums ${k ? '' : 'whitespace-nowrap font-medium'}`}>
                          {!k && v.ids ? <Link href={`/attendance/person/${v.ids[j]}?role=${who}`} className="hover:text-indigo-600 hover:underline">{c.s}</Link> : c.s}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
        <p className="text-xs text-slate-500">{note} {t('attendanceReports.how')}</p>
      </section>
    </div>
  );
}

export default function AttendanceReportsPage() {
  return <Suspense fallback={null}><Reports /></Suspense>; // useSearchParams needs a boundary in a static page
}

"use client";
import React from 'react';
import {
  Users,
  GraduationCap,
  UserCheck,
  AlertTriangle,
  TrendingDown,
  TrendingUp,
  BarChart3,
  ArrowRight,
  Brain,
  BookOpen,
  Wifi,
  Activity,
  Fingerprint,
} from 'lucide-react';
import useSWR from 'swr';
import { useEnabledModules } from '@/hooks/useEnabledModules';
import dynamic from 'next/dynamic';
import { fetcher } from '@/utils/fetcher';
import Link from 'next/link';
import DashboardKPIs from '@/components/dashboard/DashboardKPIs';
import ClockHealthBadges from '@/components/attendance/ClockHealthBadges';
import IntelligenceStrip from '@/components/attendance/IntelligenceStrip';
import AttendanceChangeAlert from '@/components/attendance/AttendanceChangeAlert';
import HolidayBanner from '@/components/attendance/HolidayBanner';
import ClassAttendanceCounts from '@/components/attendance/ClassAttendanceCounts';
import DeviceStatusWidget from '@/components/dashboard/DeviceStatusWidget';
import SmsBalanceCard from '@/components/dashboard/SmsBalanceCard';
import { useAuth } from '@/contexts/AuthContext';
import { useI18n } from '@/components/i18n/I18nProvider';
import { toArabicDigits } from '@/lib/i18n/format';

/** Arabic-Indic digits when the interface is Arabic; unchanged in English. */
const ad = (v: string | number, isAr: boolean) => (isAr ? toArabicDigits(v) : String(v));


// Pulls in recharts (PieChart) — this is the main /dashboard route every
// user hits on login, so keep the chart lib out of its server compile pass.
const AttendanceInsights = dynamic(() => import('@/components/dashboard/AttendanceInsights'), { ssr: false });

// ─── Signal type helpers ──────────────────────────────────────────────────
const SIGNAL_STYLES: Record<string, { bg: string; border: string; text: string; icon: React.ReactNode }> = {
  warning:  { bg: 'bg-amber-50 dark:bg-amber-900/20',  border: 'border-amber-300 dark:border-amber-600',  text: 'text-amber-800 dark:text-amber-200',  icon: <AlertTriangle className="w-4 h-4 text-amber-500" /> },
  decline:  { bg: 'bg-red-50 dark:bg-red-900/20',      border: 'border-red-300 dark:border-red-600',      text: 'text-red-800 dark:text-red-200',      icon: <TrendingDown className="w-4 h-4 text-red-500" /> },
  positive: { bg: 'bg-emerald-50 dark:bg-emerald-900/20', border: 'border-emerald-300 dark:border-emerald-600', text: 'text-emerald-800 dark:text-emerald-200', icon: <TrendingUp className="w-4 h-4 text-emerald-500" /> },
  info:     { bg: 'bg-blue-50 dark:bg-blue-900/20',    border: 'border-blue-300 dark:border-blue-600',    text: 'text-blue-800 dark:text-blue-200',    icon: <BarChart3 className="w-4 h-4 text-blue-500" /> },
};

interface Signal {
  type: string;
  icon: string;
  label: string;
  detail: string;
  value: number;
  action: string;
}

function SignalCard({ signal }: { signal: Signal }) {
  const style = SIGNAL_STYLES[signal.type] ?? SIGNAL_STYLES.info;
  return (
    <Link href={signal.action} className={`flex items-start gap-3 p-3.5 rounded-xl border ${style.bg} ${style.border} hover:opacity-90 transition-opacity`}>
      <div className="mt-0.5 flex-shrink-0">{style.icon}</div>
      <div className="min-w-0 flex-1">
        <p className={`text-sm font-semibold ${style.text} truncate`}>{signal.label}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{signal.detail}</p>
      </div>
      <ArrowRight className="w-3.5 h-3.5 text-slate-400 flex-shrink-0 mt-1" />
    </Link>
  );
}

function IntelligenceSummary({ schoolId }: { schoolId: number | null }) {
  const { lang } = useI18n();
  const isAr = lang === 'ar';
  const { data, isLoading } = useSWR(
    schoolId ? '/api/intelligence/overview' : null,
    fetcher,
    { refreshInterval: 120_000 }
  );

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 space-y-2.5">
        <div className="flex items-center gap-2 mb-3">
          <Brain className="w-4 h-4 text-indigo-500" />
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{isAr ? 'إشارات الذكاء' : 'Intelligence Signals'}</span>
        </div>
        {[1, 2, 3].map(i => (
          <div key={i} className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
        ))}
      </div>
    );
  }

  const signals: Signal[] = data?.signals ?? [];
  const meta = data?.meta ?? {};

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Brain className="w-4 h-4 text-indigo-500" />
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{isAr ? 'إشارات الذكاء' : 'Intelligence Signals'}</span>
          {meta.currentTerm && (
            <span className="text-xs bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded-full">
              {meta.currentTerm.name}
            </span>
          )}
        </div>
        <Link href="/intelligence" className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 flex-shrink-0">
          {isAr ? 'التحليل الكامل' : 'Full analysis'} <ArrowRight className="w-3 h-3 rtl-flip" />
        </Link>
      </div>

      {signals.length === 0 ? (
        <div className="text-center py-6 text-slate-400 text-sm">
          {data
            ? (isAr ? 'لا توجد إشارات هذا الفصل — كل شيء واضح.' : 'No signals this term — all clear.')
            : (isAr ? 'لا توجد بيانات بعد لهذا الفصل.' : 'No data yet for this term.')}
        </div>
      ) : (
        <div className="space-y-2">
          {signals.slice(0, 6).map((s, i) => <SignalCard key={i} signal={s} />)}
        </div>
      )}

      {signals.length > 0 && (
        <Link
          href="/intelligence"
          className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors"
        >
          <BookOpen className="w-3.5 h-3.5" />
          {isAr ? 'عرض تقرير الذكاء الكامل' : 'View Full Intelligence Report'}
        </Link>
      )}
    </div>
  );
}

// ─── Attendance Intelligence insight card (Phase 4) ─────────────────────────
function AttendanceInsightCard({ schoolId }: { schoolId: number | null }) {
  const { lang } = useI18n();
  const isAr = lang === 'ar';
  const { data, isLoading } = useSWR(
    schoolId ? '/api/intelligence/attendance-overview' : null,
    fetcher,
    { refreshInterval: 120_000 }
  );
  const d = data?.data;

  // Don't render when no biometric data exists for this school
  if (!isLoading && (!d || d.tracked_days === 0)) return null;

  const TREND_ICON = {
    improving: <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />,
    declining:  <TrendingDown className="w-3.5 h-3.5 text-red-500" />,
    stable:     <Activity className="w-3.5 h-3.5 text-slate-400" />,
    no_data:    <Activity className="w-3.5 h-3.5 text-slate-400" />,
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 animate-pulse">
        <div className="h-4 w-48 bg-slate-100 dark:bg-slate-800 rounded mb-3" />
        <div className="flex gap-3">
          {[1, 2, 3].map(i => <div key={i} className="h-12 flex-1 bg-slate-100 dark:bg-slate-800 rounded-xl" />)}
        </div>
      </div>
    );
  }

  const trend = d?.week_trend ?? 'no_data';
  const weekDelta = d?.week_delta_pct;
  const deltaLabel = weekDelta === null ? '' : weekDelta > 0 ? `+${weekDelta}%` : `${weekDelta}%`;
  const trendColor = trend === 'improving' ? 'text-emerald-600' : trend === 'declining' ? 'text-red-600' : 'text-slate-500';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <Fingerprint className="w-4 h-4 text-violet-500" />
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">{isAr ? 'ذكاء الحضور' : 'Attendance Intelligence'}</span>
          <span className="text-xs bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 px-2 py-0.5 rounded-full">
            {ad(d?.tracked_days ?? 0, isAr)} {isAr ? 'يومًا مُتتبَّعًا' : 'days tracked'}
          </span>
        </div>
        <Link href="/intelligence?tab=attendance" className="text-xs text-violet-600 dark:text-violet-400 hover:underline flex items-center gap-1 flex-shrink-0">
          {isAr ? 'تقرير كامل' : 'Full report'} <ArrowRight className="w-3 h-3 rtl-flip" />
        </Link>
      </div>

      <div className="grid grid-cols-3 gap-2.5">
        {/* Metric 1: Today's scans */}
        <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 flex flex-col gap-1">
          <span className="text-xs text-slate-500 dark:text-slate-400">{isAr ? 'تم المسح اليوم' : 'Today Scanned'}</span>
          <span className="text-xl font-bold text-slate-900 dark:text-white">{ad(d?.today_scans ?? 0, isAr)}</span>
          <span className="text-xs text-slate-400">{isAr ? toArabicDigits(`من ${d?.total_enrolled ?? '–'} مسجَّل`) : `of ${d?.total_enrolled ?? '–'} enrolled`}</span>
        </div>

        {/* Metric 2: Week trend */}
        <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 flex flex-col gap-1">
          <span className="text-xs text-slate-500 dark:text-slate-400">{isAr ? 'اتجاه الأسبوع' : 'Week Trend'}</span>
          <div className="flex items-center gap-1">
            {TREND_ICON[trend as keyof typeof TREND_ICON] ?? TREND_ICON.no_data}
            <span className={`text-sm font-bold capitalize ${trendColor}`}>{trend === 'no_data' ? '–' : isAr ? ({ improving: 'في تحسّن', declining: 'في تراجع', stable: 'مستقر' } as Record<string, string>)[trend] ?? trend : trend}</span>
          </div>
          {deltaLabel && <span className={`text-xs font-medium ${trendColor}`}>{isAr ? toArabicDigits(`${deltaLabel} مقابل الأسبوع السابق`) : `${deltaLabel} vs prev week`}</span>}
        </div>

        {/* Metric 3: Coverage */}
        <div className="bg-slate-50 dark:bg-slate-800/50 rounded-xl p-3 flex flex-col gap-1">
          <span className="text-xs text-slate-500 dark:text-slate-400">{isAr ? 'تغطية البصمة' : 'Biometric Coverage'}</span>
          <span className="text-xl font-bold text-slate-900 dark:text-white">{isAr ? `${toArabicDigits(d?.scan_rate_pct ?? 0)}٪` : `${d?.scan_rate_pct ?? 0}%`}</span>
          <span className="text-xs text-slate-400">{isAr ? toArabicDigits(`${d?.total_scanned_students ?? 0} طالبًا تم مسحه`) : `${d?.total_scanned_students ?? 0} students scanned`}</span>
        </div>
      </div>

      <Link
        href="/intelligence?tab=attendance"
        className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 rounded-xl border border-violet-200 dark:border-violet-800 text-violet-700 dark:text-violet-300 text-sm font-medium hover:bg-violet-50 dark:hover:bg-violet-900/20 transition-colors"
      >
        <Activity className="w-3.5 h-3.5" />
        {isAr ? 'عرض ذكاء الحضور' : 'View Attendance Intelligence'}
      </Link>
    </div>
  );
}

const DashboardPage: React.FC = () => {
  const { t } = useI18n();
  const { user } = useAuth();
  const schoolId = user?.schoolId ?? null;
  // Leave out what the school's subscription does not include; an empty card would read as "all clear".
  const { canOpen } = useEnabledModules();
  const hasAttendance = canOpen('/attendance'), hasIntelligence = canOpen('/intelligence');

  // Overview KPIs
  const { data: overviewData, isLoading } = useSWR(
    schoolId ? `/api/dashboard/overview` : null,
    fetcher,
    { refreshInterval: 60_000 }
  );
  const overview = overviewData?.data;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      {/* ── Top bar ─────────────────────────────────────────────────────── */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="text-xl font-bold text-slate-900 dark:text-white">{t('nav.dashboard')}</span>
          </div>
          <div className="flex items-center gap-2">
            {hasIntelligence && <Link
              href="/intelligence"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-sm font-medium hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors"
            >
              <Brain className="w-3.5 h-3.5" />
              {t('modules.intelligence')}
            </Link>}
            <Link
              href="/students/list"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-sm font-medium hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
            >
              <Users className="w-3.5 h-3.5" />
              {t('people.students')}
            </Link>
          </div>
        </div>
      </div>

      {/* ── Main content ─────────────────────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 py-5 space-y-5">

        {/* Shown only while school is on holiday */}
        {hasAttendance && <HolidayBanner />}
        {hasAttendance && <AttendanceChangeAlert />}

        {/* KPIs — always visible */}
        <DashboardKPIs data={overview?.kpis} attendance={(overview as any)?.attendance} />

        {/* Present / absent / late for a chosen day: every class, and staff by department */}
        {hasAttendance && <ClassAttendanceCounts />}

        {/* Device clock health — trust indicator for today's attendance numbers */}
        {hasAttendance && <ClockHealthBadges />}

        {/* Attendance is infrastructure, not a logbook: the full intelligence
            layer (health, behaviour watch-list, gaps, clock, identity, devices)
            summarised with links, right on the main dashboard. */}
        {hasAttendance && <IntelligenceStrip />}

        {/* Attendance intelligence — pie distribution + most absent/late/best */}
        {hasAttendance && <AttendanceInsights />}

        {/* Two-column grid: signals left, widgets right */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">

          {/* Intelligence signals — spans 1 col on md, 2 on lg */}
          <div className="md:col-span-1 lg:col-span-2 space-y-4">
            {hasIntelligence && <IntelligenceSummary schoolId={schoolId} />}
            {hasIntelligence && <AttendanceInsightCard schoolId={schoolId} />}
          </div>

          {/* Right column: device status. (AttendanceToday widget removed —
              the role-labeled attendance cards at the top already carry
              today's staff/learner numbers; it was a duplicate.) */}
          <div className="space-y-4">
            <SmsBalanceCard />
            <DeviceStatusWidget />
          </div>
        </div>

        {/* Quick nav links */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
          {[
            { href: '/intelligence?tab=risk', icon: <AlertTriangle className="w-4 h-4" />, label: `${t('people.students')} — ${t('common.warning')}`, color: 'text-red-600 bg-red-50 dark:bg-red-900/20' },
            { href: '/intelligence?tab=classes', icon: <GraduationCap className="w-4 h-4" />, label: `${t('orgUnits.classes')} — ${t('common.details')}`, color: 'text-violet-600 bg-violet-50 dark:bg-violet-900/20' },
            { href: '/intelligence?tab=patterns', icon: <UserCheck className="w-4 h-4" />, label: `${t('people.students')} — ${t('common.summary')}`, color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/20' },
            { href: '/intelligence?tab=subjects', icon: <BookOpen className="w-4 h-4" />, label: `${t('academic.subjects')} — ${t('common.summary')}`, color: 'text-amber-600 bg-amber-50 dark:bg-amber-900/20' },
            { href: '/intelligence?tab=trends', icon: <TrendingUp className="w-4 h-4" />, label: `${t('academicTime.term')} — ${t('common.details')}`, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-900/20' },
            { href: '/intelligence?tab=attendance', icon: <Activity className="w-4 h-4" />, label: `${t('academic.attendance')} — ${t('common.warning')}`, color: 'text-violet-600 bg-violet-50 dark:bg-violet-900/20' },
          ].filter((l) => canOpen(l.href)).map(({ href, icon, label, color }) => (
            <Link
              key={href}
              href={href}
              className="flex flex-col items-center gap-2 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:shadow-md active:scale-[0.98] transition-all"
            >
              <div className={`p-2.5 rounded-xl ${color}`}>{icon}</div>
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300 text-center leading-tight">{label}</span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};

export default DashboardPage;

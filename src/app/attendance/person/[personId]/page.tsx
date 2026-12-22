'use client';
/** One person's attendance on its own page; opened from Attendance Profiles. */
import React from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import PersonAttendance from '@/components/attendance/PersonAttendance';

export default function PersonAttendancePage() {
  const { t } = useI18n();
  const personId = Number(useParams<{ personId: string }>().personId);
  const role = useSearchParams().get('role') === 'staff' ? 'staff' : 'student';
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
      <Link href="/attendance/profiles" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-indigo-600 dark:text-slate-300">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('attendancePages.profiles.title')}
      </Link>
      <PersonAttendance personId={personId} role={role} showName />
    </div>
  );
}

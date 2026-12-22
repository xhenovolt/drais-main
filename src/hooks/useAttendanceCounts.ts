'use client';
import useSWR from 'swr';
import type { CountsResult } from '@/lib/attendance/insights/class-counts';

export interface AttendanceCounts {
  success: boolean; offline?: boolean; date: string; isToday: boolean; holiday?: boolean; ownClassesOnly: boolean;
  learners?: CountsResult;
  /** null for teachers, who see their own classes only */
  staff?: CountsResult | null;
}

/** Not apiFetch: that raises an error toast, and users without attendance access must just not see the numbers. */
const fetcher = async (url: string): Promise<AttendanceCounts> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};

/** One request per date, shared by every dashboard card that asks for the same day. */
export function useAttendanceCounts(date: string | null) {
  return useSWR<AttendanceCounts, Error & { status?: number }>(
    date ? `/api/attendance/class-counts?date=${date}` : null, fetcher,
    // No keepPreviousData: one day's numbers must never sit under another day's date while loading.
    { refreshInterval: (d) => (d?.isToday ? 60_000 : 0), shouldRetryOnError: false },
  );
}

'use client';
/** Limits used by the attendance predictions. Binds to GET/PUT /api/attendance/settings/predictions. */
import React, { useState } from 'react';
import useSWR from 'swr';
import { Loader2, Save, TrendingUp } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { DEFAULTS, LIMITS, type PredictionSettings as Values } from '@/lib/attendance/insights/predictions';

const FIELDS = Object.keys(LIMITS) as Array<keyof Values>;
const fetcher = async (url: string): Promise<{ settings: Values }> => {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw Object.assign(new Error('Failed to load'), { status: res.status });
  return res.json();
};

export default function PredictionSettings() {
  const { t, formatNumber } = useI18n();
  const g = (k: string, v?: Record<string, string | number>) => t(`predictions.${k}`, v);
  const { data, error, mutate } = useSWR('/api/attendance/settings/predictions', fetcher, { shouldRetryOnError: false, revalidateOnFocus: false });
  const [draft, setDraft] = useState<Partial<Record<keyof Values, string>>>({});
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const box = 'bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5';
  if (!data) return <div className={`${box} text-sm text-gray-500`}>{error ? g(error.status === 403 ? 'settingsAdmin' : 'failed') : <Loader2 className="h-4 w-4 animate-spin" />}</div>;

  const value = (k: keyof Values) => draft[k] ?? String(data.settings[k]);
  const bad = (k: keyof Values) => { const n = Number(value(k)); return value(k).trim() === '' || !Number.isInteger(n) || n < LIMITS[k][0] || n > LIMITS[k][1]; };
  const save = async () => {
    setState('saving');
    try {
      const res = await fetch('/api/attendance/settings/predictions', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(FIELDS.map((k) => [k, Number(value(k))]))),
      });
      if (!res.ok) throw new Error('Save failed');
      await mutate(await res.json(), { revalidate: false });
      setDraft({}); setState('saved');
    } catch { setState('failed'); }
  };
  return (
    <div className={`${box} space-y-4`}>
      <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white"><TrendingUp className="h-4 w-4 text-indigo-500" /> {g('title')}</h2>
      <p className="text-xs text-gray-500 dark:text-gray-400">{g('settingsHelp')}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((k) => (
          <label key={k} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {g(`set_${k}`)}
            <input
              type="number" min={LIMITS[k][0]} max={LIMITS[k][1]} value={value(k)} aria-invalid={bad(k)}
              onChange={(e) => { setDraft({ ...draft, [k]: e.target.value }); setState('idle'); }}
              className={`mt-1 block w-28 rounded-lg border bg-white px-3 py-2 text-sm text-gray-900 dark:bg-gray-700 dark:text-white ${bad(k) ? 'border-red-500' : 'border-gray-300 dark:border-gray-600'}`}
            />
            <span className="mt-1 block text-xs font-normal text-gray-500">{g('range', { min: formatNumber(LIMITS[k][0]), max: formatNumber(LIMITS[k][1]), usual: formatNumber(DEFAULTS[k]) })}</span>
          </label>
        ))}
      </div>
      <div className="flex items-center justify-end gap-3">
        <span role="status" className={`text-sm ${state === 'failed' ? 'text-red-600' : 'text-green-700 dark:text-green-400'}`}>{state === 'saved' ? g('saved') : state === 'failed' ? g('saveFailed') : ''}</span>
        <button type="button" onClick={save} disabled={state === 'saving' || FIELDS.some(bad)} className="flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"><Save className="h-4 w-4" /> {g('save')}</button>
      </div>
    </div>
  );
}

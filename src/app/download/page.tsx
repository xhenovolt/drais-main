'use client';

/** Get the DRAIS apps. Open to everyone; the files come from DRAIS's own address (see src/middleware.ts). */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowLeft, Download as DownloadIcon, Monitor, Smartphone, Terminal } from 'lucide-react';
import SystemThemeWrapper from '@/components/auth/SystemThemeWrapper';
import { BrandBadge } from '@/components/brand/Logo';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { Download } from '@/lib/downloads/releases';

type Device = 'windows' | 'linux' | 'android';
const APPS: Array<{ device: Device; Icon: typeof Monitor; other?: Download }> = [
  { device: 'windows', Icon: Monitor, other: 'windows-portable' },
  { device: 'android', Icon: Smartphone },
  { device: 'linux', Icon: Terminal, other: 'linux-appimage' },
];

const load = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

export default function DownloadPage() {
  const { t } = useI18n();
  const { data, error } = useSWR<{ version: string; files: Partial<Record<Download, { size: number }>> }>('/api/downloads', load);
  const [mine, setMine] = useState<Device | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ua = navigator.userAgent;
    setMine(/Android/i.test(ua) ? 'android' : /Windows/i.test(ua) ? 'windows' : /Linux/i.test(ua) ? 'linux' : null);
    setFailed(new URLSearchParams(window.location.search).has('failed'));
  }, []);

  const size = (d: Download) => {
    const bytes = data?.files[d]?.size;
    return bytes ? ` (${t('downloadPage.size', { mb: Math.round(bytes / 1_048_576) })})` : '';
  };
  const apps = [...APPS].sort((a, b) => Number(b.device === mine) - Number(a.device === mine));

  return (
    <SystemThemeWrapper>
      <div className="min-h-screen bg-gray-50 px-4 py-10 dark:bg-gray-900">
        <div className="mx-auto max-w-2xl">
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('downloadPage.back')}
          </Link>
          <div className="mb-6 mt-6 flex items-center gap-4">
            <BrandBadge size={52} className="!rounded-xl shadow" />
            <div>
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('downloadPage.title')}</h1>
              {data && <p className="text-sm text-gray-500 dark:text-gray-400">{t('downloadPage.version', { version: data.version })}</p>}
            </div>
          </div>

          {(error || failed) && (
            <p role="alert" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-700 dark:bg-amber-900/20 dark:text-amber-200">
              {t('downloadPage.unavailable')}
            </p>
          )}

          <div className="space-y-4">
            {apps.map(({ device, Icon, other }) => (
              <section key={device} className={`rounded-xl border bg-white p-5 dark:bg-gray-800 ${device === mine ? 'border-indigo-400 dark:border-indigo-500' : 'border-gray-200 dark:border-gray-700'}`}>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                  <Icon className="h-7 w-7 shrink-0 text-indigo-600 dark:text-indigo-400" />
                  <div className="min-w-0 flex-1 basis-48">
                    <h2 className="font-semibold text-gray-900 dark:text-white">{t(`downloadPage.${device}.name`)}</h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">{t(`downloadPage.${device}.for`)}</p>
                  </div>
                  {data?.files[device] && (
                    <a href={`/download/${device}`} className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap sm:w-auto rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700">
                      <DownloadIcon className="h-4 w-4" /> {t('downloadPage.download')}{size(device)}
                    </a>
                  )}
                </div>
                <p className="mt-3 text-sm leading-relaxed text-gray-600 dark:text-gray-300">{t(`downloadPage.${device}.how`)}</p>
                {other && data?.files[other] && (
                  <a href={`/download/${other}`} className="mt-2 inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400">
                    {t(`downloadPage.${device}.other`)}{size(other)}
                  </a>
                )}
              </section>
            ))}
          </div>
        </div>
      </div>
    </SystemThemeWrapper>
  );
}

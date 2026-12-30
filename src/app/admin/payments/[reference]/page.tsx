'use client';

/** Receipt for one mobile money payment, ready to print. */
import React from 'react';
import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import { Printer } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

interface Receipt {
  status: string; purpose: string; description: string; item: { units?: number }; amountUgx: number; phone: string | null;
  network: string | null; paidAt: string | null; receiptNo: string; providerId: string | null; school: string;
}
const fetcher = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

export default function ReceiptPage() {
  const { reference } = useParams<{ reference: string }>();
  const router = useRouter();
  const { t, lang, formatNumber } = useI18n();
  const { data, error } = useSWR<Receipt>(`/api/payments/${reference}`, fetcher);
  const n = (v: number) => (lang === 'ar' ? formatNumber(v) : v.toLocaleString('en-US'));
  const tr = (k: string, v?: Record<string, string | number>) => t(`commPages.receipt.${k}`, v ?? {});

  const rows: Array<[string, React.ReactNode]> = data ? [
    [tr('number'), data.receiptNo],
    [tr('school'), data.school],
    [tr('for'), data.purpose === 'sms' ? tr('sms', { n: n(Number(data.item.units ?? 0)) }) : data.description],
    [tr('amount'), <b key="a" className="text-lg">{tr('ugx', { n: n(data.amountUgx) })}</b>],
    [tr('date'), data.paidAt ? new Date(data.paidAt).toLocaleString(lang === 'ar' ? 'ar-EG' : undefined) : ''],
    [tr('phone'), <span key="p" dir="ltr">{data.phone} {data.network ? `(${data.network === 'mtn' ? 'MTN' : 'Airtel'})` : ''}</span>],
    [tr('providerId'), <span key="i" dir="ltr" className="text-xs break-all">{data.providerId}</span>],
  ] : [];

  return (
    <div className="max-w-xl mx-auto px-4 py-6 space-y-4">
      {error && <p className="text-sm text-red-600">{tr('loadError')}</p>}
      {data && data.status !== 'successful' && <p className="text-sm text-amber-700 dark:text-amber-300">{tr('notPaid')}</p>}
      {data?.status === 'successful' && (
        <>
          <section className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white print:bg-white print:text-black print:border-0 p-6">
            <div className="text-sm font-bold text-indigo-600">DRAIS</div>
            <h1 className="text-xl font-bold mb-4">{tr('title')}</h1>
            <dl className="divide-y divide-gray-100 dark:divide-gray-700 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-gray-500 dark:text-gray-400 print:text-gray-600 shrink-0">{k}</dt><dd className="text-end">{v}</dd></div>
              ))}
            </dl>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-4">{tr('thanks')}</p>
          </section>
          <div className="flex gap-2 print:hidden">
            <button onClick={() => window.print()} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm"><Printer className="w-4 h-4" /> {tr('print')}</button>
            <button onClick={() => router.back()} className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm">{tr('back')}</button>
          </div>
        </>
      )}
    </div>
  );
}

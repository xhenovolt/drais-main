'use client';

/**
 * One payment: its receipt, ready to print. A payer also comes back here from the card page, so while the payment is open
 * it follows it. Coming back proves nothing; the server asks MarzPay.
 */
import React, { useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { CheckCircle2, CircleAlert, Loader2, Printer } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

interface Receipt {
  status: string; purpose: string; description: string; item: { units?: number }; amountUgx: number; phone: string | null;
  network: string | null; payUrl: string | null; paidAt: string | null; receiptNo: string; providerId: string | null; school: string;
}
const isOpen = (s?: string) => s === 'initiated' || s === 'pending' || s === 'expired';
const WHERE: Record<string, string> = { sms: '/admin/sms/buy', machine: '/attendance/devices', subscription: '/subscription' };
const fetcher = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(String(r.status)); return r.json(); };

export default function ReceiptPage() {
  const { reference } = useParams<{ reference: string }>();
  const { t, lang, formatNumber } = useI18n();
  const { data, error } = useSWR<Receipt>(`/api/payments/${reference}`, fetcher, { refreshInterval: (d) => (isOpen(d?.status) ? 4000 : 0) });
  // The banner about an expired subscription must go as soon as it is paid.
  const paidPlan = data?.status === 'successful' && data.purpose === 'subscription';
  useEffect(() => { if (paidPlan) window.dispatchEvent(new Event('drais-subscription')); }, [paidPlan]);
  const n = (v: number) => (lang === 'ar' ? formatNumber(v) : v.toLocaleString('en-US'));
  const tr = (k: string, v?: Record<string, string | number>) => t(`commPages.receipt.${k}`, v ?? {});

  const rows: Array<[string, React.ReactNode]> = data ? [
    [tr('number'), data.receiptNo],
    [tr('school'), data.school],
    [tr('for'), data.purpose === 'sms' ? tr('sms', { n: n(Number(data.item.units ?? 0)) }) : data.description],
    [tr('amount'), <b key="a" className="text-lg">{tr('ugx', { n: n(data.amountUgx) })}</b>],
    [tr('date'), data.paidAt ? new Date(data.paidAt).toLocaleString(lang === 'ar' ? 'ar-EG' : undefined) : ''],
    data.network === 'card' ? [tr('phone'), tr('card')] : [tr('phone'), <span key="p" dir="ltr">{data.phone} {data.network ? `(${data.network === 'mtn' ? 'MTN' : 'Airtel'})` : ''}</span>],
    [tr('providerId'), <span key="i" dir="ltr" className="text-xs break-all">{data.providerId}</span>],
  ] : [];

  return (
    <div className="max-w-xl mx-auto px-4 py-6 space-y-4">
      {error && <p className="text-sm text-red-600">{tr('loadError')}</p>}
      {data && data.status !== 'successful' && (
        <section role="status" className="rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white p-6 space-y-4 text-sm">
          <p className="flex items-start gap-3 font-medium">{isOpen(data.status) ? <Loader2 className="w-5 h-5 animate-spin text-indigo-600 shrink-0" /> : <CircleAlert className="w-5 h-5 text-red-600 shrink-0" />}
            {tr(isOpen(data.status) ? 'checking' : data.status === 'review' ? 'review' : 'failed')}</p>
          {isOpen(data.status) && <p className="text-gray-600 dark:text-gray-300">{tr('checkingHelp')}</p>}
          <div className="flex flex-wrap gap-2">
            {isOpen(data.status) && data.payUrl && <a href={data.payUrl} className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white">{tr('openCard')}</a>}
            <Link href={WHERE[data.purpose] ?? '/dashboard'} className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600">{tr('back')}</Link>
          </div>
        </section>
      )}
      {data?.status === 'successful' && (
        <>
          <p role="status" className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-400 print:hidden"><CheckCircle2 className="w-5 h-5" /> {tr('paid')}</p>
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
            <Link href={WHERE[data.purpose] ?? '/dashboard'} className="px-4 py-2 rounded-lg border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 text-sm">{tr('continue')}</Link>
          </div>
        </>
      )}
    </div>
  );
}

'use client';

/**
 * A school's subscription: plan, dates, renewing by mobile money or card, payments and receipts.
 * Shown on /subscription, and on the login screen itself when the school that just signed in has expired.
 */
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR, { mutate as globalMutate } from 'swr';
import { CheckCircle2, CircleAlert, Loader2, Smartphone } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { PayMethod, goToCardPage, type Method } from '@/components/payments/PayMethod';
import { usePaymentStatus } from '@/components/payments/usePaymentStatus';
import { ugNetwork } from '@/lib/payments/rules';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import { isEnglishText } from '@/lib/toast';

type Duration = 'month' | 'term' | 'year';
interface Offer { duration: Duration; priceUgx: number; startDate: string; endDate: string; planStartsNow: boolean }
interface Plan { code: string; name: string; includes: string[]; limits: Record<string, number | null>; installationUgx: number; offers: Offer[] }
interface Payload {
  success?: boolean; error?: string; canPay: boolean; configured: boolean; cards?: boolean; school: string; planCode: string | null; startDate: string | null;
  state: { state: 'active' | 'grace' | 'expired'; trial: boolean; endDate: string | null; daysLeft: number | null; graceDaysLeft: number | null };
  plan: Plan | null; nextPlan: { name: string; startDate: string } | null; plans: Plan[];
  payments: Array<{ reference: string; receiptNo: string; planName: string; duration: Duration | null; amountUgx: number; status: string; reason: string | null; createdAt: string }>;
  recorded: Array<{ id: number; amountUgx: number; method: string | null; paidAt: string }>;
}
type Msg = { ok: boolean; key: string; vars?: Record<string, string>; raw?: string | null };

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json());
const newKey = () => (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
const box = 'rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800';

export function SubscriptionPanel({ onRenewed, compact = false }: { onRenewed?: () => void; compact?: boolean }) {
  const { data, error, mutate } = useSWR<Payload>('/api/subscription', fetcher, { refreshInterval: 30_000 });
  const { t, lang, formatNumber, digits } = useI18n();
  const tr = (k: string, v?: Record<string, string | number>) => t(`subscriptionPage.${k}`, v ?? {});
  const n = (v: number) => (lang === 'ar' ? formatNumber(v) : v.toLocaleString('en-US'));
  const ugx = (v: number) => tr('ugx', { n: n(v) });
  const date = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00Z` : d).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const say = (m: Msg) => (m.raw && !(lang === 'ar' && isEnglishText(m.raw)) ? m.raw : tr(m.key, m.vars));

  const [planCode, setPlanCode] = useState<string | null>(null);
  const [duration, setDuration] = useState<Duration | null>(null);
  const [phone, setPhone] = useState('');
  const [chosen, setMethod] = useState<Method>('mobile_money');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [waiting, setWaiting] = useState<number | null>(null);
  /** One id per attempt, renewed only once the attempt has ended: a double click or a resend cannot pay twice. */
  const attempt = useRef(newKey());
  const prompt = useRef<HTMLDivElement>(null);
  useEffect(() => { if (waiting) prompt.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, [waiting]);
  useEffect(() => { try { const p = localStorage.getItem('drais-topup-phone'); if (p) setPhone(p); } catch { /* optional */ } }, []);

  const { secondsLeft, follow } = usePaymentStatus(({ kind, reply }) => {
    setWaiting(null);
    attempt.current = newKey();
    setMsg(kind === 'successful' ? { ok: true, key: 'm.paid' } : kind === 'failed' ? { ok: false, key: 'm.notCompleted', raw: reply?.reason } : { ok: false, key: kind === 'review' ? 'm.review' : 'm.waiting' });
    void mutate();
    if (kind === 'successful') { void globalMutate('/api/auth/me'); window.dispatchEvent(new Event('drais-subscription')); onRenewed?.(); }
  });

  if (error) return <p className="text-sm text-red-600">{tr('loadError')}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> {tr('loading')}</p>;
  if (!data.success) return <p className="text-sm text-red-600">{tr('loadError')}</p>;

  const s = data.state;
  const plan = data.plans.find((p) => p.code === planCode) ?? data.plans.find((p) => p.code === data.planCode) ?? data.plans[0];
  const offer = plan?.offers.find((o) => o.duration === duration) ?? plan?.offers[plan.offers.length - 1];
  const total = offer ? offer.priceUgx + plan.installationUgx : 0;
  const network = ugNetwork(normalizeUgPhone(phone));
  const method: Method = data.cards ? chosen : 'mobile_money';
  const locked = busy || waiting != null;
  const limits = (p: Plan) => ['learners', 'staff', 'devices'].map((k) => (p.limits?.[k] ? tr(`limit.${k}`, { n: n(Number(p.limits[k])) }) : null)).filter((x): x is string => !!x);

  const pay = async () => {
    if (!offer) return;
    setMsg(null); setBusy(true);
    try {
      const r = await fetch('/api/subscription', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ planCode: plan.code, duration: offer.duration, expectedUgx: total, method, phone, clientKey: attempt.current }) });
      const j = await r.json();
      if (!r.ok) {
        if (j.reference && r.status === 409) { setWaiting(total); follow(j.reference); return; }   // already on the phone
        attempt.current = newKey();
        setMsg({ ok: false, key: 'm.couldNotStart', raw: j.error || null });
        if (r.status === 409) void mutate();
        return;
      }
      if (j.payUrl) { attempt.current = newKey(); goToCardPage(j.payUrl); return; }
      try { localStorage.setItem('drais-topup-phone', phone); } catch { /* optional */ }
      setWaiting(j.amountUgx); follow(j.reference);
    } catch { setMsg({ ok: false, key: 'm.network' }); }   // same attempt id next time, in case the request did arrive
    finally { setBusy(false); }
  };

  const tone = s.state === 'expired' ? 'border-red-300 dark:border-red-800' : s.state === 'grace' || (s.daysLeft != null && s.daysLeft <= 14) ? 'border-amber-300 dark:border-amber-700' : 'border-gray-200 dark:border-gray-700';
  return (
    <div className="space-y-5 text-gray-900 dark:text-white">
      <section className={`rounded-xl border ${tone} bg-white dark:bg-gray-800 p-5`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold">{s.trial ? tr('freeTrial') : data.plan?.name ?? tr('noPlan')}</h2>
          <span className={`text-sm font-medium ${s.state === 'expired' ? 'text-red-600 dark:text-red-400' : s.state === 'grace' ? 'text-amber-700 dark:text-amber-300' : 'text-green-700 dark:text-green-400'}`}>{tr(`state.${s.state}`)}</span>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-1">
          {s.state === 'expired' ? (s.endDate ? tr('expiredText', { date: date(s.endDate) }) : tr('expiredNoDate'))
            : s.state === 'grace' ? tr('graceText', { date: date(s.endDate!), n: n(s.graceDaysLeft!) })
            : !s.endDate ? tr('openEnded') : s.daysLeft === 0 ? tr('lastDay', { date: date(s.endDate) }) : tr('activeText', { date: date(s.endDate), n: n(s.daysLeft!) })}
        </p>
        {data.startDate && !s.trial && !compact && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{tr('since', { date: date(data.startDate) })}</p>}
        {data.nextPlan && <p className="text-sm mt-2">{tr('nextPlan', { plan: data.nextPlan.name, date: date(data.nextPlan.startDate) })}</p>}
        {!compact && !s.trial && data.plan && (data.plan.includes.length > 0 || limits(data.plan).length > 0) && (
          <ul className="mt-3 text-sm text-gray-600 dark:text-gray-300 list-disc ps-5 space-y-0.5">{[...limits(data.plan), ...data.plan.includes].map((x) => <li key={x}>{x}</li>)}</ul>
        )}
      </section>

      {!data.canPay && <p className="text-sm text-gray-600 dark:text-gray-300">{tr('askAdmin')}</p>}
      {data.canPay && (!data.configured || (data.plans.length === 0 && (s.endDate || s.state === 'expired'))) && <p className="rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-200 text-sm p-3">{tr('notOnSale')}</p>}

      {/* On the login screen the form goes away once the school is active: a big Pay button there invites paying twice. */}
      {data.canPay && data.configured && plan && offer && !(compact && s.state === 'active' && waiting == null) && (
        <section className={`${box} p-5 space-y-4`} aria-label={tr('renew')}>
          <h2 className="font-semibold">{tr(s.trial ? 'choose' : 'renew')}</h2>
          {data.plans.length > 1 && (
            <fieldset disabled={locked} className="grid gap-2 sm:grid-cols-2"><legend className="sr-only">{tr('plan')}</legend>
              {data.plans.map((p) => (
                <label key={p.code} className={`rounded-lg border p-3 cursor-pointer text-sm ${p.code === plan.code ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-gray-300 dark:border-gray-600'}`}>
                  <input type="radio" name="plan" className="sr-only" checked={p.code === plan.code} onChange={() => setPlanCode(p.code)} />
                  <span className="font-semibold">{p.name}</span>{p.code === data.planCode && <span className="text-xs text-gray-500 dark:text-gray-400"> · {tr('yourPlan')}</span>}
                  <span className="block text-xs text-gray-600 dark:text-gray-300 mt-1">{[...limits(p), ...p.includes].join(' · ')}</span>
                </label>
              ))}
            </fieldset>
          )}
          <fieldset disabled={locked} className="grid grid-cols-3 gap-2"><legend className="text-sm font-medium mb-1">{tr('howLong')}</legend>
            {plan.offers.map((o) => (
              <label key={o.duration} className={`rounded-lg border p-3 cursor-pointer text-center ${o.duration === offer.duration ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-gray-300 dark:border-gray-600'}`}>
                <input type="radio" name="duration" className="sr-only" checked={o.duration === offer.duration} onChange={() => setDuration(o.duration)} />
                <span className="block text-sm">{tr(`duration.${o.duration}`)}</span><b className="block text-sm tabular-nums">{ugx(o.priceUgx)}</b>
              </label>
            ))}
          </fieldset>
          <div className="rounded-lg bg-indigo-50 dark:bg-indigo-900/20 p-3 text-sm space-y-1" aria-live="polite">
            {plan.installationUgx > 0 && <p>{tr('installation', { amount: ugx(plan.installationUgx) })}</p>}
            <p className="font-semibold">{tr('total', { amount: ugx(total) })}</p>
            <p>{tr('newEnd', { date: date(offer.endDate) })}</p>
            {plan.code !== data.planCode && !offer.planStartsNow && <p>{tr('planLater', { plan: plan.name, date: date(offer.startDate) })}</p>}
          </div>
          {data.cards && <PayMethod value={method} onChange={setMethod} disabled={locked} />}
          {method === 'mobile_money' && <div>
            <label htmlFor="sub-phone" className="text-sm font-medium flex items-center gap-1"><Smartphone className="w-4 h-4" /> {tr('phone')}</label>
            <input id="sub-phone" inputMode="tel" dir="ltr" placeholder={digits('0772 123 456')} value={phone} disabled={locked} onChange={(e) => setPhone(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700" />
            {phone.replace(/\D/g, '').length >= 10 && <p className={`text-xs mt-1 font-medium ${network ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{t(`commPages.buy.net.${network ?? 'none'}`)}</p>}
          </div>}
          <button onClick={pay} disabled={locked || (method === 'mobile_money' && !network)} className="w-full px-6 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium disabled:opacity-50">{busy ? tr('starting') : tr('pay', { amount: ugx(total) })}</button>
          {waiting != null && (
            <div ref={prompt} role="status" className="flex items-start gap-3 rounded-lg border border-indigo-200 dark:border-indigo-800 p-3 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-indigo-600 shrink-0" />
              <div>{tr('approve', { amount: ugx(waiting) })}<div className="text-xs text-gray-500 dark:text-gray-400 mt-1 tabular-nums">{t('commPages.buy.timeLeft', { time: digits(`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`) })}</div></div>
            </div>
          )}
        </section>
      )}

      {msg && (
        <div role="status" className={`flex items-start gap-2 rounded-lg p-3 text-sm ${msg.ok ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200' : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'}`}>
          {msg.ok ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <CircleAlert className="w-5 h-5 shrink-0" />}<span>{say(msg)}</span>
        </div>
      )}

      {data.canPay && !compact && (
        <section>
          <h2 className="text-sm font-semibold mb-2">{tr('payments')}</h2>
          {data.payments.length + data.recorded.length === 0 ? <p className="text-sm text-gray-500">{tr('noPayments')}</p> : (
            <ul className={`${box} divide-y divide-gray-100 dark:divide-gray-700 text-sm`}>
              {data.payments.map((p) => (
                <li key={p.reference} className="px-4 py-3 flex justify-between gap-4">
                  <div><div>{p.planName}{p.duration && ` · ${tr(`duration.${p.duration}`)}`}</div><div className="text-xs text-gray-500 dark:text-gray-400">{date(p.createdAt)}</div></div>
                  <div className="text-end"><div className="tabular-nums">{ugx(p.amountUgx)}</div>
                    {p.status === 'successful' ? <Link href={`/admin/payments/${p.reference}`} className="text-xs text-indigo-600 dark:text-indigo-400 underline">{tr('receipt')}</Link> : <span className="text-xs text-gray-500 dark:text-gray-400">{tr(`st.${p.status}`)}</span>}</div>
                </li>
              ))}
              {data.recorded.map((p) => (
                <li key={`r${p.id}`} className="px-4 py-3 flex justify-between gap-4">
                  <div><div>{tr('recorded')}</div><div className="text-xs text-gray-500 dark:text-gray-400">{date(p.paidAt)}</div></div><div className="tabular-nums">{ugx(p.amountUgx)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

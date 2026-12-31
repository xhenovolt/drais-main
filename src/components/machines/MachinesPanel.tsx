'use client';

/**
 * The school's attendance machines: whether each one's scans are counted and why not, adding one by serial number,
 * paying for one beyond the plan, and its secret address.
 */
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { CheckCircle2, CircleAlert, Copy, KeyRound, Loader2, Plus, Smartphone, X } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { PayMethod, goToCardPage, type Method } from '@/components/payments/PayMethod';
import { usePaymentStatus } from '@/components/payments/usePaymentStatus';
import { ugNetwork } from '@/lib/payments/rules';
import { normalizeUgPhone } from '@/lib/sms/topup-math';
import { isEnglishText } from '@/lib/toast';

interface Machine {
  sn: string; name: string | null; location: string | null; lastSeen: string | null; state: 'active' | 'pending' | 'blocked'; reason: string | null; blockReason: string | null;
  keySet: boolean; keyUsed: boolean; feePaidUntil: string | null;
}
interface Payload {
  ruleOn: boolean; canManage: boolean; canPay: boolean; cards?: boolean; claims: Array<{ sn: string; expiresAt: string; connected: boolean }>;
  limit: number | null; feeUgx: number | null; feeUntil: string | null; machines: Machine[];
}

const URL = '/api/machines';
const newKey = () => (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
async function call<T>(body?: unknown): Promise<T> {
  const r = await fetch(URL, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || ''), { status: r.status, reference: j.reference });
  return j;
}
const input = 'mt-1 w-full px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-slate-700';
const primary = 'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium disabled:opacity-50';
const plain = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 text-sm hover:bg-gray-50 dark:hover:bg-slate-700 disabled:opacity-50';
const TONE = { active: 'text-green-700 dark:text-green-400', pending: 'text-amber-700 dark:text-amber-300', blocked: 'text-red-600 dark:text-red-400' };

export function MachinesPanel({ onChange }: { onChange?: () => void }) {
  const { t, lang, formatNumber, digits } = useI18n();
  const tr = (k: string, v?: Record<string, string | number>) => t(`machinesPage.${k}`, v ?? {});
  const said = (e: unknown) => { const m = e instanceof Error ? e.message : ''; return m && !(lang === 'ar' && isEnglishText(m)) ? m : tr('failed'); };
  const { data, error, mutate } = useSWR<Payload>(URL, () => call<Payload>(), { refreshInterval: (d) => (d?.claims.length ? 4000 : 60_000) });
  const [open, setOpen] = useState<{ kind: 'add' } | { kind: 'secret' | 'pay'; sn: string } | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  // A claim that is gone was either proved by a scan or ran out.
  const waiting = useRef<string[]>([]);
  useEffect(() => {
    if (!data) return;
    const now = data.claims.map((c) => c.sn);
    const gone = waiting.current.find((sn) => !now.includes(sn));
    waiting.current = now;
    if (!gone) return;
    const added = data.machines.some((m) => m.sn.toUpperCase() === gone);
    setNote({ ok: added, text: t(added ? 'machinesPage.added' : 'machinesPage.addExpired', { sn: gone }) });
    if (added) onChange?.();
  }, [data, onChange, t]);

  if (error) return (error as { status?: number }).status === 403 ? null : <p role="alert" className="text-sm text-red-600">{tr('loadError')}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> {tr('loading')}</p>;
  const n = (v: number) => (lang === 'ar' ? formatNumber(v) : v.toLocaleString('en-US'));
  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const chosen = open && open.kind !== 'add' ? data.machines.find((m) => m.sn === open.sn) : undefined;
  const cancel = async (sn: string) => { waiting.current = waiting.current.filter((x) => x !== sn); await call({ action: 'cancel', serial: sn }).catch(() => undefined); void mutate(); };

  return (
    <section className="bg-white dark:bg-slate-800 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white" aria-label={tr('title')}>
      <div className="p-5 flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold">{tr('title')}</h2><p className="text-sm text-gray-500 dark:text-gray-400">{tr('intro')}{data.ruleOn && data.limit ? ` ${tr('planCovers', { n: n(data.limit) })}` : ''}</p></div>
        {data.canManage && <button className={primary} onClick={() => { setNote(null); setOpen({ kind: 'add' }); }}><Plus className="w-4 h-4" /> {tr('add')}</button>}
      </div>
      {note && <p role="status" className={`mx-5 mb-4 flex items-start gap-2 rounded-lg p-3 text-sm ${note.ok ? 'bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-200' : 'bg-red-50 dark:bg-red-900/20 text-red-800 dark:text-red-200'}`}>{note.ok ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <CircleAlert className="w-5 h-5 shrink-0" />}{note.text}</p>}

      {data.claims.map((c) => (
        <div key={c.sn} className="mx-5 mb-4 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/20 p-4 text-sm space-y-2">
          <div className="flex justify-between gap-3"><h3 className="font-semibold">{tr('waitTitle', { sn: c.sn })}</h3><Countdown until={c.expiresAt} text={(time) => tr('waitLeft', { time: digits(time) })} /></div>
          <ol className="list-decimal ps-5 space-y-1">
            <li>{tr('waitConnect')} <code dir="ltr" className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800">{typeof window === 'undefined' ? '' : window.location.host}</code></li>
            <li>{tr('waitScan')}</li>
          </ol>
          <p className={`flex items-center gap-2 font-medium ${c.connected ? 'text-green-700 dark:text-green-400' : 'text-gray-600 dark:text-gray-300'}`}>{c.connected ? <CheckCircle2 className="w-4 h-4" /> : <Loader2 className="w-4 h-4 animate-spin" />}{tr(c.connected ? 'connected' : 'notConnected')}</p>
          <button className={plain} onClick={() => cancel(c.sn)}>{tr('cancel')}</button>
        </div>
      ))}

      {data.machines.length === 0 ? <p className="px-5 pb-5 text-sm text-gray-500 dark:text-gray-400">{tr('none')}</p> : (
        <ul className="divide-y divide-gray-100 dark:divide-gray-700 border-t border-gray-100 dark:border-gray-700">
          {data.machines.map((m) => (
            <li key={m.sn} className="px-5 py-4 flex flex-wrap items-start justify-between gap-3 text-sm">
              <div className="min-w-0 max-w-xl">
                <div className="font-medium">{m.name || <span dir="ltr">{m.sn}</span>}{m.location && <span className="font-normal text-gray-500 dark:text-gray-400"> · {m.location}</span>}</div>
                <div className="text-xs text-gray-500 dark:text-gray-400">{m.name && <><span dir="ltr">{m.sn}</span> · </>}{m.lastSeen ? tr('seen', { when: new Date(m.lastSeen).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) }) : tr('neverSeen')}</div>
                {m.reason && <p className="mt-1 text-gray-700 dark:text-gray-300">{tr(`reason.${m.reason}`)}{m.blockReason && ` ${tr('blockReason', { reason: m.blockReason })}`}</p>}
                {m.state !== 'active' && <p className="text-gray-500 dark:text-gray-400">{tr('kept')}</p>}
                {m.reason === 'fee' && !(data.feeUgx && data.canPay && data.feeUntil) && <p className="mt-1 text-gray-700 dark:text-gray-300">{tr(!data.feeUgx ? 'payAsk' : !data.canPay ? 'payAdmin' : 'payRenewFirst')}</p>}
                {m.state === 'active' && m.feePaidUntil && !m.feePaidUntil.startsWith('9999') && <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{tr('feeUntil', { date: day(m.feePaidUntil) })}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`font-medium ${TONE[m.state]}`}>{tr(`state.${m.state}`)}</span>
                {m.reason === 'expired' && <Link href="/subscription" className={primary}>{tr('renew')}</Link>}
                {m.reason === 'fee' && data.canPay && data.feeUgx && data.feeUntil && <button className={primary} onClick={() => { setNote(null); setOpen({ kind: 'pay', sn: m.sn }); }}>{tr('pay', { amount: t('subscriptionPage.ugx', { n: n(data.feeUgx) }) })}</button>}
                {data.canManage && <button className={plain} onClick={() => { setNote(null); setOpen({ kind: 'secret', sn: m.sn }); }}><KeyRound className="w-4 h-4" /> {tr('secret')}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}

      {open?.kind === 'add' && <AddDialog tr={tr} said={said} onClose={() => setOpen(null)} onStarted={() => { setOpen(null); void mutate(); }} />}
      {open?.kind === 'secret' && chosen && <SecretDialog m={chosen} tr={tr} said={said} onClose={() => { setOpen(null); void mutate(); }} onDropped={() => { setOpen(null); setNote({ ok: true, text: tr('dropped') }); void mutate(); }} />}
      {open?.kind === 'pay' && chosen && data.feeUgx && data.feeUntil && (
        <PayDialog sn={chosen.sn} cards={!!data.cards} fee={data.feeUgx} covers={data.feeUntil.startsWith('9999') ? tr('payOpen') : tr('payCovers', { date: day(data.feeUntil) })} tr={tr} said={said} onClose={() => { setOpen(null); void mutate(); }}
          onPaid={() => { setOpen(null); setNote({ ok: true, text: tr('paid') }); void mutate(); }} />
      )}
    </section>
  );
}

type Tr = (k: string, v?: Record<string, string | number>) => string;
type Shared = { tr: Tr; said: (e: unknown) => string; onClose: () => void };

function Countdown({ until, text }: { until: string; text: (time: string) => string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return <span className="tabular-nums whitespace-nowrap">{text(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)}</span>;
}

function Dialog({ title, tr, onClose, children }: { title: string; tr: Tr; onClose: () => void; children: React.ReactNode }) {
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return (
    <div className="modal-overlay fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center sm:p-4">
      <div role="dialog" aria-modal="true" aria-label={title} className="modal-panel w-full max-w-md max-h-[90vh] overflow-y-auto rounded-t-xl sm:rounded-xl bg-white dark:bg-slate-800 p-5 space-y-4 text-sm">
        <div className="flex justify-between gap-3"><h2 className="text-base font-semibold">{title}</h2><button type="button" aria-label={tr('close')} onClick={onClose}><X className="w-5 h-5 text-gray-500" /></button></div>
        {children}
      </div>
    </div>
  );
}

function AddDialog({ tr, said, onClose, onStarted }: Shared & { onStarted: () => void }) {
  const [serial, setSerial] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await call({ action: 'add', serial }); onStarted(); } catch (x) { setErr(said(x)); setBusy(false); }
  };
  return (
    <Dialog title={tr('addTitle')} tr={tr} onClose={onClose}>
      <form onSubmit={go} className="space-y-4">
        <label className="block font-medium">{tr('serial')}<input dir="ltr" autoFocus autoCapitalize="characters" autoComplete="off" className={input} value={serial} onChange={(e) => setSerial(e.target.value)} /></label>
        <p className="text-gray-500 dark:text-gray-400">{tr('serialHelp')}</p>
        {err && <p role="alert" className="text-red-600 dark:text-red-400">{err}</p>}
        <button className={`${primary} w-full`} disabled={busy || serial.trim().length < 5}>{busy ? tr('working') : tr('start')}</button>
      </form>
    </Dialog>
  );
}

function SecretDialog({ m, tr, said, onClose, onDropped }: Shared & { m: Machine; onDropped: () => void }) {
  const [address, setAddress] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [copied, setCopied] = useState(false);
  const run = async (work: () => Promise<void>) => { setBusy(true); setErr(''); try { await work(); } catch (x) { setErr(said(x)); } finally { setBusy(false); } };
  return (
    <Dialog title={tr('secretTitle', { sn: m.sn })} tr={tr} onClose={onClose}>
      {address ? (
        <>
          <p>{tr('secretOnce')}</p>
          <div className="flex items-center gap-2"><code dir="ltr" className="flex-1 break-all rounded-lg bg-gray-100 dark:bg-slate-700 p-3">{address}</code>
            <button className={plain} onClick={() => navigator.clipboard?.writeText(address).then(() => setCopied(true)).catch(() => undefined)}><Copy className="w-4 h-4" /> {tr(copied ? 'copied' : 'copy')}</button></div>
          <p className="text-gray-500 dark:text-gray-400">{tr('secretCant')}</p>
        </>
      ) : (
        <>
          <p>{tr('secretWhy')}</p>
          {m.keySet && <p className="font-medium">{tr(m.keyUsed ? 'secretUsed' : 'secretNotUsed')}</p>}
          {m.keyUsed && <p className="text-amber-700 dark:text-amber-300">{tr('secretWarn')}</p>}
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={busy} onClick={() => run(async () => { const r = await call<{ path: string }>({ action: 'new_key', sn: m.sn }); setAddress(`${window.location.host}${r.path}`); })}>{tr(m.keySet ? 'secretReplace' : 'secretMake')}</button>
            {m.keySet && <button className={plain} disabled={busy} onClick={() => run(async () => { await call({ action: 'drop_key', sn: m.sn }); onDropped(); })}>{tr('secretDrop')}</button>}
          </div>
        </>
      )}
      {err && <p role="alert" className="text-red-600 dark:text-red-400">{err}</p>}
    </Dialog>
  );
}

function PayDialog({ sn, cards, fee, covers, tr, said, onClose, onPaid }: Shared & { sn: string; cards: boolean; fee: number; covers: string; onPaid: () => void }) {
  const { t, lang, formatNumber, digits } = useI18n();
  const amount = t('subscriptionPage.ugx', { n: lang === 'ar' ? formatNumber(fee) : fee.toLocaleString('en-US') });
  const [method, setMethod] = useState<Method>('mobile_money');
  const [phone, setPhone] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  /** One id per attempt, renewed only once the attempt has ended: a double click or a resend cannot pay twice. */
  const attempt = useRef(newKey());
  useEffect(() => { try { const p = localStorage.getItem('drais-topup-phone'); if (p) setPhone(p); } catch { /* optional */ } }, []);
  const { reference, secondsLeft, follow } = usePaymentStatus(({ kind, reply }) => {
    attempt.current = newKey();
    if (kind === 'successful') return onPaid();
    setErr(kind === 'failed' ? (reply?.reason && !(lang === 'ar' && isEnglishText(reply.reason)) ? reply.reason : t('subscriptionPage.m.notCompleted')) : t(`subscriptionPage.m.${kind}`));
  });
  const network = ugNetwork(normalizeUgPhone(phone)); const locked = busy || !!reference;
  const pay = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await call<{ reference: string; payUrl: string | null }>({ action: 'pay', sn, expectedUgx: fee, method, phone, clientKey: attempt.current });
      if (r.payUrl) { attempt.current = newKey(); goToCardPage(r.payUrl); return; }
      try { localStorage.setItem('drais-topup-phone', phone); } catch { /* optional */ }
      follow(r.reference);
    } catch (x: any) {
      if (x.status === 409 && x.reference) follow(x.reference);   // already on the phone
      else if (x.status) { attempt.current = newKey(); setErr(said(x)); } else setErr(t('subscriptionPage.m.network'));   // same id next time, in case it did arrive
    } finally { setBusy(false); }
  };
  return (
    <Dialog title={tr('payTitle', { sn })} tr={tr} onClose={onClose}>
      <form onSubmit={pay} className="space-y-4">
        <p>{covers}</p>
        {cards && <PayMethod value={method} onChange={setMethod} disabled={locked} />}
        {method === 'mobile_money' && <div>
          <label htmlFor="machine-phone" className="font-medium flex items-center gap-1"><Smartphone className="w-4 h-4" /> {t('subscriptionPage.phone')}</label>
          <input id="machine-phone" inputMode="tel" dir="ltr" placeholder={digits('0772 123 456')} className={input} value={phone} disabled={locked} onChange={(e) => setPhone(e.target.value)} />
          {phone.replace(/\D/g, '').length >= 10 && <p className={`text-xs mt-1 font-medium ${network ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>{t(`commPages.buy.net.${network ?? 'none'}`)}</p>}
        </div>}
        <button className={`${primary} w-full`} disabled={locked || (method === 'mobile_money' && !network)}>{busy ? tr('working') : tr('pay', { amount })}</button>
        {reference && <p role="status" className="flex items-start gap-3 rounded-lg border border-indigo-200 dark:border-indigo-800 p-3"><Loader2 className="w-5 h-5 animate-spin text-indigo-600 shrink-0" /><span>{t('subscriptionPage.approve', { amount })}<span className="block text-xs text-gray-500 dark:text-gray-400 mt-1 tabular-nums">{t('commPages.buy.timeLeft', { time: digits(`${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`) })}</span></span></p>}
        {err && <p role="alert" className="text-red-600 dark:text-red-400">{err}</p>}
      </form>
    </Dialog>
  );
}

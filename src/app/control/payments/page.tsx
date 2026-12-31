'use client';

/**
 * Control Center → Payments. Every online payment schools make, what happened to it and why.
 * Nobody can mark a payment as paid here: "Recheck" asks MarzPay, and only MarzPay's answer counts.
 */
import React, { useState } from 'react';
import useSWR from 'swr';
import { Loader2, Search, Wallet, X } from 'lucide-react';
import { useControlAccess } from '@/components/control/ControlAccess';

interface Row {
  reference: string; receiptNo: string; schoolId: number; school: string | null; purpose: string; description: string; amountUgx: number;
  phone: string | null; network: string | null; status: string; reason: string | null; providerId: string | null; providerStatus: string | null;
  createdAt: string; paidAt: string | null; receiptSentAt: string | null; receiptError: string | null;
}
interface List { payments: Row[]; total: number; page: number; pages: number; paidUgx: number; needReview: number; cards: boolean; superAdmin: boolean }
interface Detail { payment: Row; events: Array<{ id: number; from: string | null; to: string; source: string; detail: string | null; at: string }> }

const fetcher = async (u: string) => {
  const r = await fetch(u, { cache: 'no-store' });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || `HTTP ${r.status}`);
  return b;
};
const input = 'px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-sm';
const fmt = (n: number) => n.toLocaleString('en-US');
const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '');
const LABEL: Record<string, string> = { initiated: 'Starting', pending: 'Waiting for approval', successful: 'Paid', failed: 'Not completed', expired: 'Not approved in time', review: 'Needs your review' };
const TONE: Record<string, string> = { successful: 'text-emerald-400', pending: 'text-amber-300', initiated: 'text-amber-300', review: 'text-red-300' };
const PURPOSE: Record<string, string> = { sms: 'SMS', subscription: 'Subscription', machine: 'Machine fee' };
const SOURCE: Record<string, string> = { start: 'Start', callback: 'MarzPay callback', page: 'School page', schedule: 'Automatic check', control: 'Control Center' };

export default function PaymentsPage() {
  const { can } = useControlAccess();
  const [q, setQ] = useState(''); const [search, setSearch] = useState('');
  const [status, setStatus] = useState(''); const [purpose, setPurpose] = useState(''); const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, isLoading, mutate } = useSWR<List>(`/api/control-center/payments?${new URLSearchParams({ q: search, status, purpose, page: String(page) })}`, fetcher, { refreshInterval: 30_000, keepPreviousData: true, shouldRetryOnError: false });

  const [cardMsg, setCardMsg] = useState('');
  const setCards = async (on: boolean) => {
    if (on && !confirm("Switch this on only after MarzPay has enabled UGX card payments on your account. Schools will then see 'Card' when they pay. Continue?")) return;
    setCardMsg('');
    const r = await fetch('/api/control-center/payments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'cards', on }) }).then((x) => x.json()).catch(() => null);
    setCardMsg(!r?.success ? r?.error ?? 'Could not reach the server. Try again.' : r.on === on ? `Card payment is ${on ? 'on' : 'off'}.` : 'Not switched on: MarzPay is not set up on this server.');
    void mutate();
  };
  return (
    <div className="space-y-5 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Wallet className="w-6 h-6 text-indigo-400" /> Payments</h1>
        <p className="text-sm text-slate-400 mt-1">Every mobile money and card payment made in DRAIS. SMS bought before this page existed is under SMS Pricing &amp; Top-ups.</p>
      </div>
      {data?.superAdmin && (
        <section className="bg-slate-900 border border-slate-700 rounded-xl p-4 flex items-center justify-between gap-4">
          <div><div className="text-sm text-slate-100">Schools can pay by card</div>
            <div className="text-xs text-slate-400">MarzPay must enable cards on your account first. It keeps 5% of each card payment and holds the rest for 7 days (30 for an individual account) in your card wallet, which cannot be sent to a bank.</div>
            {cardMsg && <p role="status" className="text-xs text-slate-200 mt-1">{cardMsg}</p>}</div>
          <button role="switch" aria-checked={data.cards} aria-label="Schools can pay by card" onClick={() => setCards(!data.cards)} className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${data.cards ? 'bg-emerald-600' : 'bg-slate-700'}`}><span className={`block w-5 h-5 rounded-full bg-white transition-transform ${data.cards ? 'translate-x-5' : ''}`} /></button>
        </section>
      )}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setSearch(q.trim()); setPage(1); }}>
        <div className="relative w-full sm:w-72"><Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" /><input className={`${input} pl-9 w-full`} aria-label="Search payments" placeholder="School, receipt or MarzPay ID" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className={input} aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Any status</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select className={input} aria-label="Paid for" value={purpose} onChange={(e) => { setPurpose(e.target.value); setPage(1); }}><option value="">Everything</option>{Object.entries(PURPOSE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm">Search</button>
      </form>
      {isLoading && <div className="text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>}
      {error && <div className="text-red-300 text-sm bg-red-900/20 rounded-lg p-3">{(error as Error).message}</div>}
      {data && (
        <>
          <p className="text-sm text-slate-300">{fmt(data.total)} payment{data.total === 1 ? '' : 's'} · UGX {fmt(data.paidUgx)} received{data.needReview > 0 && <span className="text-red-300"> · {data.needReview} need{data.needReview === 1 ? 's' : ''} your review</span>}</p>
          <div className="space-y-2 md:hidden">
            {data.payments.map((p) => (
              <button key={p.reference} onClick={() => setOpen(p.reference)} className="w-full text-left rounded-lg border border-slate-700 bg-slate-900 p-3 space-y-1">
                <div className="flex justify-between gap-2 text-sm text-slate-100"><span className="truncate">{p.school ?? `School ${p.schoolId}`}</span><span className="tabular-nums shrink-0">UGX {fmt(p.amountUgx)}</span></div>
                <div className="flex justify-between gap-2 text-xs text-slate-400"><span>{PURPOSE[p.purpose] ?? p.purpose} · {when(p.createdAt)}</span><span className={TONE[p.status] ?? ''}>{LABEL[p.status]}</span></div>
              </button>
            ))}
          </div>
          <div className="hidden md:block rounded-xl border border-slate-700 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-800 text-[11px] uppercase tracking-wider text-slate-400"><tr>{['When', 'School', 'For', 'UGX', 'Status', ''].map((h, i) => <th key={i} className={`px-3 py-2 ${h === 'UGX' ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-800">
                {data.payments.map((p) => (
                  <tr key={p.reference} className="bg-slate-900">
                    <td className="px-3 py-2 text-xs text-slate-400 whitespace-nowrap">{when(p.createdAt)}</td>
                    <td className="px-3 py-2 text-slate-100">{p.school ?? `School ${p.schoolId}`}<div className="text-[11px] text-slate-500">{p.network === 'card' ? 'Card' : p.phone}</div></td>
                    <td className="px-3 py-2 text-slate-300">{PURPOSE[p.purpose] ?? p.purpose}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-100">{fmt(p.amountUgx)}</td>
                    <td className={`px-3 py-2 text-xs ${TONE[p.status] ?? 'text-slate-400'}`}>{LABEL[p.status]}{p.reason && <div className="text-slate-500 max-w-xs">{p.reason}</div>}</td>
                    <td className="px-3 py-2 text-xs"><button onClick={() => setOpen(p.reference)} className="text-indigo-300 underline">Details</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.payments.length === 0 && <div className="text-center text-slate-500 text-sm py-8">No payments found.</div>}
          {data.pages > 1 && (
            <div className="flex items-center gap-3 text-sm text-slate-300">
              <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-slate-600 disabled:opacity-40">Previous</button>
              Page {data.page} of {data.pages}
              <button disabled={page >= data.pages} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-slate-600 disabled:opacity-40">Next</button>
            </div>
          )}
        </>
      )}
      {open && <Details reference={open} canRecheck={can('payments.recheck')} onClose={() => setOpen(null)} onChanged={() => mutate()} />}
    </div>
  );
}

function Details({ reference, canRecheck, onClose, onChanged }: { reference: string; canRecheck: boolean; onClose: () => void; onChanged: () => void }) {
  const { data, error, mutate } = useSWR<Detail>(`/api/control-center/payments?reference=${reference}`, fetcher);
  const [providerId, setProviderId] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const p = data?.payment;
  const recheck = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/control-center/payments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'recheck', reference, providerId: providerId || undefined }) });
      const b = await r.json();
      setMsg(!r.ok ? b.error : b.matched ? `MarzPay's answer: ${LABEL[b.status].toLowerCase()}.` : 'MarzPay does not link that ID to this payment, so nothing changed.');
      await mutate(); onChanged();
    } catch { setMsg('Could not reach the server. Try again.'); } finally { setBusy(false); }
  };
  return (
    <div className="modal-overlay fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Payment details" onClick={(e) => e.stopPropagation()} className="modal-panel w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-xl sm:rounded-xl border border-slate-700 bg-slate-900 p-5 space-y-4 text-sm">
        <div className="flex justify-between"><h2 className="text-slate-100 font-semibold">Payment {p?.receiptNo}</h2><button aria-label="Close" onClick={onClose} className="text-slate-400"><X className="w-5 h-5" /></button></div>
        {error && <p className="text-red-300">{(error as Error).message}</p>}
        {p && (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-slate-200">
              {([['School', p.school ?? `School ${p.schoolId}`], ['For', p.description], ['Amount', `UGX ${fmt(p.amountUgx)}`], p.network === 'card' ? ['Paid by', 'Card'] : ['Phone', `${p.phone ?? ''} ${p.network === 'mtn' ? '(MTN)' : p.network === 'airtel' ? '(Airtel)' : ''}`],
                ['Status', LABEL[p.status]], ['Reason', p.reason], ['MarzPay ID', p.providerId ?? 'None yet'], ['MarzPay status', p.providerStatus], ['Our reference', p.reference],
                ['Receipt SMS', p.status !== 'successful' ? null : p.receiptSentAt ? `Sent ${when(p.receiptSentAt)}` : p.receiptError ? `Not sent: ${p.receiptError}` : 'Not sent yet']] as Array<[string, string | null]>)
                .filter(([, v]) => v).map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd className="[overflow-wrap:anywhere]">{v}</dd></React.Fragment>)}
            </dl>
            <div>
              <h3 className="text-slate-400 text-xs uppercase tracking-wider mb-1">History</h3>
              <ol className="space-y-1.5">{data.events.map((e) => <li key={e.id} className="text-slate-300 text-xs"><span className="text-slate-500">{when(e.at)}</span> · {LABEL[e.to] ?? e.to} · {SOURCE[e.source] ?? e.source}{e.detail && <div className="text-slate-500">{e.detail}</div>}</li>)}</ol>
            </div>
            {canRecheck && p.status !== 'successful' && (
              <div className="space-y-2 border-t border-slate-800 pt-3">
                {!p.providerId && <label className="block text-xs text-slate-400">MarzPay transaction ID, if you can see this payment in the MarzPay dashboard<input className={`${input} w-full mt-1`} value={providerId} onChange={(e) => setProviderId(e.target.value)} /></label>}
                <button onClick={recheck} disabled={busy} className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40">{busy ? 'Asking MarzPay…' : 'Recheck with MarzPay'}</button>
              </div>
            )}
            {msg && <p role="status" className="text-slate-200">{msg}</p>}
          </>
        )}
      </div>
    </div>
  );
}

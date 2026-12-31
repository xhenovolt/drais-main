'use client';

/**
 * Control Center → Bills & Airtime. Paid from the MarzPay balance.
 * Names and prices shown here are asked again by the server before anything is paid.
 */
import React, { useRef, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Copy, Droplets, Loader2, Phone, Receipt, RefreshCw, Tv, Wifi, Zap } from 'lucide-react';
import { useControlAccess } from '@/components/control/ControlAccess';
import { Banner, call, card, Confirm, digitsOnly, input, LookupLine, newKey, plain, primary, TONE, ugx, useLookup, when, type Ask } from '../_components/WalletParts';

type Service = 'LIGHT' | 'NWSC' | 'DSTV' | 'GOTV' | 'airtime' | 'bundle';
interface Purchase { reference: string; userName: string | null; payeeName: string | null; phone: string | null; amountUgx: number; chargeUgx: number | null; status: string; reason: string | null; providerUuid: string | null; createdAt: string; service: Service | null; meterNumber: string | null; area: string | null; itemName: string | null; token: string | null }
interface Data { configured: boolean; purchases: Purchase[]; askCode: boolean; twoFactorOn: boolean; billChargeUgx: number; balanceError: string | null; mine: { maxUgx: number; by: string; freeUgx: number; reason: string } | null }
interface Account { customerName: string | null; packageCode: string | null; packageName: string | null; packageUgx: number | null }
interface Item { code: string; name: string; priceUgx: number }

const URL = '/api/control-center/bills';
const SERVICES: Array<{ key: Service; label: string; number: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'LIGHT', label: 'Electricity', number: 'Meter number', icon: Zap },
  { key: 'NWSC', label: 'Water', number: 'Water account number', icon: Droplets },
  { key: 'DSTV', label: 'DStv', number: 'Smartcard number', icon: Tv },
  { key: 'GOTV', label: 'GOtv', number: 'IUC number', icon: Tv },
  { key: 'airtime', label: 'Airtime', number: '', icon: Phone },
  { key: 'bundle', label: 'Data', number: '', icon: Wifi },
];
const nameOf = (s: Service | null) => SERVICES.find((x) => x.key === s)?.label ?? 'Payment';
const LABEL: Record<string, string> = { rejected: 'Refused', initiated: 'Starting', pending: 'Being processed', completed: 'Paid', failed: 'Not paid', review: 'Needs review' };
const inFours = (t: string) => t.replace(/(.{4})(?=.)/g, '$1 ');
const target = (p: Purchase) => [p.payeeName, p.meterNumber ?? p.phone].filter(Boolean).join(', ');

export default function BillsPage() {
  const { can } = useControlAccess();
  const { data, error, isLoading, isValidating, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), {
    refreshInterval: (d) => (d?.purchases?.some((p) => ['pending', 'initiated'].includes(p.status) || needsCode(p)) ? 12_000 : 60_000), shouldRetryOnError: false,
  });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const open = (a: Ask) => { setNote(null); setAsk(a); };
  const recheck = async (reference: string) => {
    setNote(null);
    try { const r = await call<{ purchase: Purchase }>(URL, { action: 'recheck', reference }); setNote({ ok: true, text: `MarzPay's answer: ${LABEL[r.purchase.status].toLowerCase()}.` }); } catch (e: any) { setNote({ ok: false, text: e.message }); }
    void mutate();
  };

  if (isLoading) return <div className="text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>;
  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Receipt className="w-6 h-6 text-indigo-400" /> Bills &amp; Airtime</h1>
          <p className="text-sm text-slate-400 mt-1">Paid from the MarzPay balance.</p>
        </div>
        <button onClick={() => mutate()} disabled={isValidating} className={`${plain} inline-flex items-center gap-1.5`}><RefreshCw className={`w-3.5 h-3.5 ${isValidating ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>
      {error && <Banner>{(error as Error).message}</Banner>}
      {data && !data.configured && <Banner>MarzPay is not set up on this server yet.</Banner>}
      {data?.balanceError && <Banner>{data.balanceError}</Banner>}
      {note && <p role="status" className={`text-sm rounded-lg p-3 ${note.ok ? 'bg-emerald-900/20 text-emerald-300' : 'bg-red-900/20 text-red-300'}`}>{note.text}</p>}
      {data?.configured && can('bills.pay') && data.mine && <PayForm data={data} onAsk={open} />}
      {data?.configured && (
        <section className={card}>
          <h2 className="px-4 py-3 text-sm font-semibold text-slate-100 border-b border-slate-800">Payments</h2>
          {data.purchases.length === 0 && <p className="p-4 text-sm text-slate-500">Nothing paid yet.</p>}
          <ul className="divide-y divide-slate-800">
            {data.purchases.map((p) => (
              <li key={p.reference} className="px-4 py-3 text-sm flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0">
                  <div className="text-slate-100"><b className="tabular-nums">{ugx(p.amountUgx)}</b> {nameOf(p.service)} <span className="text-slate-400">{target(p)}</span></div>
                  <div className="text-xs text-slate-500">{[p.itemName, p.area, when(p.createdAt), p.userName ?? 'Removed operator', !!p.chargeUgx && `charge ${ugx(p.chargeUgx)}`].filter(Boolean).join(' · ')}</div>
                  {p.reason && <div className="text-xs text-slate-400 mt-0.5">{p.reason}</div>}
                  {p.token && <MeterCode token={p.token} />}
                  {needsCode(p) && <div className="text-xs text-amber-200 mt-1">Paid. The electricity code has not come yet. DRAIS keeps asking for it.</div>}
                </div>
                <div className="text-right space-y-1">
                  <div className={`text-xs ${TONE[p.status] ?? 'text-slate-400'}`}>{LABEL[p.status] ?? p.status}</div>
                  {(['pending', 'initiated', 'review', 'failed'].includes(p.status) || needsCode(p)) && <button className={plain} onClick={() => recheck(p.reference)}>Recheck</button>}
                  {p.status === 'review' && !p.providerUuid && can('wallet.limits') && (
                    <button className={`${plain} ml-2`} onClick={() => open({
                      title: 'Mark as not paid', button: 'Mark as not paid', body: { action: 'not_sent', reference: p.reference }, done: () => 'Marked as not paid.',
                      lines: [['Amount', ugx(p.amountUgx)], ['For', `${nameOf(p.service)}, ${target(p)}`], ['First', 'Check the MarzPay dashboard. Only continue if this payment is not there.']],
                    })}>Mark as not paid</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {ask && <Confirm url={URL} ask={ask} askCode={!!data?.askCode} onClose={() => setAsk(null)} onDone={(text) => { setAsk(null); setNote({ ok: true, text }); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

const needsCode = (p: Purchase) => p.service === 'LIGHT' && p.status === 'completed' && !p.token;

function MeterCode({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 inline-flex flex-wrap items-center gap-3 rounded-lg border border-emerald-800/60 bg-emerald-950/30 px-3 py-2">
      <div><div className="text-xs text-slate-400">Type this code into the meter</div><div className="font-mono text-base text-slate-100 select-all">{inFours(token)}</div></div>
      <button className={`${plain} inline-flex items-center gap-1.5`} onClick={() => navigator.clipboard?.writeText(token).then(() => setCopied(true), () => undefined)}><Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

function PayForm({ data, onAsk }: { data: Data; onAsk: (a: Ask) => void }) {
  const m = data.mine!; const [service, setService] = useState<Service>('LIGHT');
  return (
    <section className={`${card} p-5 space-y-4`}>
      <h2 className="text-sm font-semibold text-slate-100">New payment</h2>
      <p className="text-sm text-slate-300">{m.by === 'none_set' ? m.reason : <>You can spend up to <b className="text-slate-100">{ugx(m.maxUgx)}</b> now, decided by {m.reason}. Withdrawals count too.</>}</p>
      {data.askCode && !data.twoFactorOn ? (
        <p className="text-sm text-amber-200">Paying needs an authenticator code. <Link href="/control/sessions" className="underline">Turn on two-factor authentication</Link> first.</p>
      ) : m.maxUgx > 0 && (
        <>
          <fieldset className="grid grid-cols-3 lg:grid-cols-6 gap-2"><legend className="text-xs text-slate-400 mb-1">What to pay</legend>
            {SERVICES.map((s) => (
              <label key={s.key} className={`rounded-lg border px-2 py-3 text-sm text-center cursor-pointer focus-within:ring-2 focus-within:ring-indigo-500 ${service === s.key ? 'border-indigo-500 bg-indigo-950/40 text-slate-100' : 'border-slate-700 text-slate-300'}`}>
                <input type="radio" name="service" className="sr-only" checked={service === s.key} onChange={() => setService(s.key)} />
                <s.icon className="w-5 h-5 mx-auto mb-1" />{s.label}
              </label>
            ))}
          </fieldset>
          <OrderForm key={service} service={service} data={data} onAsk={onAsk} />
        </>
      )}
    </section>
  );
}

const load = { revalidateOnFocus: false, shouldRetryOnError: false } as const;
function OrderForm({ service, data, onAsk }: { service: Service; data: Data; onAsk: (a: Ask) => void }) {
  const [meter, setMeter] = useState(''); const [area, setArea] = useState(''); const [phone, setPhone] = useState(''); const [typed, setTyped] = useState(''); const [code, setCode] = useState('');
  // One key per order: confirming the same order again after a lost connection never pays twice.
  const attempt = useRef({ order: '', key: '' });
  const bill = service !== 'airtime' && service !== 'bundle'; const tv = service === 'DSTV' || service === 'GOTV'; const priced = tv || service === 'bundle';
  const number = meter.replace(/[\s-]/g, ''); const phoneOk = /^(\+?256|0)?[37]\d{8}$/.test(phone.replace(/[\s-]/g, ''));

  const areas = useSWR<{ areas: string[] }>(service === 'NWSC' ? `${URL}?areas=1` : null, (u: string) => call<{ areas: string[] }>(u), load);
  const list = useSWR<{ items: Item[]; network?: string }>(tv ? `${URL}?packages=${service}` : service === 'bundle' && phoneOk ? `${URL}?bundles=1&phone=${encodeURIComponent(phone)}` : null, (u: string) => call<{ items: Item[]; network?: string }>(u), load);
  const [who, askAgain] = useLookup<Account>(URL, bill && /^\d{6,20}$/.test(number) && (service !== 'NWSC' || area) ? { action: 'check', service, meter: number, area } : null, 800);
  const account = who.state === 'found' ? who.data : null;

  // The package the customer has now is offered first, until another one is chosen.
  const item = list.data?.items.find((x) => x.code === (code || (tv ? account?.packageCode : '')));
  const amount = priced ? item?.priceUgx ?? 0 : digitsOnly(typed); const min = bill ? 1000 : 500; const charge = bill ? data.billChargeUgx : 0;
  const m = data.mine!;
  const problem = amount === 0 ? '' : amount < min ? `The least you can pay is ${ugx(min)}.` : amount > m.maxUgx ? 'That is more than you can spend now.' : amount + charge > m.freeUgx ? `The balance does not cover this plus the charge of ${ugx(charge)}.` : '';
  const ready = phoneOk && amount > 0 && !problem && (!bill || !!account);

  const next = () => {
    const seenName = account?.customerName ?? null;
    const order = JSON.stringify([number, area, phone, item?.code, amount]);
    if (attempt.current.order !== order) attempt.current = { order, key: newKey() };
    onAsk({
      title: `Confirm ${nameOf(service).toLowerCase()} payment`.replace('dstv', 'DStv').replace('gotv', 'GOtv'), button: `Pay ${ugx(amount)}`,
      body: { action: 'pay', service, meter: number, area, phone, itemCode: item?.code ?? '', amount, seenName, clientKey: attempt.current.key },
      lines: [
        ...(bill ? [['Customer', seenName ?? 'MarzPay gave no name. Check the number carefully.'], [SERVICES.find((s) => s.key === service)!.number, number]] as Array<[string, string]> : [['Phone number', phone]] as Array<[string, string]>),
        ...(service === 'NWSC' ? [['Area', area]] as Array<[string, string]> : []),
        ...(item ? [[tv ? 'Package' : 'Bundle', item.name]] as Array<[string, string]> : []),
        ['Amount', ugx(amount)], ...(bill ? [["MarzPay's charge", `${ugx(charge)} (published price)`]] as Array<[string, string]> : []), ['Leaves the balance', ugx(amount + charge)],
      ],
      done: (r) => {
        attempt.current = { order: '', key: '' }; setTyped(''); setCode('');
        const p: Purchase = r.purchase; const what = `${ugx(p.amountUgx)} ${nameOf(p.service)}`;
        return p.status === 'completed' ? `${what} paid.${p.token ? ` Meter code: ${inFours(p.token)}` : ''}` : p.status === 'failed' ? `Not paid: ${p.reason}` : `MarzPay is processing ${what}. The result will show below.`;
      },
    });
  };
  const failed = (areas.error ?? list.error) as Error | undefined;
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (ready) next(); }}>
      {service === 'NWSC' && (
        <label className="text-xs text-slate-400">Area<select className={`${input} block mt-1 w-56`} value={area} onChange={(e) => setArea(e.target.value)}><option value="">{areas.data ? 'Choose an area' : areas.error ? 'Not available' : 'Loading…'}</option>{areas.data?.areas.map((a) => <option key={a}>{a}</option>)}</select></label>
      )}
      {bill && <label className="text-xs text-slate-400">{SERVICES.find((s) => s.key === service)!.number}<input className={`${input} block mt-1 w-52`} inputMode="numeric" value={meter} onChange={(e) => { setMeter(e.target.value); setCode(''); }} /></label>}
      {bill && <LookupLine look={who} retry={askAgain} asking="Asking MarzPay whose account this is…" found={(a) => <>Customer: <b className="text-slate-100">{a.customerName ?? 'no name was given'}</b>{a.packageName && `, now on ${a.packageName}`}</>} />}
      <label className="text-xs text-slate-400">{bill ? 'Contact phone number' : 'Phone number to top up'}<input className={`${input} block mt-1 w-44`} type="tel" value={phone} onChange={(e) => { setPhone(e.target.value); if (!bill) setCode(''); }} /></label>
      {priced ? (
        <label className="text-xs text-slate-400">{tv ? 'Package' : `Bundle${list.data?.network ? ` (${list.data.network === 'mtn' ? 'MTN' : 'Airtel'})` : ''}`}<select className={`${input} block mt-1 w-80 max-w-full`} value={item?.code ?? ''} disabled={!list.data} onChange={(e) => setCode(e.target.value)}>
          <option value="">{list.data ? 'Choose one' : list.error ? 'Not available' : list.isLoading ? 'Loading…' : 'Enter the phone number first'}</option>{list.data?.items.map((x) => <option key={x.code} value={x.code}>{x.name} · {ugx(x.priceUgx)}</option>)}</select></label>
      ) : <label className="text-xs text-slate-400">Amount (UGX)<input className={`${input} block mt-1 w-40`} inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>}
      <button className={primary} disabled={!ready}>Continue</button>
      {problem && <p className="w-full text-xs text-red-300">{problem}</p>}
      {failed && <p className="w-full text-xs text-red-300">{failed.message}</p>}
      <p className="w-full text-xs text-slate-500">{bill ? `MarzPay adds ${ugx(charge)} for each bill (its published price).` : 'MarzPay publishes no extra charge for airtime and data.'}{service === 'LIGHT' && ' The code for the meter appears below once it is paid.'}</p>
    </form>
  );
}

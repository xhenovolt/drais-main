'use client';

/**
 * Control Center → Balance & Withdrawals. The MarzPay account that receives school payments.
 * What is shown here (limits, fee, balance) is a preview: the server reads the balance again and decides.
 */
import React, { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { ArrowUpRight, Loader2, RefreshCw, Wallet } from 'lucide-react';
import { useControlAccess } from '@/components/control/ControlAccess';
import { Banner, call, card, Confirm, digitsOnly, input, LookupLine, nameLine, newKey, PhoneOwnerLine, phoneComplete, plain, primary, TONE, ugx, useLookup, usePhoneOwner, when, type Ask, type Lookup } from '../_components/WalletParts';

interface Limits { maxUgx: number; maxPercent: number; dailyUgx: number; monthlyUgx: number }
interface Payee { id: number; name: string; phone: string | null; network: string; bankName: string | null; accountNumber: string | null; active: boolean; ownerUserId: number | null }
interface Withdrawal { kind: string; note: string | null; reference: string; userName: string | null; payeeName: string | null; phone: string | null; bankName: string | null; accountNumber: string | null; amountUgx: number; chargeUgx: number | null; status: string; reason: string | null; providerUuid: string | null; createdAt: string }
interface Operator { userId: number; name: string; email: string; isSuperAdmin: boolean; canWithdraw: boolean; canPayBills: boolean; limits: Limits | null }
interface Data {
  configured: boolean; readAt: string; meId: number; askCode: boolean; twoFactorOn: boolean;
  balance: { availableUgx: number; totalUgx: number | null; cardUgx: number | null; cardHeldUgx: number | null; frozen: boolean; freezeReason: string | null; mode: string | null; updatedAt: string | null } | null;
  balanceError: string | null; transactionsError: string | null;
  transactions: Array<{ uuid: string; type: string | null; status: string | null; amountUgx: number | null; chargeUgx: number | null; provider: string | null; description: string | null; createdAt: string | null }> | null;
  owedToStaff: number | null; withdrawals: Withdrawal[]; payees: Payee[]; operators: Operator[] | null;
  mine: { limits: Limits | null; usedTodayUgx: number; usedMonthUgx: number; reservedUgx: number; effective: { maxUgx: number; by: string; freeUgx: number }; reason: string } | null;
}

const URL = '/api/control-center/wallet';
type Owner = { accountName: string };
const OwnerLine = ({ owner, retry }: { owner: Lookup<Owner>; retry: () => void }) => <LookupLine look={owner} retry={retry} asking="Asking the bank who owns this account…" found={(o) => <>Account holder: <b className="text-slate-100">{o.accountName}</b></>} />;
const where = (p: { phone: string | null; bankName: string | null; accountNumber: string | null }) => (p.accountNumber ? `${p.bankName} ${p.accountNumber}` : p.phone ?? '');
const LABEL: Record<string, string> = { rejected: 'Refused', initiated: 'Starting', pending: 'Being sent', completed: 'Sent', failed: 'Not sent', review: 'Needs review' };

export default function WalletPage() {
  const { can } = useControlAccess();
  const { data, error, isLoading, isValidating, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), {
    refreshInterval: (d) => (d?.withdrawals?.some((w) => w.status === 'pending' || w.status === 'initiated') ? 12_000 : 60_000), shouldRetryOnError: false,
  });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (body: Record<string, unknown>, text: (r: any) => string) => {
    setNote(null);
    try { setNote({ ok: true, text: text(await call(URL, body)) }); } catch (e: any) { setNote({ ok: false, text: e.message }); }
    void mutate();
  };

  if (isLoading) return <div className="text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Asking MarzPay for the balance…</div>;
  const b = data?.balance;
  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Wallet className="w-6 h-6 text-indigo-400" /> Balance &amp; Withdrawals</h1>
          <p className="text-sm text-slate-400 mt-1">The MarzPay account that receives school payments.</p>
        </div>
        <button onClick={() => mutate()} disabled={isValidating} className={`${plain} inline-flex items-center gap-1.5`}><RefreshCw className={`w-3.5 h-3.5 ${isValidating ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>
      {error && <Banner>{(error as Error).message}</Banner>}
      {data && !data.configured && <Banner>MarzPay is not set up on this server yet.</Banner>}
      {data?.configured && (
        <>
          {data.balanceError && <Banner>{data.balanceError}</Banner>}
          {b?.frozen && <Banner>MarzPay has frozen this account{b.freezeReason ? `: ${b.freezeReason}` : ''}. Withdrawals are stopped.</Banner>}
          {b?.mode === 'sandbox' && <Banner>MarzPay is in sandbox mode. These are not real amounts.</Banner>}
          {b && (
            <section className={`${card} p-5`}>
              <div className="text-xs text-slate-400">Available to withdraw</div>
              <div className="text-3xl font-bold text-slate-100 tabular-nums">{ugx(b.availableUgx)}</div>
              <div className="flex flex-wrap gap-x-6 gap-y-1 mt-2 text-xs text-slate-400">
                {b.totalUgx != null && b.totalUgx !== b.availableUgx && <span>Total reported by MarzPay: {ugx(b.totalUgx)}</span>}
                {!!b.cardUgx && <span>Card wallet: {ugx(b.cardUgx)}{b.cardHeldUgx ? ` (${ugx(b.cardHeldUgx)} still held)` : ''}</span>}
                {!!data.mine?.reservedUgx && <span>Withdrawals and bills not finished: {ugx(data.mine.reservedUgx)}</span>}
                {!!data.owedToStaff && <span>Owed to staff: {ugx(data.owedToStaff)}</span>}
                <span>Last updated: {when(data.readAt)}</span>
              </div>
            </section>
          )}
          {note && <p role="status" className={`text-sm rounded-lg p-3 ${note.ok ? 'bg-emerald-900/20 text-emerald-300' : 'bg-red-900/20 text-red-300'}`}>{note.text}</p>}
          {can('wallet.withdraw') && b && data.mine && <WithdrawForm data={data} onAsk={(a) => { setNote(null); setAsk(a); }} />}

          <section className={card}>
            <h2 className="px-4 py-3 text-sm font-semibold text-slate-100 border-b border-slate-800">Withdrawals</h2>
            {data.withdrawals.length === 0 && <p className="p-4 text-sm text-slate-500">No withdrawals yet.</p>}
            <ul className="divide-y divide-slate-800 max-h-[30rem] overflow-y-auto">
              {data.withdrawals.map((w) => (
                <li key={w.reference} className="px-4 py-3 text-sm flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0">
                    <div className="text-slate-100"><b className="tabular-nums">{ugx(w.amountUgx)}</b>{w.payeeName ? ` to ${w.payeeName}` : ''} <span className="text-slate-500 text-xs">{where(w)}</span></div>
                    <div className="text-xs text-slate-500">{when(w.createdAt)} · {w.userName ?? 'Removed operator'}{w.kind === 'salary' && ' · own pay'}{w.note && ` · ${w.note}`}{w.chargeUgx != null && ` · fee ${ugx(w.chargeUgx)}`}</div>
                    {w.reason && <div className="text-xs text-slate-400 mt-0.5">{w.reason}</div>}
                  </div>
                  <div className="text-right space-y-1">
                    <div className={`text-xs ${TONE[w.status] ?? 'text-slate-400'}`}>{LABEL[w.status] ?? w.status}</div>
                    {['pending', 'initiated', 'review', 'failed'].includes(w.status) && (
                      <button className={plain} onClick={() => run({ action: 'recheck', reference: w.reference }, (r) => `MarzPay's answer: ${LABEL[r.withdrawal.status].toLowerCase()}.`)}>Recheck</button>
                    )}
                    {w.status === 'review' && !w.providerUuid && can('wallet.limits') && (
                      <button className={`${plain} ml-2`} onClick={() => setAsk({
                        title: 'Mark as not sent', button: 'Mark as not sent', body: { action: 'not_sent', reference: w.reference }, done: () => 'Marked as not sent.',
                        lines: [['Amount', ugx(w.amountUgx)], ['To', `${w.payeeName}, ${where(w)}`], ['First', 'Check the MarzPay dashboard. Only continue if this withdrawal is not there.']],
                      })}>Mark as not sent</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>

          {can('wallet.limits') && data.operators && <LimitsSection data={data} onAsk={(a) => { setNote(null); setAsk(a); }} />}
          {can('wallet.limits') && <NumbersSection payees={data.payees} people={data.operators ?? []} meId={data.meId} onAsk={(a) => { setNote(null); setAsk(a); }} onBlock={(p) => run({ action: 'number_active', id: p.id, active: false }, () => `${p.name} can no longer receive withdrawals.`)} />}

          <section className={card}>
            <h2 className="px-4 py-3 text-sm font-semibold text-slate-100 border-b border-slate-800">Latest MarzPay transactions</h2>
            {data.transactionsError && <p className="p-4 text-sm text-red-300">{data.transactionsError}</p>}
            {data.transactions?.length === 0 && <p className="p-4 text-sm text-slate-500">No transactions yet.</p>}
            <ul className="divide-y divide-slate-800">
              {data.transactions?.map((x) => (
                <li key={x.uuid} className="px-4 py-2.5 text-sm flex justify-between gap-4">
                  <div className="min-w-0"><div className="text-slate-200 truncate">{x.description || x.type || 'Transaction'}</div><div className="text-xs text-slate-500">{[when(x.createdAt), x.type, x.provider].filter(Boolean).join(' · ')}</div></div>
                  <div className="text-right shrink-0"><div className="tabular-nums text-slate-100">{ugx(x.amountUgx)}</div><div className="text-xs text-slate-500">{x.status}{x.chargeUgx ? ` · fee ${ugx(x.chargeUgx)}` : ''}</div></div>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
      {ask && <Confirm url={URL} ask={ask} askCode={!!data?.askCode} onClose={() => setAsk(null)} onDone={(text) => { setAsk(null); setNote({ ok: true, text }); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

type Way = 'phone' | 'bank';
type Fees = Record<Way, { feeUgx: number; exact: boolean }>;
const MIN: Record<Way, number> = { phone: 500, bank: 2500 };

function WithdrawForm({ data, onAsk }: { data: Data; onAsk: (a: Ask) => void }) {
  const m = data.mine!; const [amount, setAmount] = useState(''); const [payee, setPayee] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [way, setWay] = useState<Way>('phone'); const [fees, setFees] = useState<{ n: number; fees: Fees } | null>(null);
  const attempt = useRef(newKey());
  const active = data.payees.filter((p) => p.active); const choices = active.filter((p) => (way === 'bank') === !!p.accountNumber);
  const to = choices.find((p) => String(p.id) === payee); const n = digitsOnly(amount); const max = m.effective.maxUgx;
  const { can } = useControlAccess(); const [other, setOther] = useState(''); const custom = payee === 'other'; const them = usePhoneOwner(custom ? other : '');
  const [owner, askAgain] = useLookup<Owner>(URL, to?.accountNumber ? { action: 'check_payee', payeeId: to.id } : null, 0);
  const named = custom ? !!them.name : !!to && (!to.accountNumber || owner.state === 'found');
  // Both prices as soon as an amount is typed, so the cheaper way is visible before choosing.
  useEffect(() => {
    if (n < MIN.phone) return;
    let on = true;
    const timer = setTimeout(() => { call<{ fees: Fees }>(`${URL}?fee=1&amount=${n}`).then((r) => on && setFees({ n, fees: r.fees })).catch(() => undefined); }, 500);
    return () => { on = false; clearTimeout(timer); };
  }, [n]);
  const next = async () => {
    setBusy(true); setErr('');
    try {
      const { feeUgx, exact } = (await call<{ fees: Fees }>(`${URL}?fee=1&amount=${n}&${custom ? `phone=${encodeURIComponent(other)}` : `payee=${payee}`}`)).fees[way];
      if (n + feeUgx > m.effective.freeUgx) { setErr(`The balance does not cover this amount plus MarzPay's fee of ${ugx(feeUgx)}.`); return; }
      const key = attempt.current;
      onAsk({
        title: 'Confirm withdrawal', button: `Withdraw ${ugx(n)}`, body: { action: 'withdraw', ...(custom ? { custom: { phone: other, name: them.name } } : { payeeId: to!.id }), amount: n, clientKey: key },
        lines: [['Amount', ugx(n)], ["MarzPay's fee", `${ugx(feeUgx)}${exact ? '' : ' (published price)'}`], ['Leaves the balance', ugx(n + feeUgx)], ['To', custom ? `${nameLine(them)}, ${other}` : `${owner.state === 'found' ? owner.data.accountName : to!.name}, ${where(to!)}`]],
        done: (r) => {
          attempt.current = newKey(); setAmount(''); setOther('');
          const w: Withdrawal = r.withdrawal;
          return w.status === 'completed' ? `${ugx(w.amountUgx)} was sent to ${w.payeeName}.` : w.status === 'failed' ? `Not sent: ${w.reason}` : `MarzPay is sending ${ugx(w.amountUgx)} to ${w.payeeName}. The result will show below.`;
        },
      });
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <section className={`${card} p-5 space-y-4`}>
      <h2 className="text-sm font-semibold text-slate-100">Withdraw</h2>
      <p className="text-sm text-slate-300">
        {m.effective.by === 'none_set' ? m.reason : <>You can withdraw up to <b className="text-slate-100">{ugx(max)}</b> now, decided by {m.reason}.</>}
      </p>
      {m.limits ? (
        <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {([['Most per withdrawal', ugx(m.limits.maxUgx)], ['Share of the balance', `${m.limits.maxPercent}%`], ['Today', `${ugx(m.usedTodayUgx)} of ${ugx(m.limits.dailyUgx)}`], ['This month', `${ugx(m.usedMonthUgx)} of ${ugx(m.limits.monthlyUgx)}`]] as const)
            .map(([k, v]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd className="text-slate-200 tabular-nums">{v}</dd></div>)}
        </dl>
      ) : m.effective.by !== 'none_set' && <p className="text-xs text-slate-500">No limits are set for you as a super admin. Another super admin can set them.</p>}
      {data.askCode && !data.twoFactorOn ? (
        <p className="text-sm text-amber-200">Withdrawing needs an authenticator code. <Link href="/control/sessions" className="underline">Turn on two-factor authentication</Link> first.</p>
      ) : active.length === 0 && !can('wallet.limits') ? (
        <p className="text-sm text-amber-200">No approved numbers or bank accounts yet. A super admin must add one before money can be withdrawn.</p>
      ) : max > 0 && (
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void next(); }}>
          <label className="text-xs text-slate-400">Amount (UGX)<input className={`${input} block mt-1 w-44`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <fieldset className="w-full grid sm:grid-cols-2 gap-3"><legend className="text-xs text-slate-400 mb-1">How</legend>
            {(['phone', 'bank'] as Way[]).map((k) => {
              const f = fees?.n === n ? fees.fees[k] : null;
              return (
                <label key={k} className={`rounded-lg border p-3 text-sm cursor-pointer ${way === k ? 'border-indigo-500 bg-indigo-950/40' : 'border-slate-700'}`}>
                  <input type="radio" name="way" className="sr-only" checked={way === k} onChange={() => { setWay(k); setPayee(''); }} />
                  <span className="text-slate-100 font-medium">{k === 'phone' ? 'Mobile money' : 'Bank account'}</span>
                  <span className="block text-xs text-slate-400 mt-1">{n < MIN[k] ? `From ${ugx(MIN[k])}. Enter an amount to see the fee.` : f ? <>Fee <b className="text-slate-100">{ugx(f.feeUgx)}</b>, {ugx(n + f.feeUgx)} leaves the balance</> : 'Getting the fee…'}</span>
                </label>
              );
            })}
          </fieldset>
          <label className="text-xs text-slate-400">Send to<select className={`${input} block mt-1 w-72 max-w-full`} value={payee} onChange={(e) => setPayee(e.target.value)}><option value="">{choices.length ? `Choose an approved ${way === 'bank' ? 'account' : 'number'}` : `No approved ${way === 'bank' ? 'account' : 'number'} yet`}</option>{choices.map((p) => <option key={p.id} value={p.id}>{p.name} · {where(p)}</option>)}{way === 'phone' && can('wallet.limits') && <option value="other">Another number…</option>}</select></label>
          {custom && <label className="text-xs text-slate-400">Phone number<input className={`${input} block mt-1 w-44`} type="tel" value={other} onChange={(e) => setOther(e.target.value)} /></label>}
          {custom && phoneComplete(other) && <PhoneOwnerLine o={them} />}
          <button className={primary} disabled={busy || !named || n < MIN[way] || n > max}>{busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUpRight className="w-4 h-4" />} Continue</button>
          <OwnerLine owner={owner} retry={askAgain} />
          {n > max && <p className="w-full text-xs text-red-300">That is more than you can withdraw now.</p>}
          {n > 0 && n < MIN[way] && <p className="w-full text-xs text-red-300">The least you can send {way === 'bank' ? 'to a bank' : 'to a phone'} is {ugx(MIN[way])}.</p>}
        </form>
      )}
      {err && <p className="text-sm text-red-300" role="alert">{err}</p>}
    </section>
  );
}

function LimitsSection({ data, onAsk }: { data: Data; onAsk: (a: Ask) => void }) {
  const [edit, setEdit] = useState<number | null>(null);
  return (
    <section className={card}>
      <div className="px-4 py-3 border-b border-slate-800"><h2 className="text-sm font-semibold text-slate-100">Withdrawal limits</h2>
        <p className="text-xs text-slate-500 mt-0.5">The lowest limit always applies. Withdrawals, bills and airtime count together. Operators without limits cannot take money out. Nobody can change their own.</p></div>
      <ul className="divide-y divide-slate-800">
        {data.operators!.map((o) => (
          <li key={o.userId} className="px-4 py-3 text-sm">
            <div className="flex flex-wrap justify-between gap-3">
              <div><div className="text-slate-100">{o.name}{o.userId === data.meId && ' (you)'}</div>
                <div className="text-xs text-slate-500">{o.limits ? `${ugx(o.limits.maxUgx)} each time, ${o.limits.maxPercent}% of the balance, ${ugx(o.limits.dailyUgx)} a day, ${ugx(o.limits.monthlyUgx)} a month`
                  : o.isSuperAdmin ? 'Super admin, no limits set' : 'No limits set, cannot take money out'}{!o.canWithdraw && `. ${o.canPayBills ? 'May pay bills but not withdraw' : 'Not allowed to withdraw or pay bills'}: permissions are under Operators.`}</div></div>
              {o.userId !== data.meId && <button className={plain} onClick={() => setEdit(edit === o.userId ? null : o.userId)}>{edit === o.userId ? 'Close' : o.limits ? 'Change' : 'Set limits'}</button>}
            </div>
            {edit === o.userId && <LimitForm o={o} onAsk={(a) => { setEdit(null); onAsk(a); }} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LimitForm({ o, onAsk }: { o: Operator; onAsk: (a: Ask) => void }) {
  const [v, setV] = useState({ maxUgx: o.limits?.maxUgx.toString() ?? '', maxPercent: o.limits?.maxPercent.toString() ?? '', dailyUgx: o.limits?.dailyUgx.toString() ?? '', monthlyUgx: o.limits?.monthlyUgx.toString() ?? '' });
  const l: Limits = { maxUgx: digitsOnly(v.maxUgx), maxPercent: Number(v.maxPercent) || 0, dailyUgx: digitsOnly(v.dailyUgx), monthlyUgx: digitsOnly(v.monthlyUgx) };
  const F: Array<[keyof typeof v, string]> = [['maxUgx', 'Most per withdrawal (UGX)'], ['maxPercent', 'Share of the balance (%)'], ['dailyUgx', 'Per day (UGX)'], ['monthlyUgx', 'Per month (UGX)']];
  return (
    <form className="mt-3 flex flex-wrap gap-3 items-end" onSubmit={(e) => { e.preventDefault(); onAsk({ title: `Limits for ${o.name}`, button: 'Save limits', body: { action: 'limits', userId: o.userId, limits: l }, done: () => `Limits saved for ${o.name}.`, lines: [['Each withdrawal', ugx(l.maxUgx)], ['Share of balance', `${l.maxPercent}%`], ['Per day', ugx(l.dailyUgx)], ['Per month', ugx(l.monthlyUgx)]] }); }}>
      {F.map(([k, label]) => <label key={k} className="text-xs text-slate-400">{label}<input className={`${input} block mt-1 w-40`} inputMode="decimal" value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}
      <button className={primary} disabled={Object.values(l).some((x) => x <= 0)}>Save</button>
      {o.limits && <button type="button" className={plain} onClick={() => onAsk({ title: `Remove limits for ${o.name}`, button: 'Remove limits', body: { action: 'limits', userId: o.userId, limits: null }, done: () => `Limits removed for ${o.name}.`, lines: [['Result', o.isSuperAdmin ? 'Only the balance will hold this super admin back.' : `${o.name} will not be able to withdraw or pay bills.`]] })}>Remove</button>}
    </form>
  );
}

function NumbersSection({ payees, people, meId, onAsk, onBlock }: { payees: Payee[]; people: Operator[]; meId: number; onAsk: (a: Ask) => void; onBlock: (p: Payee) => void }) {
  const [phone, setPhone] = useState(''); const [owner, setOwner] = useState(''); const them = usePhoneOwner(phone);
  const personOf = (id: number | null) => (id === null ? null : people.find((x) => x.userId === id)?.name ?? 'somebody who can no longer sign in');
  const ownerLine: Array<[string, string]> = owner ? [['Belongs to', personOf(Number(owner))!]] : [];
  return (
    <section className={card}>
      <div className="px-4 py-3 border-b border-slate-800"><h2 className="text-sm font-semibold text-slate-100">Approved numbers and bank accounts</h2><p className="text-xs text-slate-500 mt-0.5">Operators can only withdraw to these. An account that belongs to somebody is where they receive their pay.</p></div>
      <ul className="divide-y divide-slate-800">
        {payees.map((p) => (
          <li key={p.id} className="px-4 py-2.5 text-sm flex justify-between items-center gap-3">
            <span className={p.active ? 'text-slate-100' : 'text-slate-500 line-through'}>{p.name} <span className="text-xs text-slate-500">{where(p)}{p.phone && ` · ${p.network === 'mtn' ? 'MTN' : 'Airtel'}`}{p.ownerUserId !== null && ` · belongs to ${personOf(p.ownerUserId)}`}</span></span>
            <span className="flex gap-2 shrink-0">
            {p.ownerUserId !== meId && <OwnerPicker payee={p} people={people} meId={meId} onAsk={onAsk} />}
            <button className={plain} onClick={() => (p.active ? onBlock(p) : onAsk({ title: 'Allow withdrawals here again', button: 'Allow', body: { action: 'number_active', id: p.id, active: true }, done: () => `${p.name} can receive withdrawals again.`, lines: [['Name', p.name], ['Goes to', where(p)]] }))}>{p.active ? 'Block' : 'Allow'}</button>
            </span>
          </li>
        ))}
      </ul>
      <form className="p-4 flex flex-wrap gap-3 items-end border-t border-slate-800" onSubmit={(e) => { e.preventDefault(); onAsk({ title: 'Approve a number', button: 'Approve number', body: { action: 'add_number', name: them.name, phone, ownerId: Number(owner) || null }, done: () => { setPhone(''); return `${them.name} was added.`; }, lines: [['Name', nameLine(them)], ['Number', phone], ...ownerLine] }); }}>
        <PersonSelect value={owner} onChange={setOwner} people={people} meId={meId} />
        <label className="text-xs text-slate-400">Mobile money number<input className={`${input} block mt-1 w-44`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
        <button className={primary} disabled={!them.name}>Add number</button>
        {phoneComplete(phone) && <PhoneOwnerLine o={them} />}
      </form>
      <BankForm onAsk={onAsk} people={people} meId={meId} />
    </section>
  );
}

function PersonSelect({ value, onChange, people, meId }: { value: string; onChange: (v: string) => void; people: Operator[]; meId: number }) {
  return <label className="text-xs text-slate-400">Belongs to<select className={`${input} block mt-1 w-52`} value={value} onChange={(e) => onChange(e.target.value)}><option value="">The company</option>{people.filter((x) => x.userId !== meId).map((x) => <option key={x.userId} value={x.userId}>{x.name}</option>)}</select></label>;
}

function OwnerPicker({ payee, people, meId, onAsk }: { payee: Payee; people: Operator[]; meId: number; onAsk: (a: Ask) => void }) {
  return (
    <select aria-label={`Who ${payee.name} belongs to`} className="rounded-lg border border-slate-700 bg-slate-950 text-slate-200 text-xs px-2 max-w-40" value={payee.ownerUserId ?? ''} onChange={(e) => {
      const id = Number(e.target.value) || null; const who = id === null ? 'The company' : people.find((x) => x.userId === id)!.name;
      onAsk({ title: 'Change who this belongs to', button: 'Save', body: { action: 'set_owner', id: payee.id, ownerId: id }, done: () => 'Saved.', lines: [['Account', `${payee.name}, ${where(payee)}`], ['Belongs to', who]] });
    }}><option value="">The company</option>{people.filter((x) => x.userId !== meId || x.userId === payee.ownerUserId).map((x) => <option key={x.userId} value={x.userId}>{x.name}</option>)}</select>
  );
}

/** The bank says whose account it is before anyone approves it. */
function BankForm({ onAsk, people, meId }: { onAsk: (a: Ask) => void; people: Operator[]; meId: number }) {
  const [person, setPerson] = useState('');
  const { data, error } = useSWR<{ banks: string[] }>(`${URL}?banks=1`, (u: string) => call<{ banks: string[] }>(u), { revalidateOnFocus: false, shouldRetryOnError: false });
  const [bank, setBank] = useState(''); const [account, setAccount] = useState(''); const number = account.replace(/[\s-]/g, '');
  const [owner, askAgain] = useLookup<Owner>(URL, bank && number.length >= 6 ? { action: 'check_account', bankName: bank, accountNumber: number } : null, 800);
  const approve = () => {
    if (owner.state !== 'found') return;
    onAsk({ title: 'Approve a bank account', button: 'Approve account', body: { action: 'add_account', bankName: bank, accountNumber: number, accountName: owner.data.accountName, ownerId: Number(person) || null }, done: () => { setAccount(''); return `${owner.data.accountName}'s account was added.`; }, lines: [['Account holder', owner.data.accountName], ['Bank', bank], ['Account number', number], ...(person ? [['Belongs to', people.find((x) => String(x.userId) === person)!.name]] as Array<[string, string]> : []), ['Check', 'Only continue if this is the right person or business.']] });
  };
  if (error) return <p className="p-4 text-xs text-slate-500 border-t border-slate-800">Bank accounts are not available: {(error as Error).message}</p>;
  return (
    <form className="p-4 flex flex-wrap gap-3 items-end border-t border-slate-800" onSubmit={(e) => { e.preventDefault(); approve(); }}>
      <PersonSelect value={person} onChange={setPerson} people={people} meId={meId} />
      <label className="text-xs text-slate-400">Bank<select className={`${input} block mt-1 w-56`} value={bank} onChange={(e) => setBank(e.target.value)}><option value="">{data ? 'Choose a bank' : 'Loading…'}</option>{data?.banks.map((b) => <option key={b}>{b}</option>)}</select></label>
      <label className="text-xs text-slate-400">Account number<input className={`${input} block mt-1 w-44`} value={account} onChange={(e) => setAccount(e.target.value)} /></label>
      <button className={primary} disabled={owner.state !== 'found'}>Approve account</button>
      <OwnerLine owner={owner} retry={askAgain} />
    </form>
  );
}


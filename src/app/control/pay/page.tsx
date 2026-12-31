'use client';

/**
 * Control Center → Pay. Everybody sees and withdraws their own pay; super admins also pay other people here.
 * The server decides what may be taken out.
 */
import React, { useRef, useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Banknote, ChevronDown, Loader2, RefreshCw } from 'lucide-react';
import { Banner, call, card, Confirm, digitsOnly, input, newKey, plain, primary, TONE, ugx, when, type Ask } from '../_components/WalletParts';

interface Account { id: number; name: string; phone: string | null; bankName: string | null; accountNumber: string | null; active: boolean }
interface Added { id: number; amountUgx: number; note: string | null; createdAt: string; cancelled: boolean }
interface Sent { reference: string; kind: string; payeeName: string | null; phone: string | null; bankName: string | null; accountNumber: string | null; amountUgx: number; status: string; reason: string | null; note: string | null; createdAt: string }
interface Pay { owedUgx: number; accounts: Account[]; added: Added[]; sent: Sent[] }
interface Person extends Pay { userId: number; name: string; email: string }
interface Data { configured: boolean; mine: Pay; staff: Person[] | null; askCode: boolean; twoFactorOn: boolean }
type OnAsk = (a: Ask) => void;

const URL = '/api/control-center/pay';
const LABEL: Record<string, string> = { rejected: 'Refused', initiated: 'Starting', pending: 'Being sent', completed: 'Sent', failed: 'Not sent', review: 'Needs review' };
const where = (p: { phone: string | null; bankName: string | null; accountNumber: string | null }) => (p.accountNumber ? `${p.bankName} ${p.accountNumber}` : p.phone ?? '');
const sentText = (w: Sent, to: string) => (w.status === 'completed' ? `${ugx(w.amountUgx)} was sent to ${to}.` : w.status === 'failed' ? `Not sent: ${w.reason}` : `MarzPay is sending ${ugx(w.amountUgx)} to ${to}.`);
/** One key per order: confirming the same thing again after a lost connection never pays twice. */
const useOrderKey = () => {
  const kept = useRef({ order: '', key: '' });
  return { of: (order: string) => { if (kept.current.order !== order) kept.current = { order, key: newKey() }; return kept.current.key; }, done: () => { kept.current = { order: '', key: '' }; } };
};

export default function PayPage() {
  const { data, error, isValidating, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), {
    refreshInterval: (d) => (d?.mine.sent.some((w) => w.status === 'pending' || w.status === 'initiated') ? 12_000 : 60_000), shouldRetryOnError: false,
  });
  const [ask, setAsk] = useState<Ask | null>(null); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const open: OnAsk = (a) => { setNote(null); setAsk(a); };
  const run = async (body: Record<string, unknown>, text: (r: any) => string) => {
    setNote(null);
    try { setNote({ ok: true, text: text(await call(URL, body)) }); } catch (e: any) { setNote({ ok: false, text: e.message }); }
    void mutate();
  };
  const blocked = !!data && data.askCode && !data.twoFactorOn;
  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Banknote className="w-6 h-6 text-indigo-400" /> Pay</h1>
        <button onClick={() => mutate()} disabled={isValidating} className={`${plain} inline-flex items-center gap-1.5`}><RefreshCw className={`w-3.5 h-3.5 ${isValidating ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>
      {error && <Banner>{(error as Error).message}</Banner>}
      {!data && !error && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}
      {data && !data.configured && <Banner>MarzPay is not set up on this server yet, so nothing can be sent.</Banner>}
      {blocked && <Banner>Payments need an authenticator code. <Link href="/control/sessions" className="underline">Turn on two-factor authentication</Link> first.</Banner>}
      {note && <p role="status" className={`text-sm rounded-lg p-3 ${note.ok ? 'bg-emerald-900/20 text-emerald-300' : 'bg-red-900/20 text-red-300'}`}>{note.text}</p>}
      {data?.staff && <StaffSection people={data.staff} canSend={data.configured && !blocked} onAsk={open} onCancel={(id) => run({ action: 'cancel', id }, () => 'Removed from the balance.')} />}
      {data && (!data.staff || data.mine.owedUgx > 0 || data.mine.added.length > 0 || data.mine.sent.length > 0) && (
        <section className={`${card} p-5 space-y-4`}>
          <h2 className="text-sm font-semibold text-slate-100">My pay</h2>
          <div><div className="text-xs text-slate-400">Ready to withdraw</div><div className="text-3xl font-bold text-slate-100 tabular-nums">{ugx(data.mine.owedUgx)}</div></div>
          {data.mine.owedUgx > 0 && (data.mine.accounts.some((a) => a.active) ? data.configured && !blocked && <MyWithdraw pay={data.mine} onAsk={open} />
            : <p className="text-sm text-amber-200">You have no account to withdraw to yet. Ask a super admin to add your mobile money number or bank account.</p>)}
          <History pay={data.mine} onRecheck={(reference) => run({ action: 'recheck', reference }, (r) => `MarzPay's answer: ${LABEL[r.withdrawal.status].toLowerCase()}.`)} />
        </section>
      )}
      {ask && data && <Confirm url={URL} ask={ask} askCode={data.askCode} onClose={() => setAsk(null)} onDone={(text) => { setAsk(null); setNote({ ok: true, text }); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

function AccountSelect({ accounts, value, onChange }: { accounts: Account[]; value: number | undefined; onChange: (id: number) => void }) {
  return <label className="text-xs text-slate-400">Send to<select className={`${input} block mt-1 w-72 max-w-full`} value={value ?? ''} onChange={(e) => onChange(Number(e.target.value))}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {where(a)}</option>)}</select></label>;
}
const feeFor = (account: number, amount: number) => call<{ feeUgx: number; exact: boolean }>(`${URL}?fee=1&amount=${amount}&account=${account}`);

function MyWithdraw({ pay, onAsk }: { pay: Pay; onAsk: OnAsk }) {
  const accounts = pay.accounts.filter((a) => a.active); const [amount, setAmount] = useState(''); const [picked, setPicked] = useState<number>(); const key = useOrderKey();
  const to = accounts.find((a) => a.id === picked) ?? accounts[0]; const n = digitsOnly(amount); const min = to.accountNumber ? 2500 : 500;
  const next = () => onAsk({
    title: 'Withdraw my pay', button: `Withdraw ${ugx(n)}`, body: { action: 'withdraw', accountId: to.id, amount: n, clientKey: key.of(`${to.id}:${n}`) },
    lines: [['You receive', ugx(n)], ['To', `${to.name}, ${where(to)}`], ['Fee', 'Paid by the company'], ['Left after this', ugx(pay.owedUgx - n)]],
    done: (r) => { key.done(); setAmount(''); return sentText(r.withdrawal, r.withdrawal.payeeName); },
  });
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); next(); }}>
      <label className="text-xs text-slate-400">Amount (UGX)<input className={`${input} block mt-1 w-40`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <button type="button" className={`${plain} mb-1`} onClick={() => setAmount(String(pay.owedUgx))}>All of it</button>
      <AccountSelect accounts={accounts} value={to.id} onChange={setPicked} />
      <button className={primary} disabled={n < min || n > pay.owedUgx}>Continue</button>
      {n > pay.owedUgx && <p className="w-full text-xs text-red-300">That is more than your pay balance.</p>}
      {n > 0 && n < min && <p className="w-full text-xs text-red-300">The least you can withdraw {to.accountNumber ? 'to a bank' : 'to a phone'} is {ugx(min)}.</p>}
    </form>
  );
}

function History({ pay, onRecheck, onCancel }: { pay: Pay; onRecheck?: (reference: string) => void; onCancel?: (id: number) => void }) {
  const rows = [...pay.added.map((a) => ({ at: a.createdAt, a, w: null })), ...pay.sent.map((w) => ({ at: w.createdAt, a: null, w }))].sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime());
  if (!rows.length) return <p className="text-sm text-slate-500">Nothing yet.</p>;
  return (
    <ul className="divide-y divide-slate-800 border-t border-slate-800">
      {rows.map(({ a, w, at }) => (
        <li key={a ? `a${a.id}` : w!.reference} className="py-2.5 text-sm flex flex-wrap justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <div className={a?.cancelled ? 'text-slate-500 line-through' : 'text-slate-100'}>{a ? a.note ?? 'Pay' : `${w!.kind === 'salary' ? 'Withdrawn' : w!.note ?? 'Pay'} to ${where(w!)}`}</div>
            <div className="text-xs text-slate-500">{when(at)}{w && w.kind !== 'salary' && ' · sent directly'}</div>
            {w?.reason && <div className="text-xs text-slate-400">{w.reason}</div>}
          </div>
          <div className="ml-auto text-right">
            <div className={`tabular-nums ${a && !a.cancelled ? 'text-emerald-400' : 'text-slate-200'}`}>{a ? '+' : w!.kind === 'salary' ? '−' : ''}{ugx((a ?? w!).amountUgx)}</div>
            {w && <div className={`text-xs ${TONE[w.status] ?? 'text-slate-400'}`}>{LABEL[w.status] ?? w.status}</div>}
            {w && onRecheck && w.kind === 'salary' && ['pending', 'initiated', 'review', 'failed'].includes(w.status) && <button className={`${plain} mt-1`} onClick={() => onRecheck(w.reference)}>Recheck</button>}
            {a && onCancel && !a.cancelled && a.amountUgx <= pay.owedUgx && <button className={`${plain} mt-1`} onClick={() => onCancel(a.id)}>Remove</button>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function StaffSection({ people, canSend, onAsk, onCancel }: { people: Person[]; canSend: boolean; onAsk: OnAsk; onCancel: (id: number) => void }) {
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <section className={card}>
      <div className="px-4 py-3 border-b border-slate-800"><h2 className="text-sm font-semibold text-slate-100">Pay staff</h2>
        <p className="text-xs text-slate-500 mt-0.5">Send it now, or add it to their balance so they withdraw it themselves. Accounts are set up under <Link href="/control/wallet" className="underline">Balance &amp; Withdrawals</Link>.</p></div>
      {people.length === 0 && <p className="p-4 text-sm text-slate-500">There is nobody else to pay. Add people under <Link href="/control/operators" className="underline">Operators</Link>.</p>}
      <ul className="divide-y divide-slate-800">
        {people.map((p) => (
          <li key={p.userId}>
            <button className="w-full px-4 py-3 text-sm flex justify-between items-center gap-3 text-left hover:bg-slate-800/40" aria-expanded={openId === p.userId} onClick={() => setOpenId(openId === p.userId ? null : p.userId)}>
              <span><span className="text-slate-100">{p.name}</span><span className="block text-xs text-slate-500">{p.accounts.filter((a) => a.active).map(where).join(', ') || 'No account yet'}</span></span>
              <span className="flex items-center gap-2 text-right"><span><span className="block tabular-nums text-slate-100">{ugx(p.owedUgx)}</span><span className="text-xs text-slate-500">not withdrawn yet</span></span><ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${openId === p.userId ? 'rotate-180' : ''}`} /></span>
            </button>
            {openId === p.userId && <div className="px-4 pb-4 space-y-4"><PayForm person={p} canSend={canSend} onAsk={onAsk} /><History pay={p} onCancel={onCancel} /></div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PayForm({ person, canSend, onAsk }: { person: Person; canSend: boolean; onAsk: OnAsk }) {
  const accounts = person.accounts.filter((a) => a.active); const [now, setNow] = useState(false); const [amount, setAmount] = useState(''); const [picked, setPicked] = useState<number>();
  const [note, setNote] = useState(() => `Salary ${new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}`); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const key = useOrderKey();
  const to = accounts.find((a) => a.id === picked) ?? accounts[0]; const n = digitsOnly(amount); const min = now ? (to?.accountNumber ? 2500 : 500) : 1;
  const next = async () => {
    setBusy(true); setErr('');
    try {
      const common = { userId: person.userId, amount: n, note, clientKey: key.of(JSON.stringify([now, to?.id, n, note])) };
      const done = (text: string) => { key.done(); setAmount(''); return text; };
      if (!now) return onAsk({ title: `Pay ${person.name}`, button: `Add ${ugx(n)}`, body: { action: 'add', ...common }, lines: [['Amount', ugx(n)], ['For', note], ['Result', `${person.name} can withdraw it whenever they like.`]], done: () => done(`${ugx(n)} was added to ${person.name}'s balance.`) });
      const { feeUgx, exact } = await feeFor(to!.id, n);
      onAsk({
        title: `Pay ${person.name}`, button: `Send ${ugx(n)}`, body: { action: 'send', accountId: to!.id, ...common },
        lines: [['Amount', ugx(n)], ["MarzPay's fee", `${ugx(feeUgx)}${exact ? '' : ' (published price)'}`], ['Leaves the balance', ugx(n + feeUgx)], ['To', `${to!.name}, ${where(to!)}`], ['For', note]],
        done: (r) => done(sentText(r.withdrawal, person.name)),
      });
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void next(); }}>
      <label className="text-xs text-slate-400">Amount (UGX)<input className={`${input} block mt-1 w-40`} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="text-xs text-slate-400">What it is for<input className={`${input} block mt-1 w-56`} maxLength={160} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <label className="text-xs text-slate-400">How<select className={`${input} block mt-1 w-56`} value={now ? 'now' : 'later'} onChange={(e) => setNow(e.target.value === 'now')}><option value="later">Add to their balance</option><option value="now" disabled={!canSend || !to}>{to ? 'Send it now' : 'Send it now (no account yet)'}</option></select></label>
      {now && to && <AccountSelect accounts={accounts} value={to.id} onChange={setPicked} />}
      <button className={primary} disabled={busy || n < min}>{busy && <Loader2 className="w-4 h-4 animate-spin" />} Continue</button>
      {now && <p className="w-full text-xs text-slate-500">Sending now counts toward your own withdrawal limits.</p>}
      {err && <p role="alert" className="w-full text-sm text-red-300">{err}</p>}
    </form>
  );
}

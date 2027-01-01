'use client';

/** Control Center → Subscriptions: who is active, in the grace period or expired, and what happens to them. */
import React, { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { CalendarClock, Loader2 } from 'lucide-react';

interface Row { id: number; name: string; plan: string | null; nextPlan: string | null; lastPaid: string | null; state: 'active' | 'grace' | 'expired'; trial: boolean; endDate: string | null; daysLeft: number | null; longExpired: boolean }
interface Data { schools: Row[]; switches: Record<string, boolean> }
const URL = '/api/control-center/subscriptions';
const fetcher = async (u: string) => { const r = await fetch(u, { cache: 'no-store' }); const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || `The server answered ${r.status}`); return b as Data; };

const VIEWS: Array<[string, string, (r: Row) => boolean]> = [
  ['expired', 'Expired', (r) => r.state === 'expired'],
  ['grace', 'Grace period', (r) => r.state === 'grace'],
  ['soon', 'Ending in 14 days', (r) => r.state === 'active' && r.daysLeft != null && r.daysLeft <= 14],
  ['long', 'Expired over 180 days', (r) => r.longExpired],
  ['all', 'All', () => true],
];
const days = (r: Row) => (r.daysLeft == null ? (r.state === 'active' ? 'No end date' : 'No date known') : r.daysLeft >= 0 ? `${r.daysLeft} day${r.daysLeft === 1 ? '' : 's'} left` : `ended ${-r.daysLeft} day${r.daysLeft === -1 ? '' : 's'} ago`);
const TONE = { active: 'text-emerald-400', grace: 'text-amber-300', expired: 'text-red-300' };
const LABEL = { active: 'Active', grace: 'Grace period', expired: 'Expired' };

export default function SubscriptionsPage() {
  const { data, error, isLoading, mutate } = useSWR<Data>(URL, fetcher);
  const [view, setView] = useState('expired');
  const [msg, setMsg] = useState('');
  const flip = async (key: string, on: boolean, question: string) => {
    if (on && !confirm(question)) return;
    setMsg('');
    const r = await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ switch: key, on }) }).catch(() => null);
    if (!r?.ok) setMsg((await r?.json().catch(() => null))?.error ?? 'Could not save. Try again.');
    void mutate();
  };
  const count = (id: string) => data?.schools.filter(VIEWS.find((v) => v[0] === id)![2]).length ?? 0;
  const rows = data?.schools.filter(VIEWS.find((v) => v[0] === view)![2]) ?? [];

  return (
    <div className="space-y-5 max-w-5xl">
      <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><CalendarClock className="w-6 h-6 text-indigo-400" /> Subscriptions</h1>
      {isLoading && <p className="text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
      {error && <p className="text-red-300 text-sm">{(error as Error).message}</p>}
      {data && (
        <>
          <section className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
            <Switch title="Text message reminders" on={data.switches.subscription_sms_reminders} onChange={(on) => flip('subscription_sms_reminders', on, 'Text schools 14, 7, 3 and 1 days before their end date, when it ends, and when changes stop? Messages go to the school number and its administrators.')}
              text="At 14, 7, 3 and 1 days, at the end, and when changes stop. In-app reminders are always sent." />
            <Switch title="Confirmation message" on={!!data.switches.subscription_sms_confirmation} onChange={(on) => flip('subscription_sms_confirmation', on, 'Text a school once each time you start or renew its subscription? The message goes to the school number, or to an administrator.')}
              text="One SMS when you start or renew a subscription, or record its payment. Schools that pay online already get a receipt." />
            <Switch title="Stop SMS of expired schools" on={data.switches.subscription_stop_expired_sms} onChange={(on) => flip('subscription_stop_expired_sms', on, `${count('expired')} school${count('expired') === 1 ? ' is' : 's are'} expired now. Their messages to parents and staff will stop. Continue?`)}
              text={`Schools expired now: ${count('expired')}. Check the list below before turning this on.`} />
          </section>
          {msg && <p role="alert" className="text-sm text-red-300">{msg}</p>}
          <div className="flex flex-wrap gap-2">
            {VIEWS.map(([id, label]) => <button key={id} onClick={() => setView(id)} aria-pressed={view === id} className={`px-3 py-1.5 rounded-lg text-xs border ${view === id ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{label} ({count(id)})</button>)}
          </div>
          {rows.length === 0 ? <p className="text-sm text-slate-500 py-6">No schools here.</p> : (
            <ul className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
              {rows.map((r) => (
                <li key={r.id} className="px-4 py-3 text-sm flex justify-between gap-4">
                  <div className="min-w-0"><Link href={`/control/schools/${r.id}`} className="text-slate-100 hover:underline">{r.name}</Link>
                    <div className="text-xs text-slate-500">{r.trial ? 'Free trial' : r.plan ?? 'No plan'}{r.nextPlan && `, then ${r.nextPlan}`}{r.lastPaid && ` · paid online ${new Date(r.lastPaid).toLocaleDateString()}`}</div>
                    {r.longExpired && <div className="text-xs text-red-300">Expired over 180 days. Its data is kept until you decide.</div>}</div>
                  <div className="text-right shrink-0"><div className={`text-xs ${TONE[r.state]}`}>{LABEL[r.state]}</div><div className="text-xs text-slate-400">{r.endDate && `${r.endDate} · `}{days(r)}</div></div>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500">To extend or change a subscription, open the school. Expired schools can sign in, look, download and pay, but not change anything.</p>
        </>
      )}
    </div>
  );
}

function Switch({ title, text, on, onChange }: { title: string; text: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="p-4 flex items-center justify-between gap-4">
      <div><div className="text-sm text-slate-100">{title}</div><div className="text-xs text-slate-500">{text}</div></div>
      <button role="switch" aria-checked={on} aria-label={title} onClick={() => onChange(!on)} className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-700'}`}><span className={`block w-5 h-5 rounded-full bg-white transition-transform ${on ? 'translate-x-5' : ''}`} /></button>
    </div>
  );
}

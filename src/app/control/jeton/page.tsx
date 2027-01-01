'use client';

/** Control Center → Jeton. Super admins only; the server checks that again. */
import React, { useState } from 'react';
import useSWR from 'swr';
import { Cable, Loader2 } from 'lucide-react';
import { Banner, call, card, Confirm, input, plain, primary, when, type Ask } from '../_components/WalletParts';

const URL = '/api/control-center/jeton';
type Mode = 'off' | 'view' | 'change' | 'money';
interface Linked { jetonUserId: string; jetonName: string | null; status: string; operator: string; email: string; superAdmin: boolean; operatorActive: boolean; lastUsedAt: string | null }
interface Data { askCode: boolean; connected: boolean; mode: Mode; fingerprint: string | null; links: Linked[]; recent: { id: string; method: string; path: string; operator: string | null; at: string }[] }

const MODES: [Mode, string, string][] = [
  ['off', 'Off', 'Jeton gets nothing. This works at once.'],
  ['view', 'View only', 'Linked people see in Jeton what they may see here.'],
  ['change', 'View and change', 'Linked people also do in Jeton what they may do here: schools, plans, machines, invoices, SMS allowances. No money leaves the account.'],
  ['money', 'Change and send money', 'Also withdrawals, bills, airtime and staff pay. Each one asks for the person\u2019s password for this Control Center.'],
];

export default function JetonPage() {
  const { data, error, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), { shouldRetryOnError: false });
  const [key, setKey] = useState(''); const [replacing, setReplacing] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null); const [note, setNote] = useState(''); const [failed, setFailed] = useState(''); const [busy, setBusy] = useState(false);

  const send = async (body: Record<string, unknown>, done: string) => {
    setBusy(true); setNote(''); setFailed('');
    try { await call(URL, body); setNote(done); await mutate(); } catch (e) { setFailed((e as Error).message); } finally { setBusy(false); }
  };
  const connect = (e: React.FormEvent) => {
    e.preventDefault(); setNote(''); setFailed('');
    setAsk({
      title: data?.connected ? 'Replace the key' : 'Connect Jeton', button: data?.connected ? 'Replace key' : 'Connect', body: { action: 'connect', publicKey: key },
      lines: [['Result', data?.connected ? 'The old key stops working at once. Jeton goes back to view only.' : 'Jeton may show DRAIS to people you approve. It starts as view only.']],
      done: () => { setKey(''); setReplacing(false); return 'Jeton is connected, view only.'; },
    });
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Cable className="w-6 h-6 text-indigo-400" /> Jeton</h1>
        <p className="text-sm text-slate-400 mt-1">Lets Xhenvolt staff run DRAIS from inside Jeton. Each person keeps exactly the permissions they have here. Permanent delete, operators and migrations can only be done here.</p>
      </div>
      {error && <Banner>{(error as Error).message}</Banner>}
      {!data && !error && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}
      {failed && <Banner>{failed}</Banner>}
      {note && <p role="status" className="text-sm rounded-lg p-3 bg-emerald-900/20 text-emerald-300">{note}</p>}

      {data && (!data.connected || replacing) && (
        <form onSubmit={connect} className={`${card} p-5 space-y-3`}>
          <h2 className="text-sm font-semibold text-slate-100">{data.connected ? 'New key' : 'Connect'}</h2>
          <p className="text-sm text-slate-400">In Jeton open DRAIS Control, Connection, and copy the key shown there. It is not a secret.</p>
          <label className="block text-xs text-slate-400">Key from Jeton<textarea rows={2} value={key} onChange={(e) => setKey(e.target.value)} spellCheck={false} className={`${input} block w-full mt-1 font-mono text-xs`} /></label>
          <div className="flex gap-2">
            <button className={primary} disabled={!key.trim()}>Continue</button>
            {replacing && <button type="button" className={plain} onClick={() => setReplacing(false)}>Cancel</button>}
          </div>
        </form>
      )}

      {data?.connected && !replacing && (
        <section className={`${card} p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">What Jeton may do</h2>
            <p className="text-xs text-slate-400">Key <span className="font-mono text-slate-200">{data.fingerprint}</span> <button type="button" className="underline ms-2" onClick={() => setReplacing(true)}>Replace</button></p>
          </div>
          <div role="radiogroup" aria-label="What Jeton may do" className="grid sm:grid-cols-2 gap-2">
            {MODES.map(([m, label, text]) => (
              <button key={m} role="radio" aria-checked={data.mode === m} disabled={busy} onClick={() => { if (m === data.mode) return; setNote(''); setFailed(''); if (m === 'money') setAsk({ title: 'Allow money from Jeton', button: 'Allow money', body: { action: 'mode', mode: m }, lines: [['Result', 'Linked people can send money from Jeton, within the same permissions and limits as here.'], ['To stop it', 'Choose any other setting. It works at once.']], done: () => 'Saved: change and send money.' }); else void send({ action: 'mode', mode: m }, `Saved: ${label.toLowerCase()}.`); }}
                className={`text-start rounded-lg border p-3 ${data.mode === m ? 'border-indigo-500 bg-indigo-500/10' : 'border-slate-700 hover:bg-slate-800'}`}>
                <span className="block text-sm font-medium text-slate-100">{label}</span><span className="block text-xs text-slate-400 mt-1">{text}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {data?.connected && (
        <section className={`${card} overflow-hidden`}>
          <h2 className="text-sm font-semibold text-slate-100 p-5 pb-3">People</h2>
          {data.links.length === 0 && <p className="px-5 pb-5 text-sm text-slate-400">Nobody has linked yet. Each person links from Jeton with their own Control Center password.</p>}
          <ul className="divide-y divide-slate-800">
            {data.links.map((l) => (
              <li key={l.jetonUserId} className="px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm text-slate-100 truncate">{l.jetonName || 'Jeton user'} <span className="text-slate-500">works here as</span> {l.operator}</p>
                  <p className="text-xs text-slate-400 truncate">{l.email}{l.superAdmin && ', super admin'}{!l.operatorActive && ', suspended here'}{l.lastUsedAt && `, last used ${when(l.lastUsedAt)}`}</p>
                </div>
                {l.status === 'pending' && <button className={primary} disabled={busy} onClick={() => void send({ action: 'approve', jetonUserId: l.jetonUserId }, 'Approved.')}>Approve</button>}
                <button className={plain} disabled={busy} onClick={() => void send({ action: 'remove', jetonUserId: l.jetonUserId }, 'Removed.')}>{l.status === 'pending' ? 'Refuse' : 'Remove'}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!data?.recent.length && (
        <section className={`${card} overflow-hidden`}>
          <h2 className="text-sm font-semibold text-slate-100 p-5 pb-3">Latest changes made from Jeton</h2>
          <ul className="divide-y divide-slate-800">
            {data.recent.map((r) => <li key={r.id} className="px-5 py-2 flex flex-wrap justify-between gap-2 text-sm"><span className="text-slate-200 break-all">{r.path}</span><span className="text-slate-400">{r.operator ?? 'Unknown'}, {when(r.at)}</span></li>)}
          </ul>
        </section>
      )}
      {ask && <Confirm url={URL} ask={ask} askCode={data?.askCode === true && ask.body.action === 'mode'} onClose={() => setAsk(null)} onDone={(t) => { setAsk(null); setNote(t); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

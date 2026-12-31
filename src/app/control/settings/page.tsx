'use client';

/** Control Center → Settings. Super admins only; the server checks that again. */
import React, { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Loader2, Settings } from 'lucide-react';
import { Banner, call, card, Confirm, type Ask } from '../_components/WalletParts';

const URL = '/api/control-center/settings';
interface Data { paymentCode: boolean; demoBadge: boolean; twoFactorOn: boolean }

export default function SettingsPage() {
  const { data, error, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), { shouldRetryOnError: false });
  const [ask, setAsk] = useState<Ask | null>(null); const [note, setNote] = useState('');
  const on = !!data?.paymentCode;
  const badge = !!data?.demoBadge; const [busy, setBusy] = useState(false); const [failed, setFailed] = useState('');
  const flipBadge = async () => {
    setBusy(true); setNote(''); setFailed('');
    try {
      await call(URL, { action: 'demo_badge', on: !badge });
      setNote(badge ? 'The badge is now hidden.' : 'The badge is now shown.');
      await mutate();
    } catch (e) { setFailed((e as Error).message); } finally { setBusy(false); }
  };
  const flip = () => {
    setNote('');
    setAsk({
      title: on ? 'Stop asking for the code' : 'Ask for an authenticator code', button: on ? 'Switch off' : 'Switch on', body: { action: 'payment_code', on: !on },
      lines: [['Result', on ? 'Withdrawals, bills and airtime need only the password.' : 'Withdrawals, bills and airtime need the password and a code. People without an authenticator app cannot pay until they set one up.']],
      done: () => (on ? 'Payments now need only the password.' : 'Payments now also need an authenticator code.'),
    });
  };
  return (
    <div className="space-y-5 max-w-3xl">
      <h1 className="text-2xl font-bold text-slate-100 flex items-center gap-2"><Settings className="w-6 h-6 text-indigo-400" /> Settings</h1>
      {error && <Banner>{(error as Error).message}</Banner>}
      {!data && !error && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />}
      {failed && <Banner>{failed}</Banner>}
      {note && <p role="status" className="text-sm rounded-lg p-3 bg-emerald-900/20 text-emerald-300">{note}</p>}
      {data && (
        <section className={`${card} p-5 flex items-start justify-between gap-4`}>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Ask for an authenticator code when money leaves</h2>
            <p className="text-sm text-slate-400 mt-1">Off: withdrawals, bills and airtime need only the Control Center password. On: they also need a code from an authenticator app.</p>
            {on && !data.twoFactorOn && <p className="text-sm text-amber-200 mt-2">You have no authenticator app yet, so you cannot pay. <Link href="/control/sessions" className="underline">Set one up</Link> or switch this off.</p>}
          </div>
          <button role="switch" aria-checked={on} aria-label="Ask for an authenticator code when money leaves" onClick={flip} className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${on ? 'bg-emerald-600' : 'bg-slate-700'}`}><span className={`block w-5 h-5 rounded-full bg-white transition-transform ${on ? 'translate-x-5' : ''}`} /></button>
        </section>
      )}
      {data && (
        <section className={`${card} p-5 flex items-start justify-between gap-4`}>
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Show the &quot;Demo data&quot; badge</h2>
            <p className="text-sm text-slate-400 mt-1">When a demo learner or school total is set on the <Link href="/control/dashboard" className="underline">dashboard</Link>, this marks the number as demo data for everyone in the Control Center. Off: the number appears without the badge.</p>
          </div>
          <button role="switch" aria-checked={badge} disabled={busy} aria-label="Show the Demo data badge" onClick={() => void flipBadge()} className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${badge ? 'bg-emerald-600' : 'bg-slate-700'}`}><span className={`block w-5 h-5 rounded-full bg-white transition-transform ${badge ? 'translate-x-5' : ''}`} /></button>
        </section>
      )}
      {data && (
        <section className={`${card} p-5 flex flex-wrap items-center justify-between gap-4`}>
          <div className="flex-1 basis-64">
            <h2 className="text-sm font-semibold text-slate-100">Login pages and welcome greetings</h2>
            <p className="text-sm text-slate-400 mt-1">What people read when they sign in to DRAIS: the welcome words, the look, and greetings such as Happy New Year.</p>
          </div>
          <Link href="/control/login-design" className="shrink-0 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm">Open</Link>
        </section>
      )}
      {ask && data && <Confirm url={URL} ask={ask} askCode={on && data.twoFactorOn} onClose={() => setAsk(null)} onDone={(t) => { setAsk(null); setNote(t); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

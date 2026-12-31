'use client';

/** Control Center → Settings. Super admins only; the server checks that again. */
import React, { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Loader2, Settings } from 'lucide-react';
import { Banner, call, card, Confirm, type Ask } from '../_components/WalletParts';

const URL = '/api/control-center/settings';
interface Data { paymentCode: boolean; twoFactorOn: boolean }

export default function SettingsPage() {
  const { data, error, mutate } = useSWR<Data>(URL, (u: string) => call<Data>(u), { shouldRetryOnError: false });
  const [ask, setAsk] = useState<Ask | null>(null); const [note, setNote] = useState('');
  const on = !!data?.paymentCode;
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
      {ask && data && <Confirm url={URL} ask={ask} askCode={on && data.twoFactorOn} onClose={() => setAsk(null)} onDone={(t) => { setAsk(null); setNote(t); void mutate(); }} onRefused={() => mutate()} />}
    </div>
  );
}

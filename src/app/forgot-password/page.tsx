'use client';

/** Forgot password: email → code by SMS → new password. English only, like the sign-in page. */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import LoginShell, { useLoginDesign } from '@/components/auth/LoginShell';
import SystemThemeWrapper from '@/components/auth/SystemThemeWrapper';
import { BrandBadge } from '@/components/brand/Logo';

const input = 'w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white';
const button = 'w-full rounded-lg bg-indigo-600 px-4 py-3 font-semibold text-white hover:bg-indigo-700 disabled:opacity-50';
const label = 'mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300';

export default function ForgotPasswordPage() {
  const design = useLoginDesign();
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const post = async (url: string, body: object): Promise<boolean> => {
    setBusy(true); setError('');
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (r.ok) return true;
      const j = await r.json().catch(() => ({}));
      setError(typeof j.error === 'string' ? j.error : 'Something went wrong. Try again.');
    } catch { setError('No connection. Check your internet and try again.'); } finally { setBusy(false); }
    return false;
  };
  const send = async () => { if (await post('/api/auth/forgot-password', { email })) { setCode(''); setWait(60); setStep('code'); } };
  const reset = async () => { if (await post('/api/auth/reset-password', { email, code, password })) { setPassword(''); setStep('done'); } };

  const card = (
          <div data-login-card className="rounded-xl border border-gray-200 bg-white p-8 shadow-lg dark:border-gray-700 dark:bg-gray-800">
            <h1 className="mb-2 text-2xl font-bold text-gray-900 dark:text-white">{step === 'done' ? 'Password changed' : 'Forgot your password?'}</h1>

            {step === 'email' && (
              <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="space-y-4">
                <p className="text-sm text-gray-600 dark:text-gray-400">Enter the email you sign in with. We will send a code by SMS to the phone number on that account.</p>
                <div><label htmlFor="email" className={label}>Email address</label>
                  <input id="email" type="email" required autoFocus autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={input} /></div>
                {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                <button type="submit" disabled={busy} className={button}>{busy ? 'Sending...' : 'Send code'}</button>
              </form>
            )}

            {step === 'code' && (
              <form onSubmit={(e) => { e.preventDefault(); void reset(); }} className="space-y-4">
                <p className="text-sm text-gray-600 dark:text-gray-400">If <strong className="break-all">{email}</strong> has an active account with a phone number, a code is on its way. It works for 10 minutes.</p>
                <div><label htmlFor="code" className={label}>Code from the SMS</label>
                  <input id="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus maxLength={6} pattern="[0-9]{6}" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} className={`${input} text-center text-2xl tracking-[0.4em]`} /></div>
                <div><div className="flex items-center justify-between"><label htmlFor="password" className={label}>New password</label>
                    <button type="button" onClick={() => setShow(!show)} className="text-xs font-medium text-indigo-600 dark:text-indigo-400">{show ? 'Hide' : 'Show'}</button></div>
                  <input id="password" type={show ? 'text' : 'password'} required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">At least 8 characters.</p></div>
                {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
                <button type="submit" disabled={busy || code.length !== 6} className={button}>{busy ? 'Saving...' : 'Set new password'}</button>
                <div className="flex justify-between text-sm">
                  <button type="button" disabled={busy || wait > 0} onClick={() => void send()} className="font-medium text-indigo-600 disabled:text-gray-400 dark:text-indigo-400 dark:disabled:text-gray-500">{wait > 0 ? `New code in ${wait}s` : 'Send a new code'}</button>
                  <button type="button" onClick={() => { setError(''); setStep('email'); }} className="font-medium text-indigo-600 dark:text-indigo-400">Change email</button>
                </div>
                <p className="border-t border-gray-200 pt-3 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">No SMS after a few minutes? Your account may have no phone number, or an old one. Ask your school&apos;s administrator to correct it or to set a new password for you.</p>
              </form>
            )}

            {step === 'done' && (
              <div className="space-y-4">
                <p className="text-sm text-gray-600 dark:text-gray-400">Sign in with your new password. All devices that were signed in to this account have been signed out.</p>
                <Link href="/login" className={`${button} block text-center`}>Sign in</Link>
              </div>
            )}
            {step !== 'done' && <p className="mt-6 text-center text-sm"><Link href="/login" className="font-medium text-indigo-600 dark:text-indigo-400">Back to sign in</Link></p>}
          </div>
  );

  if (design) return <LoginShell design={design} page="other">{card}</LoginShell>;

  return (
    <SystemThemeWrapper>
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12 dark:bg-gray-900">
        <div className="w-full max-w-md">
          <div className="mb-6 flex justify-center"><BrandBadge size={56} className="!rounded-xl shadow-lg" /></div>
          {card}
        </div>
      </div>
    </SystemThemeWrapper>
  );
}

'use client';
/**
 * Pieces shared by the pages where money leaves the MarzPay account: Balance & Withdrawals, and Bills & Airtime.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, ShieldAlert, X } from 'lucide-react';

export const card = 'bg-slate-900 border border-slate-800 rounded-xl';
export const input = 'px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 text-sm outline-none focus:ring-2 focus:ring-indigo-500';
export const primary = 'inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm disabled:opacity-40';
export const plain = 'px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 text-xs hover:bg-slate-800 disabled:opacity-40';
export const ugx = (n: number | null | undefined) => (n == null ? '–' : `UGX ${n.toLocaleString('en-US')}`);
export const when = (d: string | null) => (d ? new Date(d).toLocaleString() : '');
export const digitsOnly = (s: string) => Number(s.replace(/[^\d]/g, '')) || 0;
export const newKey = () => (typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
export const TONE: Record<string, string> = { completed: 'text-emerald-400', pending: 'text-amber-300', initiated: 'text-amber-300', review: 'text-red-300' };

export async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(b.error || `The server answered ${r.status}`), { answered: true });
  return b;
}

export type Lookup<T> = { state: 'none' | 'checking' } | { state: 'found'; data: T } | { state: 'failed'; error: string };
/**
 * Asks whose account this is as soon as the details stop changing. The answer belongs to exactly these details: change
 * anything and it is gone until the question has been answered again.
 */
export function useLookup<T>(url: string, details: Record<string, unknown> | null, delay: number): [Lookup<T>, () => void] {
  const [turn, setTurn] = useState(0); const [got, setGot] = useState<{ key: string; answer: Lookup<T> } | null>(null);
  const key = details ? JSON.stringify([details, turn]) : '';
  useEffect(() => {
    if (!key) return;
    let on = true;
    const timer = setTimeout(() => {
      call<T>(url, JSON.parse(key)[0]).then((data): Lookup<T> => ({ state: 'found', data }), (e): Lookup<T> => ({ state: 'failed', error: e.message }))
        .then((answer) => { if (on) setGot({ key, answer }); });
    }, delay);
    return () => { on = false; clearTimeout(timer); };
  }, [url, key, delay]);
  return [!key ? { state: 'none' } : got?.key === key ? got.answer : { state: 'checking' }, () => setTurn((n) => n + 1)];
}

export function LookupLine<T>({ look, retry, asking, found }: { look: Lookup<T>; retry: () => void; asking: string; found: (data: T) => React.ReactNode }) {
  return (
    <div className="w-full text-sm" aria-live="polite">
      {look.state === 'checking' && <p className="flex items-center gap-2 text-slate-400"><Loader2 className="w-4 h-4 animate-spin" /> {asking}</p>}
      {look.state === 'found' && <p className="flex items-center gap-2 text-emerald-300"><CheckCircle2 className="w-4 h-4 shrink-0" /><span>{found(look.data)}</span></p>}
      {look.state === 'failed' && <p className="text-red-300">{look.error} <button type="button" onClick={retry} className="underline text-slate-200">Try again</button></p>}
    </div>
  );
}

/** What still has to be confirmed with the password, and an authenticator code when that is switched on. */
export interface Ask { title: string; lines: Array<[string, string]>; button: string; body: Record<string, unknown>; done: (r: any) => string }

export const Banner = ({ children }: { children: React.ReactNode }) => <div className="flex gap-2 text-sm text-amber-200 bg-amber-900/20 border border-amber-800/50 rounded-lg p-3"><ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" /><div>{children}</div></div>;

export function Confirm({ url, ask, askCode, onClose, onDone, onRefused }: { url: string; ask: Ask; askCode: boolean; onClose: () => void; onDone: (text: string) => void; onRefused: () => void }) {
  const [password, setPassword] = useState(''); const [code, setCode] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [busy, onClose]);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { onDone(ask.done(await call(url, { ...ask.body, password, code }))); } catch (x: any) {
      setErr(x.answered ? x.message : 'The connection dropped. Press the button again: the same request is never carried out twice.'); setCode(''); setBusy(false); onRefused();
    }
  };
  return (
    <div className="modal-overlay fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center sm:p-4">
      <form onSubmit={go} role="dialog" aria-modal="true" aria-label={ask.title} className="modal-panel w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-xl sm:rounded-xl border border-slate-700 bg-slate-900 p-5 space-y-4 text-sm">
        <div className="flex justify-between"><h2 className="text-slate-100 font-semibold">{ask.title}</h2><button type="button" aria-label="Close" disabled={busy} onClick={onClose} className="text-slate-400"><X className="w-5 h-5" /></button></div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{ask.lines.map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd className="text-slate-100">{v}</dd></React.Fragment>)}</dl>
        <label className="block text-xs text-slate-400">Your Control Center password<input type="password" autoComplete="current-password" className={`${input} block w-full mt-1`} value={password} onChange={(e) => setPassword(e.target.value)} autoFocus /></label>
        {askCode && <label className="block text-xs text-slate-400">Code from your authenticator app<input inputMode="numeric" autoComplete="one-time-code" maxLength={7} className={`${input} block w-full mt-1 tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} /></label>}
        {err && <p role="alert" className="text-red-300">{err}</p>}
        <button className={`${primary} w-full`} disabled={busy || !password || (askCode && code.replace(/\D/g, '').length !== 6)}>{busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Working…</> : ask.button}</button>
      </form>
    </div>
  );
}

/** The registered name of a phone number, and what to do when MarzPay cannot be asked: the name is typed and marked as not checked. */
export interface NumberOwner { accountName: string | null; unchecked: string | null }
export const phoneComplete = (s: string) => /^(\+?256|0)?[37]\d{8}$/.test(s.replace(/[\s-]/g, ''));
export function usePhoneOwner(phone: string) {
  const [typed, setTyped] = useState('');
  // MarzPay charges for each question, so it is asked only about a complete number.
  const [look, again] = useLookup<NumberOwner>('/api/control-center/wallet', phoneComplete(phone) ? { action: 'check_number', phone: phone.replace(/[\s-]/g, '') } : null, 700);
  const found = look.state === 'found' ? look.data : null;
  const name = found?.accountName ?? (found && typed.trim().length >= 2 ? typed.trim() : null);
  return { name, checked: !!found?.accountName, look, again, typed, setTyped };
}
export function PhoneOwnerLine({ o }: { o: ReturnType<typeof usePhoneOwner> }) {
  if (o.look.state !== 'found' || o.look.data.accountName) return <LookupLine look={o.look} retry={o.again} asking="Asking whose number this is…" found={(d) => <>Registered to <b className="text-slate-100">{d.accountName}</b></>} />;
  return (
    <div className="w-full text-sm space-y-2">
      <p className="text-amber-200">The name was not checked. {o.look.data.unchecked} <button type="button" onClick={o.again} className="underline text-slate-200">Try again</button></p>
      <label className="block text-xs text-slate-400">Owner&apos;s name<input className={`${input} block mt-1 w-64 max-w-full`} value={o.typed} onChange={(e) => o.setTyped(e.target.value)} /></label>
    </div>
  );
}
export const nameLine = (o: { name: string | null; checked: boolean }) => `${o.name}${o.checked ? '' : ' (not checked)'}`;

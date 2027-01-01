'use client';

/** Match old payments to fee items: look first, then match, and undo if needed. Super admin only. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Search, Undo2 } from 'lucide-react';
import { toast } from 'react-hot-toast';
import Swal from 'sweetalert2';
import { useCurrency } from '@/hooks/useCurrency';

interface Row {
  id: number; name: string; admission_no: string | null; class_name: string | null;
  received: number; counted: number; amount: number; credit: number;
  parts: { item: string; term: string | null; amount: number }[];
}
interface Check { id: number; name: string; class_name: string | null; received: number; counted: number; over: number }
interface Past { batch: string; at: string; who: string; learners: number; amount: number; undone: number }
interface Data { chunk: number; match: Row[]; creditOnly: number; check: Check[]; history: Past[] }

const PAGE = 100;
const card = 'rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800';
const learners = (n: number) => `${n} learner${n === 1 ? '' : 's'}`;

async function post(body: unknown) {
  const r = await fetch('/api/finance/match-payments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error(j?.error || 'No answer came back. Load the list again to see what is left.');
  return j;
}

export default function MatchPaymentsPage() {
  const { format } = useCurrency();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [q, setQ] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await fetch('/api/finance/match-payments', { cache: 'no-store' });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) { setError(j?.error || 'The payments could not be read.'); return; }
      setData(j);
    } catch { setError('Could not reach the server.'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.match ?? []).filter((r) => !t || `${r.name} ${r.admission_no ?? ''} ${r.class_name ?? ''}`.toLowerCase().includes(t));
  }, [data, q]);
  const chosen = useMemo(() => (data?.match ?? []).filter((r) => !off.has(r.id)), [data, off]);
  const total = chosen.reduce((n, r) => n + r.amount, 0);

  const set = (ids: number[], on: boolean) => setOff((old) => {
    const next = new Set(old);
    ids.forEach((id) => (on ? next.delete(id) : next.add(id)));
    return next;
  });

  const match = async () => {
    const ask = await Swal.fire({
      title: `Match ${learners(chosen.length)}?`,
      text: `${format(total)} already paid will be counted against their fees. No payment or receipt changes. You can undo this.`,
      showCancelButton: true, confirmButtonText: 'Match',
    });
    if (!ask.isConfirmed || !data) return;
    let batch: string | undefined;
    let done = 0, changed = 0;
    try {
      for (let i = 0; i < chosen.length; i += data.chunk) {
        setBusy(`Matching ${i} of ${chosen.length}…`);
        const r = await post({ action: 'apply', batch, learners: chosen.slice(i, i + data.chunk).map(({ id, amount }) => ({ id, amount })) });
        batch = r.batch; done += r.matched; changed += r.changed;
      }
      toast.success(`${learners(done)} matched.${changed ? ` ${changed} skipped because their fees or payments changed: check them again.` : ''}`);
    } catch (e: any) {
      toast.error(`${done ? `${learners(done)} matched. ` : ''}${e.message}`);
    } finally { setBusy(null); await load(); }
  };

  const undo = async (b: Past) => {
    const ask = await Swal.fire({
      title: 'Undo this match?',
      text: `The fees of ${learners(b.learners - b.undone)} go back to what they showed before.`,
      showCancelButton: true, confirmButtonText: 'Undo',
    });
    if (!ask.isConfirmed) return;
    let done = 0; const skip: number[] = [];
    try {
      for (;;) {
        setBusy('Undoing…');
        const r = await post({ action: 'undo', batch: b.batch, skip });
        done += r.undone; skip.push(...r.kept);
        if (!r.remaining) break;
      }
      if (skip.length) toast.error(`${learners(done)} undone. ${skip.length} left as they are, because their fee items have changed since.`);
      else toast.success(`${learners(done)} undone.`);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(null); await load(); }
  };

  const allOn = rows.length > 0 && rows.every((r) => !off.has(r.id));

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl">
      <header>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Match Old Payments</h1>
        <p className="mt-1 text-sm text-gray-600 dark:text-slate-300 max-w-3xl">
          Some older payments have a receipt but were not counted against the learner&apos;s fees, so the fees ledger shows a debt
          that was already paid. Check the list, untick anyone you are not sure about, then match.
        </p>
      </header>

      {error && <div role="alert" className={`${card} p-4 text-sm text-red-700 dark:text-red-300`}>{error} <button onClick={load} className="underline">Try again</button></div>}
      {!data && !error && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Checking every payment…</p>}

      {data && (data.match.length === 0 ? (
        <div className={`${card} p-6 text-sm text-gray-700 dark:text-slate-200`}>Nothing to match. Every payment is counted against the fees it can cover.</div>
      ) : (
        <section className={card}>
          <div className="flex flex-wrap items-center gap-3 p-4 border-b border-gray-200 dark:border-slate-700">
            <p className="text-sm text-gray-800 dark:text-slate-100 mr-auto"><strong>{format(total)}</strong> for {learners(chosen.length)} chosen of {data.match.length}</p>
            <label className="relative">
              <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-gray-400" />
              <input aria-label="Find a learner" value={q} onChange={(e) => { setQ(e.target.value); setShown(PAGE); }} placeholder="Name, number or class"
                className="pl-8 pr-3 py-2 text-sm rounded-lg border border-gray-300 dark:border-slate-600 bg-transparent" />
            </label>
            <button onClick={match} disabled={!!busy || !chosen.length}
              className="px-4 py-2 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-medium disabled:opacity-50">
              {busy ?? `Match ${learners(chosen.length)}`}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-gray-600 dark:text-slate-300">
                <tr>
                  <th className="p-3 w-10"><input type="checkbox" aria-label="Choose all shown" checked={allOn} onChange={(e) => set(rows.map((r) => r.id), e.target.checked)} /></th>
                  <th className="p-3">Learner</th><th className="p-3">Goes to</th>
                  <th className="p-3 text-right">Paid in all</th><th className="p-3 text-right">Counted now</th><th className="p-3 text-right">To match</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((r) => (
                  <tr key={r.id} className="border-t border-gray-100 dark:border-slate-700 align-top text-gray-800 dark:text-slate-100">
                    <td className="p-3"><input type="checkbox" aria-label={`Choose ${r.name}`} checked={!off.has(r.id)} onChange={(e) => set([r.id], e.target.checked)} /></td>
                    <td className="p-3"><div className="font-medium">{r.name}</div><div className="text-xs text-gray-500 dark:text-slate-400">{[r.class_name, r.admission_no].filter(Boolean).join(' · ')}</div></td>
                    <td className="p-3">
                      {r.parts.map((p, i) => <div key={i}>{p.item}{p.term ? ` (${p.term})` : ''}: {format(p.amount)}</div>)}
                      {r.credit > 0 && <div className="text-xs text-gray-500 dark:text-slate-400">{format(r.credit)} more stays as credit</div>}
                    </td>
                    <td className="p-3 text-right whitespace-nowrap">{format(r.received)}</td>
                    <td className="p-3 text-right whitespace-nowrap">{format(r.counted)}</td>
                    <td className="p-3 text-right whitespace-nowrap font-semibold">{format(r.amount)}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="p-6 text-center text-gray-500">No learner matches that search.</td></tr>}
              </tbody>
            </table>
          </div>
          {rows.length > shown && <button onClick={() => setShown(shown + PAGE)} className="w-full p-3 text-sm underline">Show more ({rows.length - shown} left)</button>}
        </section>
      ))}

      {data && data.creditOnly > 0 && <p className="text-sm text-gray-600 dark:text-slate-300">{learners(data.creditOnly)} paid more than all their fees. That money stays as credit.</p>}

      {data && data.check.length > 0 && (
        <details className={`${card} p-4 text-sm text-gray-800 dark:text-slate-100`}>
          <summary className="cursor-pointer font-medium">{learners(data.check.length)} to check by hand</summary>
          <p className="my-2 text-gray-600 dark:text-slate-300">Their fees show more paid than the payments recorded. The amount may have been typed in or imported. Nothing is changed for them.</p>
          <ul className="space-y-1">
            {data.check.slice(0, 200).map((c) => <li key={c.id}>{c.name}{c.class_name ? ` (${c.class_name})` : ''}: fees show {format(c.counted)}, payments {format(c.received)}</li>)}
          </ul>
          {data.check.length > 200 && <p className="mt-2">And {data.check.length - 200} more.</p>}
        </details>
      )}

      {data && data.history.length > 0 && (
        <section className={`${card} p-4 text-sm text-gray-800 dark:text-slate-100`}>
          <h2 className="font-semibold mb-2">Past matches</h2>
          <ul className="divide-y divide-gray-100 dark:divide-slate-700">
            {data.history.map((b) => (
              <li key={b.batch} className="py-2 flex flex-wrap items-center gap-3">
                <span className="mr-auto">{new Date(b.at).toLocaleString()} · {learners(b.learners)} · {format(b.amount)}{b.who ? ` · ${b.who}` : ''}</span>
                {b.undone >= b.learners ? <span className="text-gray-500">Undone</span> : (
                  <button onClick={() => undo(b)} disabled={!!busy} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-slate-600 disabled:opacity-50">
                    <Undo2 className="w-4 h-4" /> Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

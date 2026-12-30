'use client';

/**
 * Control Center → Devices → Licences: what the subscription rule says about every machine, the switch that puts the rule
 * into force, the fee for a machine beyond the plan, and scans kept for stopped machines.
 */
import React, { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';

interface Row {
  sn: string; name: string | null; schoolId: number | null; school: string | null; lastSeen: string | null; state: 'active' | 'pending' | 'blocked'; reason: string | null; blockReason: string | null;
  allowedUntil: string | null; feePaidUntil: string | null; limit: number | null; held: { scans: number; since: string } | null;
}
interface Data { ruleOn: boolean; feeUgx: number | null; superAdmin: boolean; machines: Row[] }

const URL = '/api/control-center/machines';
const fetcher = async (u: string) => { const r = await fetch(u, { cache: 'no-store' }); const b = await r.json().catch(() => ({})); if (!r.ok) throw new Error(b.error || `The server answered ${r.status}`); return b as Data; };
const plain = 'px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 text-xs hover:bg-slate-800 disabled:opacity-40';
const LABEL = { active: 'Active', pending: 'Payment needed', blocked: 'Stopped' };
const TONE = { active: 'text-emerald-400', pending: 'text-amber-300', blocked: 'text-red-300' };
const WHY: Record<string, (r: Row) => string> = {
  expired: () => "The school's subscription has expired", fee: (r) => `Beyond the plan's ${r.limit} machine${r.limit === 1 ? '' : 's'}, fee not paid`, unlinked: () => 'Not linked to a school',
  suspended: (r) => `Blocked by Xhenvolt${r.blockReason ? `: ${r.blockReason}` : ''}`, released: () => 'Released, waiting for its next school', retired: () => 'Retired', allowed: (r) => `Allowed until ${r.allowedUntil}`,
};
/** Stopped by the rule, not by a person: these are the machines the switch acts on. */
const byRule = (r: Row) => r.reason === 'expired' || r.reason === 'fee' || r.reason === 'unlinked';
const VIEWS: Array<[string, string, (r: Row) => boolean]> = [
  ['rule', 'Stopped by the rule', byRule], ['blocked', 'Blocked by Xhenvolt', (r) => r.reason === 'suspended'], ['kept', 'Scans kept', (r) => !!r.held], ['active', 'Active', (r) => r.state === 'active'], ['all', 'All', () => true],
];

export default function MachineLicences() {
  const { data, error, isLoading, mutate } = useSWR<Data>(URL, fetcher);
  const [view, setView] = useState('rule'); const [busy, setBusy] = useState(false); const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null); const [fee, setFee] = useState<string | null>(null);
  const run = async (body: Record<string, unknown>, done: (r: any) => string, url = URL) => {
    setBusy(true); setNote(null);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
      setNote(r.ok ? { ok: true, text: done(j) } : { ok: false, text: j.error || 'Could not save. Try again.' });
    } catch { setNote({ ok: false, text: 'The connection dropped. Try again.' }); } finally { setBusy(false); void mutate(); }
  };
  if (isLoading) return <p className="text-slate-400 text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>;
  if (error || !data) return <p role="alert" className="text-red-300 text-sm">{(error as Error)?.message ?? 'Could not load the machines'}</p>;
  const stops = data.machines.filter(byRule); const schools = new Set(stops.filter((m) => m.schoolId).map((m) => m.schoolId)).size;
  const match = VIEWS.find((v) => v[0] === view)![2]; const rows = data.machines.filter(match);

  const flip = () => {
    if (data.ruleOn) return void run({ action: 'rule', on: false }, () => 'The rule is off. Machines work whatever the subscription says.');
    if (!confirm(`${stops.length} machine(s) in ${schools} school(s) will stop counting scans now. Their scans are kept and can be brought back. Continue?`)) return;
    void run({ action: 'rule', on: true }, () => 'The rule is on. All servers follow it within half a minute.');
  };
  const block = (m: Row) => { const reason = prompt(`Block ${m.sn}? The school will see this reason:`); if (reason != null) void run({ sn: m.sn, action: 'suspend', reason }, () => `${m.sn} is blocked.`, '/api/control-center/devices'); };
  const allow = (m: Row) => { const d = prompt(`Let ${m.sn} work for how many days, whatever the subscription says? (1 to 365)`, '7'); if (d != null) void run({ action: 'allow', sn: m.sn, days: Number(d) }, (r) => `${m.sn} is allowed until ${r.until}.`); };

  return (
    <div className="space-y-4">
      <section className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
        <div className="p-4 flex items-center justify-between gap-4">
          <div><div className="text-sm text-slate-100">Machines follow the subscription</div><div className="text-xs text-slate-500">Machines of expired schools, beyond the plan without a paid fee, or linked to no school stop counting scans. {data.ruleOn ? 'Stopped' : 'It would stop'} now: {stops.length} machine(s) in {schools} school(s).</div></div>
          <button role="switch" aria-checked={data.ruleOn} aria-label="Machines follow the subscription" disabled={busy || !data.superAdmin} onClick={flip} className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors disabled:opacity-50 ${data.ruleOn ? 'bg-emerald-600' : 'bg-slate-700'}`}><span className={`block w-5 h-5 rounded-full bg-white transition-transform ${data.ruleOn ? 'translate-x-5' : ''}`} /></button>
        </div>
        <form className="p-4 flex flex-wrap items-end justify-between gap-3" onSubmit={(e) => { e.preventDefault(); const n = (fee ?? '').replace(/[^\d]/g, ''); void run({ action: 'fee', amount: n ? Number(n) : null }, (r) => (r.feeUgx ? `The machine fee is now UGX ${r.feeUgx.toLocaleString('en-US')}.` : 'The machine fee is no longer sold online.')).then(() => setFee(null)); }}>
          <div className="max-w-xl"><div className="text-sm text-slate-100">Fee for one machine beyond the plan</div><div className="text-xs text-slate-500">Paid by the school with mobile money. It lasts until the school&apos;s current subscription ends. {data.feeUgx ? '' : 'No fee is set, so schools are told to contact Xhenvolt.'}</div></div>
          <div className="flex items-end gap-2">
            <label className="text-xs text-slate-400">UGX<input inputMode="numeric" disabled={!data.superAdmin} value={fee ?? (data.feeUgx?.toLocaleString('en-US') ?? '')} onChange={(e) => setFee(e.target.value)} className="block mt-1 w-36 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-slate-100 text-sm" /></label>
            <button className={plain} disabled={busy || fee === null || !data.superAdmin}>Save</button>
          </div>
        </form>
      </section>
      {note && <p role="status" className={`text-sm ${note.ok ? 'text-emerald-300' : 'text-red-300'}`}>{note.text}</p>}
      <div className="flex flex-wrap gap-2">
        {VIEWS.map(([id, label, f]) => <button key={id} onClick={() => setView(id)} aria-pressed={view === id} className={`px-3 py-1.5 rounded-lg text-xs border ${view === id ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-700 text-slate-300 hover:bg-slate-800'}`}>{label} ({data.machines.filter(f).length})</button>)}
      </div>
      {rows.length === 0 ? <p className="text-sm text-slate-500 py-6">No machines here.</p> : (
        <ul className="bg-slate-900 border border-slate-800 rounded-xl divide-y divide-slate-800">
          {rows.map((m) => (
            <li key={m.sn} className="px-4 py-3 text-sm flex flex-wrap justify-between gap-3">
              <div className="min-w-0">
                <div className="text-slate-100"><span className="font-mono">{m.sn}</span>{m.name && ` · ${m.name}`}</div>
                <div className="text-xs text-slate-500">{m.schoolId ? <Link href={`/control/schools/${m.schoolId}`} className="hover:underline">{m.school ?? `School ${m.schoolId}`}</Link> : 'No school'} · {m.lastSeen ? `last connected ${new Date(m.lastSeen).toLocaleString()}` : 'never connected'}</div>
                {m.held && <div className="text-xs text-amber-300">{m.held.scans.toLocaleString('en-US')} scan(s) kept since {new Date(m.held.since).toLocaleDateString()}, not counted</div>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-right"><div className={`text-xs ${byRule(m) && !data.ruleOn ? 'text-slate-300' : TONE[m.state]}`}>{byRule(m) && !data.ruleOn ? 'Works while the rule is off' : LABEL[m.state]}</div>{m.reason && <div className="text-xs text-slate-400">{WHY[m.reason]?.(m) ?? m.reason}</div>}</div>
                {data.superAdmin && m.held && (m.state === 'active' || (byRule(m) && m.schoolId && !data.ruleOn)) && <button className={plain} disabled={busy} onClick={() => run({ action: 'recover', sn: m.sn }, (r) => `${r.scans} scan(s) brought back for ${r.people} person-day(s).${r.failed ? ` ${r.failed} upload(s) failed.` : ''}${r.left ? ` ${r.left} upload(s) left: press again.` : ''} No messages were sent.`)}>Bring back scans</button>}
                {data.superAdmin && (m.reason === 'expired' || m.reason === 'fee') && <button className={plain} disabled={busy} onClick={() => allow(m)}>Allow for some days</button>}
                {data.superAdmin && m.allowedUntil && m.reason === 'allowed' && <button className={plain} disabled={busy} onClick={() => run({ action: 'allow', sn: m.sn, days: 0 }, () => `${m.sn} follows the rule again.`)}>End allowance</button>}
                {m.reason === 'suspended' ? <button className={plain} disabled={busy} onClick={() => run({ sn: m.sn, action: 'activate' }, () => `${m.sn} is unblocked.`, '/api/control-center/devices')}>Unblock</button>
                  : m.schoolId && m.reason !== 'released' && <button className={plain} disabled={busy} onClick={() => block(m)}>Block</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

'use client';

/** Which pages and APIs schools on one plan may open: by feature, and route by route. */
import React, { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { AlertTriangle, ArrowLeft, Ban, ChevronRight, Loader2, Save, Search } from 'lucide-react';
import { useControlAccess } from '@/components/control/ControlAccess';
import { routeMatches } from '@/lib/modules/route-match';

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json());
interface Route { path: string; methods?: string[]; feature: string | null; open: boolean }
interface Data {
  success?: boolean; error?: string; routes: Route[];
  plan: { code: string; name: string; features: string[]; enforce: boolean; blocked_routes: string[] };
  features: Array<{ code: string; label: string; description: string }>;
  schools: Array<{ id: number; name: string; off: string[] }>;
}

export default function PlanRoutesPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const url = `/api/control-center/plans/${encodeURIComponent(code)}/access`;
  const { data, mutate } = useSWR<Data>(url, fetcher, { revalidateOnFocus: false });
  const canEdit = useControlAccess().can('plans.edit');
  const [features, setFeatures] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [enforce, setEnforce] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!data?.plan) return;
    setFeatures(data.plan.features); setBlocked(data.plan.blocked_routes); setEnforce(data.plan.enforce);
  }, [data]);

  const groups = useMemo(() => {
    const find = q.trim().toLowerCase();
    const by = new Map<string, Route[]>();
    for (const r of data?.routes ?? []) {
      if (find && !r.path.toLowerCase().includes(find)) continue;
      const key = r.feature ?? (r.open ? ' open' : '/' + (r.path.split('/')[r.path.startsWith('/api/') ? 2 : 1] ?? ''));
      by.set(key, [...(by.get(key) ?? []), r]);
    }
    return by;
  }, [data, q]);

  if (!data) return <div className="py-12 text-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-400 inline" /></div>;
  if (!data.success) return <p role="alert" className="text-sm text-rose-300">{data.error || 'Could not load this plan.'}</p>;

  const flip = (list: string[], set: (v: string[]) => void, v: string) => { setMessage(null); set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]); };
  const label = (c: string) => data.features.find((f) => f.code === c)?.label ?? c;
  const left = data.features.filter((f) => !features.includes(f.code)).map((f) => f.code);
  // Real change only: a feature already switched off for a school is not lost again.
  const losing = enforce ? data.schools.map((s) => ({ ...s, lost: left.filter((c) => !s.off.includes(c)) })).filter((s) => s.lost.length) : [];
  const newlyEnforced = enforce && (!data.plan.enforce || data.plan.features.some((f) => !features.includes(f)));
  const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
  const dirty = enforce !== data.plan.enforce || !same(features, data.plan.features) || !same(blocked, data.plan.blocked_routes);

  const save = async () => {
    if (newlyEnforced && losing.length && !window.confirm(`${losing.length} school(s) will lose: ${[...new Set(losing.flatMap((s) => s.lost))].map(label).join(', ')}.\n\nTheir data is kept. Save?`)) return;
    setBusy(true); setMessage(null);
    try {
      const r = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ features, enforce, blocked_routes: blocked }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error);
      await mutate();
      setMessage({ ok: true, text: 'Saved. Schools on this plan feel it within about 20 seconds.' });
    } catch (e) { setMessage({ ok: false, text: (e instanceof Error && e.message) || 'Could not save' }); } finally { setBusy(false); }
  };

  const row = (r: Route) => {
    const parent = blocked.find((b) => b !== r.path && routeMatches(b, r.path));
    const own = blocked.includes(r.path);
    return (
      <li key={r.path} className="flex items-center gap-2 py-1 text-xs">
        <span className={`w-9 flex-shrink-0 text-[10px] font-semibold ${r.methods ? 'text-sky-300' : 'text-emerald-300'}`}>{r.methods ? 'API' : 'Page'}</span>
        <code className={`min-w-0 flex-1 break-all ${own || parent ? 'text-rose-300 line-through' : 'text-slate-200'}`}>{r.path}</code>
        {r.methods && <span className="hidden sm:inline text-[10px] text-slate-500">{r.methods.join(' ')}</span>}
        {r.open ? <span className="text-[10px] text-slate-500">always open</span>
          : parent ? <span className="text-[10px] text-rose-300">blocked by {parent}</span>
          : <button type="button" disabled={!canEdit} aria-pressed={own} onClick={() => flip(blocked, setBlocked, r.path)}
              className={`rounded px-2 py-1 text-[11px] font-semibold disabled:opacity-50 ${own ? 'bg-rose-700 text-white hover:bg-rose-600' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}>{own ? 'Blocked' : 'Block'}</button>}
      </li>
    );
  };
  const section = (key: string, title: string, routes: Route[], extra?: React.ReactNode, hint?: string) => (
    <details key={key} open={!!q.trim() || undefined} className="group rounded-xl border border-slate-800 bg-slate-900">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3">
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-slate-500 transition-transform group-open:rotate-90" />
        <span className="min-w-0 flex-1"><span className="text-sm font-semibold text-slate-100">{title}</span>{hint && <span className="ms-2 text-[11px] text-slate-500">{hint}</span>}</span>
        <span className="text-[11px] text-slate-400">{routes.filter((r) => !r.methods).length} pages, {routes.filter((r) => r.methods).length} APIs</span>
        {extra}
      </summary>
      <ul className="border-t border-slate-800 px-4 py-2">{[...routes].sort((a, b) => Number(!!a.methods) - Number(!!b.methods)).map(row)}</ul>
    </details>
  );
  const others = [...groups.keys()].filter((k) => k.startsWith('/')).sort();

  return (
    <div className="space-y-4 pb-24">
      <div>
        <Link href="/control/plans" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"><ArrowLeft className="h-3.5 w-3.5" /> Plans</Link>
        <h1 className="text-xl font-bold text-slate-100">{data.plan.name}: features and routes</h1>
        <p className="text-sm text-slate-400">What schools on this plan can open. Schools on it: {data.schools.length}.</p>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <input type="checkbox" checked={enforce} disabled={!canEdit} onChange={(e) => { setMessage(null); setEnforce(e.target.checked); }} className="mt-0.5 h-4 w-4" />
        <span><span className="block text-sm font-semibold text-slate-100">Allow only the ticked features</span>
          <span className="block text-xs text-slate-400">Off: the ticks below only describe the plan, and schools can open everything not blocked elsewhere. On: unticked features are closed.</span></span>
      </label>

      {losing.length > 0 && (
        <div className="rounded-xl border border-amber-700 bg-amber-500/10 p-4 text-xs text-amber-100">
          <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><AlertTriangle className="h-4 w-4" /> Closed for schools on this plan</p>
          <ul className="space-y-0.5">{losing.map((s) => <li key={s.id}><Link href={`/control/schools/${s.id}`} className="font-semibold underline">{s.name}</Link>: {s.lost.map(label).join(', ')}</li>)}</ul>
        </div>
      )}

      <div className="relative"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a route" placeholder="Find a route, e.g. fees" className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pe-3 ps-9 text-sm text-slate-100 outline-none focus:border-indigo-500" /></div>
      <p className="text-xs text-slate-400">Blocking a route also blocks everything below it. A page and its API are separate, so block both to close the data as well.</p>

      <h2 className="text-sm font-semibold text-slate-300">Features</h2>
      <div className="space-y-2">
        {data.features.filter((f) => !q.trim() || groups.has(f.code)).map((f) => section(f.code, f.label, groups.get(f.code) ?? [],
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-200" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" checked={features.includes(f.code)} disabled={!canEdit} onChange={() => flip(features, setFeatures, f.code)} className="h-4 w-4" /> In plan
          </label>, f.description))}
      </div>
      {others.length > 0 && <h2 className="text-sm font-semibold text-slate-300">Not part of a feature</h2>}
      <div className="space-y-2">{others.map((k) => section(k, k.slice(1) || 'home', groups.get(k)!))}</div>
      {groups.has(' open') && <div>{section(' open', 'Always open', groups.get(' open')!, undefined, 'Signing in, the dashboard and basics. These cannot be blocked.')}</div>}
      {groups.size === 0 && <p className="text-sm text-slate-400">No route matches.</p>}

      {(dirty || message) && (
        <div className="sticky bottom-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-xl">
          {dirty && canEdit && <button type="button" onClick={save} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</button>}
          <span className="flex items-center gap-1.5 text-xs text-slate-300"><Ban className="h-3.5 w-3.5" /> Routes blocked: {blocked.length}</span>
          {message && <span role="status" className={`text-xs ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</span>}
        </div>
      )}
    </div>
  );
}

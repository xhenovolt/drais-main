'use client';

/** Which ready-made themes schools on one plan may choose in Settings → School Theme. */
import React, { use, useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { ArrowLeft, Loader2, Save } from 'lucide-react';
import { useControlAccess } from '@/components/control/ControlAccess';
import { CUSTOM, DEFAULT_THEME, SCHOOL_THEMES } from '@/lib/theme/school-themes';

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json());
interface Data { success?: boolean; error?: string; plan: { code: string; name: string; themes: string[] | null }; schools: Array<{ id: number; name: string; theme: string }> }
const ALL = [...SCHOOL_THEMES.map((t) => t.id), CUSTOM];
const GROUPS = [...new Set(SCHOOL_THEMES.map((t) => t.group))];
const nameOf = (id: string) => SCHOOL_THEMES.find((t) => t.id === id)?.name ?? 'Own colours';

export default function PlanThemesPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const url = `/api/control-center/plans/${encodeURIComponent(code)}/themes`;
  const { data, mutate } = useSWR<Data>(url, fetcher, { revalidateOnFocus: false });
  const canEdit = useControlAccess().can('plans.edit');
  const [limit, setLimit] = useState(false);
  const [picked, setPicked] = useState<string[]>(ALL);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => { if (data?.plan) { setLimit(!!data.plan.themes); setPicked(data.plan.themes ?? ALL); } }, [data]);

  if (!data) return <div className="py-12 text-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-400 inline" /></div>;
  if (!data.success) return <p role="alert" className="text-sm text-rose-300">{data.error || 'Could not load this plan.'}</p>;

  const key = (v: string[] | null) => (v ? [...v].sort().join() : 'all');
  const next = limit ? picked : null;
  const dirty = key(next) !== key(data.plan.themes);
  const flip = (ids: string[], on: boolean) => { setMessage(null); setPicked((p) => (on ? [...new Set([...p, ...ids])] : p.filter((x) => !ids.includes(x) || x === DEFAULT_THEME))); };
  const keeping = limit ? data.schools.filter((s) => !picked.includes(s.theme)) : [];

  const save = async () => {
    setBusy(true); setMessage(null);
    try {
      const r = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ themes: next }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error);
      await mutate();
      setMessage({ ok: true, text: 'Saved. Schools on this plan see it the next time they open School Theme.' });
    } catch (e) { setMessage({ ok: false, text: (e instanceof Error && e.message) || 'Could not save' }); } finally { setBusy(false); }
  };

  const tile = (id: string, name: string, colours?: string[], hint?: string) => (
    <label key={id} className={`flex items-center gap-3 rounded-lg border p-3 ${picked.includes(id) ? 'border-indigo-500 bg-slate-900' : 'border-slate-800 bg-slate-900 opacity-70'} ${canEdit && id !== DEFAULT_THEME ? 'cursor-pointer' : ''}`}>
      <input type="checkbox" checked={picked.includes(id)} disabled={!canEdit || id === DEFAULT_THEME} onChange={(e) => flip([id], e.target.checked)} className="h-4 w-4 flex-shrink-0" />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-slate-100">{name}</span>{hint && <span className="block text-[11px] text-slate-400">{hint}</span>}</span>
      {colours && <span className="flex flex-shrink-0 overflow-hidden rounded-md">{colours.map((c) => <span key={c} className="h-6 w-5" style={{ background: c }} />)}</span>}
    </label>
  );

  return (
    <div className="space-y-4 pb-24">
      <div>
        <Link href="/control/plans" className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"><ArrowLeft className="h-3.5 w-3.5" /> Plans</Link>
        <h1 className="text-xl font-bold text-slate-100">{data.plan.name}: themes</h1>
        <p className="text-sm text-slate-400">What schools on this plan can choose in Settings, School Theme. Schools on it: {data.schools.length}.</p>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <input type="checkbox" checked={limit} disabled={!canEdit} onChange={(e) => { setMessage(null); setLimit(e.target.checked); }} className="mt-0.5 h-4 w-4" />
        <span><span className="block text-sm font-semibold text-slate-100">Allow only the ticked themes</span>
          <span className="block text-xs text-slate-400">Off: every theme, including new ones added later, and the school&apos;s own colours. A school keeps the theme it already uses until it changes it.</span></span>
      </label>

      {limit && GROUPS.map((g) => {
        const list = SCHOOL_THEMES.filter((t) => t.group === g); const ids = list.map((t) => t.id); const all = ids.every((i) => picked.includes(i));
        return (
          <section key={g} className="space-y-2">
            <div className="flex items-center gap-3"><h2 className="text-sm font-semibold text-slate-300">{g}</h2>
              {canEdit && <button type="button" onClick={() => flip(ids, !all)} className="text-xs text-indigo-400 hover:underline">{all ? 'Untick all' : 'Tick all'}</button>}</div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{list.map((t) => tile(t.id, t.name, [t.primary, t.secondary, t.accent], t.id === DEFAULT_THEME ? 'Always included' : undefined))}</div>
          </section>
        );
      })}
      {limit && <section className="space-y-2"><h2 className="text-sm font-semibold text-slate-300">Own colours</h2>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{tile(CUSTOM, 'Own colours', undefined, 'The school picks any three colours itself')}</div></section>}

      {keeping.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs text-slate-300">
          <p className="mb-1 text-sm font-semibold text-slate-100">Schools using a theme that is not ticked</p>
          <p className="mb-2 text-slate-400">They keep it until they choose another.</p>
          <ul className="space-y-0.5">{keeping.map((s) => <li key={s.id}><Link href={`/control/schools/${s.id}`} className="font-semibold underline">{s.name}</Link>: {nameOf(s.theme)}</li>)}</ul>
        </div>
      )}

      {(dirty || message) && (
        <div className="sticky bottom-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-xl">
          {dirty && canEdit && <button type="button" onClick={save} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</button>}
          {limit && <span className="text-xs text-slate-300">Ticked: {picked.length} of {ALL.length}</span>}
          {message && <span role="status" className={`text-xs ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</span>}
        </div>
      )}
    </div>
  );
}

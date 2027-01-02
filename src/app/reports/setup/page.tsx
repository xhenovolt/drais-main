'use client';
/**
 * Report setup: which learners follow which rules, and what their report shows.
 * Nothing here changes a report that was already made.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowDown, ArrowUp, BookOpen, Check as Tick, Copy, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { newProfile, profileFor, type ReportProfile, type ReportSetup, type ScaleBand } from '@/lib/reports/report-setup';

interface Named { id: number; name: string }
interface Lists {
  classes: (Named & { programId: number | null; curriculumId: number | null })[]; streams: (Named & { classId: number })[]; programs: Named[]; exams: Named[];
  subjects: (Named & { code: string | null; type: string | null })[]; designs: Named[]; scales: (Named & { code: string; bands: ScaleBand[] })[];
}
interface Preset { key: string; name: string; summary: string; confirm: string[] }

const box = 'rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800';
const input = 'w-full rounded-lg border border-gray-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-gray-900 dark:text-gray-100';
const quiet = 'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 dark:border-slate-600 px-3 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-700 disabled:opacity-40';

function Part({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return <section className="py-5 border-t border-gray-100 dark:border-slate-700 first:border-0 first:pt-0"><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>{hint && <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 mb-2 max-w-prose">{hint}</p>}<div className="mt-2 space-y-3">{children}</div></section>;
}
function Ask({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-xs font-medium text-gray-600 dark:text-gray-300">{label}<div className="mt-1 font-normal">{children}</div></label>;
}
function On({ label, value, onChange, off }: { label: string; value: boolean; onChange: (v: boolean) => void; off?: boolean }) {
  return <label className="flex items-start gap-2 text-sm text-gray-800 dark:text-gray-200"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={value} disabled={off} onChange={e => onChange(e.target.checked)} />{label}</label>;
}
/** Tick any number from a list. Nothing ticked = everyone. */
function Ticks({ label, all, items, value, onChange }: { label: string; all: string; items: { id: number | string; name: string }[]; value: (number | string)[]; onChange: (v: any[]) => void }) {
  const [find, setFind] = useState('');
  const shown = items.filter(i => i.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <fieldset>
      <legend className="text-xs font-medium text-gray-600 dark:text-gray-300">{label} <span className="font-normal text-gray-400">{value.length ? `${value.length} chosen` : all}</span></legend>
      {items.length > 14 && <input aria-label={`Find in ${label}`} className={`${input} mt-1 max-w-xs`} placeholder="Find" value={find} onChange={e => setFind(e.target.value)} />}
      <div className="mt-1.5 flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
        {shown.map(i => {
          const on = value.includes(i.id);
          return <button key={i.id} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(v => v !== i.id) : [...value, i.id])}
            className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs ${on ? 'border-transparent bg-gray-900 text-white dark:bg-white dark:text-gray-900' : 'border-gray-300 dark:border-slate-600 text-gray-700 dark:text-gray-200'}`}>{on && <Tick size={12} />}{i.name}</button>;
        })}
        {!items.length && <span className="text-xs text-gray-400">None in this school yet</span>}
      </div>
    </fieldset>
  );
}

export default function ReportSetupPage() {
  const [data, setData] = useState<{ lists: Lists; presets: Preset[]; canEdit: boolean } | null>(null);
  const [setup, setSetup] = useState<ReportSetup | null>(null);
  const [saved, setSaved] = useState('');
  const [pick, setPick] = useState<string | null>(null);
  const [adding, setAdding] = useState<Preset | null>(null);
  const [gallery, setGallery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ bad?: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/reports/setup'); const j = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg({ bad: true, text: j.error || 'The report setup could not be read.' }); return; }
    setData(j); setSetup(j.setup); setSaved(JSON.stringify(j.setup)); setPick(p => p ?? j.setup.profiles[0]?.id ?? null);
    if (!j.setup.profiles.length) setGallery(true);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const dirty = !!setup && JSON.stringify(setup) !== saved;
  useEffect(() => {
    if (!dirty) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stay); return () => window.removeEventListener('beforeunload', stay);
  }, [dirty]);

  async function save() {
    if (!setup) return;
    setBusy(true); setMsg(null);
    const r = await fetch('/api/reports/setup', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ setup }) }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { setMsg({ bad: true, text: j?.error || 'Not saved. Check your connection and try again.' }); return; }
    setSetup(j.setup); setSaved(JSON.stringify(j.setup)); setMsg({ text: 'Saved. Reports you make from now on follow it.' });
  }

  if (!data || !setup) return <div className="p-8 text-sm text-gray-500 flex items-center gap-2">{msg ? <span className="text-red-600">{msg.text}</span> : <><Loader2 className="animate-spin" size={16} /> Loading</>}</div>;
  const { lists, presets, canEdit } = data;
  const p = setup.profiles.find(x => x.id === pick) ?? null;
  const change = (over: Partial<ReportProfile>) => setSetup({ ...setup, profiles: setup.profiles.map(x => (x.id === pick ? { ...x, ...over } : x)) });
  const move = (by: number) => { const l = [...setup.profiles], i = l.findIndex(x => x.id === pick), j = i + by; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; setSetup({ ...setup, profiles: l }); };

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 pb-28">
      <header className="flex flex-wrap items-end gap-3 justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Report setup</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400 max-w-prose mt-1">Give each part of your school its own subjects, grades and report. Learners no profile fits keep the report they have today. Reports already made never change; make a report again to use new rules.</p>
        </div>
        {canEdit && <button className={quiet} onClick={() => setGallery(g => !g)}><Plus size={15} /> Add a profile</button>}
      </header>
      {!canEdit && <p className="mb-4 text-sm text-gray-600 dark:text-gray-300">You can look at this setup. Changing it needs the right “cafe.manage”.</p>}

      {gallery && canEdit && (
        <div className={`${box} p-4 mb-5`}>
          <div className="flex justify-between items-center mb-3"><h2 className="font-semibold text-gray-900 dark:text-white">Start from a ready setup</h2><button aria-label="Close" onClick={() => setGallery(false)} className="p-2 text-gray-500"><X size={16} /></button></div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {presets.map(x => <button key={x.key} onClick={() => setAdding(x)} className="text-left rounded-lg border border-gray-200 dark:border-slate-600 p-3 hover:border-gray-500"><div className="text-sm font-semibold text-gray-900 dark:text-white">{x.name}</div><div className="text-xs text-gray-600 dark:text-gray-400 mt-1">{x.summary}</div></button>)}
            <button onClick={() => { const n = newProfile({ id: `p${Date.now().toString(36)}`, name: 'New profile', active: false }); setSetup({ ...setup, profiles: [...setup.profiles, n] }); setPick(n.id); setGallery(false); }} className="text-left rounded-lg border border-dashed border-gray-300 dark:border-slate-600 p-3"><div className="text-sm font-semibold text-gray-900 dark:text-white">Empty profile</div><div className="text-xs text-gray-600 dark:text-gray-400 mt-1">Set every rule yourself.</div></button>
          </div>
        </div>
      )}
      {adding && <AddPreset preset={adding} exams={lists.exams} warn={dirty} onClose={() => setAdding(null)} onDone={async id => { setAdding(null); setGallery(false); setPick(id); await load(); setMsg({ text: 'Added, and still switched off. Look through it, then switch it on.' }); }} />}
      {msg && <div role="status" className={`mb-4 rounded-lg px-3 py-2 text-sm ${msg.bad ? 'bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200' : 'bg-green-50 text-green-800 dark:bg-green-950 dark:text-green-200'}`}>{msg.text}</div>}

      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-4">
          {setup.profiles.length > 0 && <div className={`${box} p-2`}>
            {setup.profiles.map(x => <button key={x.id} onClick={() => setPick(x.id)} className={`w-full text-left rounded-lg px-3 py-2.5 text-sm flex items-center gap-2 ${x.id === pick ? 'bg-gray-100 dark:bg-slate-700' : ''}`}><span className={`h-2 w-2 rounded-full flex-none ${x.active ? 'bg-green-600' : 'bg-gray-300 dark:bg-slate-500'}`} /><span className="flex-1 min-w-0 truncate text-gray-900 dark:text-gray-100">{x.name}</span>{!x.active && <span className="text-xs text-gray-500">off</span>}</button>)}
          </div>}
          <div className={`${box} p-4 space-y-2`}>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">Kept with each report</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400">Copied from your own records on the day the report is made, so a design can print them.</p>
            <On off={!canEdit} label="Fees charged, paid and owed" value={setup.extras.fees} onChange={fees => setSetup({ ...setup, extras: { ...setup.extras, fees } })} />
            <On off={!canEdit} label="Days present and absent" value={setup.extras.attendance} onChange={attendance => setSetup({ ...setup, extras: { ...setup.extras, attendance } })} />
          </div>
          <WhoGetsWhat setup={setup} lists={lists} />
        </aside>
        <main className={`${box} p-5 min-w-0`}>
          {p ? <fieldset disabled={!canEdit} className="min-w-0"><Editor key={p.id} p={p} lists={lists} change={change} /></fieldset>
            : <p className="text-sm text-gray-600 dark:text-gray-300">No profiles yet, so every report comes out the way DRAIS has always made it. Add a profile for a part of the school that works differently.</p>}
          {p && canEdit && <div className="flex flex-wrap gap-2 pt-5 border-t border-gray-100 dark:border-slate-700">
            <button className={quiet} onClick={() => move(-1)}><ArrowUp size={14} /> Up</button><button className={quiet} onClick={() => move(1)}><ArrowDown size={14} /> Down</button>
            <button className={quiet} onClick={() => { const n = { ...structuredClone(p), id: `p${Date.now().toString(36)}`, name: `${p.name} (copy)`, active: false }; setSetup({ ...setup, profiles: [...setup.profiles, n] }); setPick(n.id); }}><Copy size={14} /> Copy</button>
            <button className={`${quiet} text-red-700 dark:text-red-400`} onClick={() => { if (!confirm(`Remove “${p.name}”? Reports already made keep its rules. Its grading scale and design stay.`)) return; const l = setup.profiles.filter(x => x.id !== p.id); setSetup({ ...setup, profiles: l }); setPick(l[0]?.id ?? null); }}><Trash2 size={14} /> Remove</button>
          </div>}
        </main>
      </div>
      {dirty && canEdit && <div className="fixed bottom-4 inset-x-4 sm:inset-x-auto sm:right-6 z-40 flex items-center gap-3 rounded-xl bg-gray-900 text-white px-4 py-3 shadow-lg"><span className="text-sm flex-1">Changes not saved</span><button className="text-sm underline" onClick={() => setSetup(JSON.parse(saved))}>Undo all</button><button disabled={busy} onClick={save} className="inline-flex items-center gap-1.5 rounded-lg bg-white text-gray-900 px-4 py-2 text-sm font-semibold">{busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save</button></div>}
    </div>
  );
}

function WhoGetsWhat({ setup, lists }: { setup: ReportSetup; lists: Lists }) {
  const kinds = [['secular', 'Secular'], ['theology', 'Theology']] as const;
  const rows = useMemo(() => lists.classes.map(c => ({ c, got: kinds.map(([type]) => profileFor(setup, { type, classId: Number(c.id), streamId: null, programId: c.programId, curriculumId: c.curriculumId, resultTypeId: null })?.name ?? null) })), [setup, lists]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!rows.length) return null;
  return (
    <details className={`${box} p-4`} open={setup.profiles.some(p => p.active)}>
      <summary className="text-sm font-semibold text-gray-900 dark:text-white cursor-pointer">Who gets what</summary>
      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">For a whole class. Profiles for one stream or one exam are not counted here.</p>
      <div className="max-h-72 overflow-auto mt-2"><table className="w-full text-xs text-gray-800 dark:text-gray-200"><thead><tr className="text-left text-gray-500"><th className="py-1 font-medium">Class</th>{kinds.map(k => <th key={k[0]} className="py-1 font-medium">{k[1]}</th>)}</tr></thead>
        <tbody>{rows.map(({ c, got }) => <tr key={c.id} className="border-t border-gray-100 dark:border-slate-700 align-top"><td className="py-1.5 pr-2">{c.name}</td>{got.map((g, i) => <td key={i} className={`py-1.5 pr-2 ${g ? '' : 'text-gray-400'}`}>{g ?? 'As before'}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}

function AddPreset({ preset, exams, warn, onClose, onDone }: { preset: Preset; exams: Named[]; warn: boolean; onClose: () => void; onDone: (id: string) => void }) {
  const [use, setUse] = useState<{ id: number; weight: string }[]>([]);
  const [design, setDesign] = useState(true);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function add() {
    setBusy(true); setErr('');
    const r = await fetch('/api/reports/setup/preset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: preset.key, design, exams: use.map(u => ({ resultTypeId: u.id, weight: Number(u.weight) || 0 })) }) }).catch(() => null);
    const j = await r?.json().catch(() => ({})); setBusy(false);
    if (!r?.ok) setErr(j?.error || 'Not added. Check your connection and try again.'); else onDone(j.profileId);
  }
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={preset.name} className="bg-white dark:bg-slate-800 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 space-y-4" onClick={e => e.stopPropagation()}>
        <div><h2 className="text-lg font-semibold text-gray-900 dark:text-white">{preset.name}</h2><p className="text-sm text-gray-600 dark:text-gray-300">{preset.summary}</p></div>
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-100 p-3 text-xs space-y-1.5"><div className="font-semibold flex items-center gap-1.5"><AlertTriangle size={13} /> Check before you use it</div>{preset.confirm.map(c => <p key={c}>{c}</p>)}</div>
        <div><div className="text-sm font-medium text-gray-900 dark:text-white">Exams to show side by side</div><p className="text-xs text-gray-500 mb-2">Give two or more a share, such as 20 and 80, to join them into one final mark. Leave the share empty to only show them.</p>
          {exams.map(e => { const u = use.find(x => x.id === Number(e.id)); return <div key={e.id} className="flex items-center gap-3 py-1"><div className="flex-1"><On label={e.name} value={!!u} onChange={on => setUse(on ? [...use, { id: Number(e.id), weight: '' }] : use.filter(x => x.id !== Number(e.id)))} /></div>{u && <input aria-label={`Share of ${e.name}`} inputMode="decimal" className={`${input} !w-24`} placeholder="Share %" value={u.weight} onChange={v => setUse(use.map(x => (x.id === u.id ? { ...x, weight: v.target.value } : x)))} />}</div>; })}
          {!exams.length && <p className="text-xs text-gray-500">No exams are set up yet.</p>}</div>
        <On label="Also make a report design for it, which I can change" value={design} onChange={setDesign} />
        {warn && <p className="text-xs text-red-700 dark:text-red-300">You have changes that are not saved. Adding this will drop them.</p>}
        {err && <p className="text-sm text-red-700 dark:text-red-300">{err}</p>}
        <div className="flex justify-end gap-2"><button className={quiet} onClick={onClose}>Cancel</button><button disabled={busy} onClick={add} className="inline-flex items-center gap-1.5 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 px-4 py-2 text-sm font-semibold">{busy && <Loader2 size={14} className="animate-spin" />} Add, switched off</button></div>
      </div>
    </div>
  );
}

const num = (v: string) => (v.trim() === '' ? 0 : Number(v) || 0);
function Editor({ p, lists, change }: { p: ReportProfile; lists: Lists; change: (o: Partial<ReportProfile>) => void }) {
  const a = p.aggregate, ag = (o: Partial<ReportProfile['aggregate']>) => change({ aggregate: { ...a, ...o } });
  const m = (o: Partial<ReportProfile['match']>) => change({ match: { ...p.match, ...o } });
  const [words, setWords] = useState<[string, string][]>(Object.entries(p.terms));
  const saveWords = (w: [string, string][]) => { setWords(w); change({ terms: Object.fromEntries(w.filter(([k]) => k.trim())) }); };
  const scale = lists.scales.find(s => Number(s.id) === p.scoringModelId);
  const streams = p.match.classIds.length ? lists.streams.filter(s => p.match.classIds.includes(Number(s.classId))) : lists.streams;
  const share = p.combine.reduce((n, c) => n + c.weight, 0);
  const className = new Map(lists.classes.map(c => [Number(c.id), c.name]));
  const N = (l: Named[]) => l.map(x => ({ id: Number(x.id), name: x.name }));
  return (
    <div>
      <Part title="Name">
        <input aria-label="Name" className={input} value={p.name} onChange={e => change({ name: e.target.value })} />
        <On label="In use. Reports made from now on follow it." value={p.active} onChange={active => change({ active })} />
      </Part>
      <Part title="Which learners" hint="Tick nothing to take everyone. When two profiles fit a learner, the narrower one wins: stream, then class, then programme.">
        <Ticks label="Kind of report" all="any kind" items={[{ id: 'secular', name: 'Secular' }, { id: 'theology', name: 'Theology' }, { id: 'mixed', name: 'Both together' }]} value={p.match.types} onChange={types => m({ types })} />
        <Ticks label="Programmes" all="all" items={N(lists.programs)} value={p.match.programIds} onChange={programIds => m({ programIds })} />
        <Ticks label="Classes" all="all" items={N(lists.classes)} value={p.match.classIds} onChange={classIds => m({ classIds, streamIds: classIds.length ? p.match.streamIds.filter(s => lists.streams.some(x => Number(x.id) === s && classIds.includes(Number(x.classId)))) : p.match.streamIds })} />
        {streams.length > 0 && <Ticks label="Streams" all="all" items={streams.map(s => ({ id: Number(s.id), name: `${className.get(Number(s.classId)) ?? ''} ${s.name}`.trim() }))} value={p.match.streamIds} onChange={streamIds => m({ streamIds })} />}
        <Ticks label="Exams" all="all" items={N(lists.exams)} value={p.match.resultTypeIds} onChange={resultTypeIds => m({ resultTypeIds })} />
      </Part>
      <Part title="Subjects" hint="A subject left out here is not printed and not counted. Its marks stay in Results.">
        <select aria-label="Subjects" className={input} value={p.subjects.mode} onChange={e => change({ subjects: { ...p.subjects, mode: e.target.value as ReportProfile['subjects']['mode'] } })}>
          <option value="all">All subjects that have marks</option><option value="only">Only the subjects I tick</option><option value="except">All except the subjects I tick</option>
        </select>
        {p.subjects.mode !== 'all' && <Ticks label="Subjects" all="none ticked yet" items={N(lists.subjects)} value={p.subjects.ids} onChange={ids => change({ subjects: { ...p.subjects, ids } })} />}
      </Part>
      <Part title="Final mark" hint="Join several exams of the term into one mark, for example school work 20 and end of year 80.">
        {p.combine.map((c, i) => <div key={i} className="flex gap-2"><select aria-label="Exam" className={input} value={c.resultTypeId} onChange={e => change({ combine: p.combine.map((x, k) => (k === i ? { ...x, resultTypeId: Number(e.target.value) } : x)) })}>{lists.exams.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select><input aria-label="Share" inputMode="decimal" className={`${input} !w-24`} value={c.weight} onChange={e => change({ combine: p.combine.map((x, k) => (k === i ? { ...x, weight: num(e.target.value) } : x)) })} /><button aria-label="Remove" className={quiet} onClick={() => change({ combine: p.combine.filter((_, k) => k !== i) })}><X size={14} /></button></div>)}
        {p.combine.length > 0 ? <p className={`text-xs ${share === 100 ? 'text-gray-500' : 'text-amber-700 dark:text-amber-300'}`}>The shares add up to {share}.{share !== 100 && ' They are still weighed against each other, but 100 is clearer.'}</p> : <p className="text-xs text-gray-500">The report shows the mark of the exam it is made for.</p>}
        <div className="flex flex-wrap gap-2 items-center"><button className={quiet} disabled={!lists.exams.length} onClick={() => { const free = lists.exams.find(x => !p.combine.some(c => c.resultTypeId === Number(x.id))); if (free) change({ combine: [...p.combine, { resultTypeId: Number(free.id), weight: Math.max(1, 100 - share) }] }); }}><Plus size={14} /> Add an exam</button>
          {p.combine.length > 0 && <select aria-label="When one exam has no mark" className={`${input} !w-auto`} value={p.combineMissing} onChange={e => change({ combineMissing: e.target.value as 'hide' | 'rest' })}><option value="hide">One exam missing: no final mark</option><option value="rest">One exam missing: use the others</option></select>}</div>
      </Part>
      <Part title="Grades">
        <select aria-label="Grading scale" className={input} value={p.scoringModelId ?? ''} onChange={e => change({ scoringModelId: e.target.value ? Number(e.target.value) : null })}><option value="">DRAIS’s usual grades</option>{lists.scales.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        {scale && <div className="overflow-x-auto"><table className="w-full text-xs text-gray-800 dark:text-gray-200"><thead><tr className="text-left text-gray-500">{['Grade', 'From', 'To', 'Means', 'Points'].map(h => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}</tr></thead><tbody>{scale.bands.map((b, i) => <tr key={i} className="border-t border-gray-100 dark:border-slate-700"><td className="py-1 pr-3 font-semibold">{b.code}</td><td className="pr-3">{b.min}</td><td className="pr-3">{b.max}</td><td className="pr-3">{b.label}</td><td>{b.points}</td></tr>)}</tbody></table></div>}
        {p.scoringModelId && !scale && <p className="text-xs text-red-700 dark:text-red-300">This scale is gone or has no grades. Choose another.</p>}
        <p className="text-xs text-gray-500">Change the marks and words of a scale in <Link className="underline" href="/admin/cafe">CAFE, Scoring models</Link>.</p>
        {scale && <On label="Work out every grade again from this scale, even where one was typed in" value={p.regrade} onChange={regrade => change({ regrade })} />}
      </Part>
      <Part title="Aggregate and division">
        <select aria-label="Aggregate" className={input} value={a.mode} onChange={e => ag({ mode: e.target.value as typeof a.mode })}><option value="default">As DRAIS does it now</option><option value="none">No aggregate on this report</option><option value="best">Add the best few subjects</option><option value="sum">Add all counted subjects</option></select>
        {(a.mode === 'best' || a.mode === 'sum') && <>
          {!scale?.bands.some(b => b.points !== null) && <p className="text-xs text-amber-700 dark:text-amber-300">This needs a grading scale with points. Choose one under Grades.</p>}
          {a.mode === 'best' && <Ask label="How many subjects"><input inputMode="numeric" className={`${input} !w-24`} value={a.count} onChange={e => ag({ count: Math.min(30, Math.max(1, num(e.target.value))) })} /></Ask>}
          <Ticks label="Subjects that may count" all="the school’s core subjects" items={N(lists.subjects)} value={a.subjectIds} onChange={subjectIds => ag({ subjectIds })} />
          {a.mode === 'best' && <Ticks label="Always counted" all="none" items={N(lists.subjects)} value={a.compulsoryIds} onChange={compulsoryIds => ag({ compulsoryIds })} />}
          <On label="More points is better, as in A-Level" value={a.higherIsBetter} onChange={higherIsBetter => ag({ higherIsBetter })} />
          <On label="Leave the aggregate out when a counted subject has no mark" value={a.incomplete === 'hide'} onChange={v => ag({ incomplete: v ? 'hide' : 'calc' })} />
          <Ask label="What it leads to"><select className={input} value={a.outcome} onChange={e => ag({ outcome: e.target.value as typeof a.outcome })}><option value="none">Nothing more</option><option value="bands">A division, from the aggregate</option><option value="qualify">A result, from how many subjects were passed</option></select></Ask>
          {a.outcome === 'bands' && <div className="space-y-2">{a.bands.map((b, i) => { const set = (o: Partial<typeof b>) => ag({ bands: a.bands.map((x, k) => (k === i ? { ...x, ...o } : x)) }); return <div key={i} className="flex gap-2 items-center text-xs text-gray-500"><input aria-label="From" inputMode="numeric" className={`${input} !w-20`} value={b.min} onChange={e => set({ min: num(e.target.value) })} />to<input aria-label="To" inputMode="numeric" className={`${input} !w-20`} value={b.max} onChange={e => set({ max: num(e.target.value) })} /><input aria-label="Name" className={input} value={b.label} onChange={e => set({ label: e.target.value })} /><button aria-label="Remove" className={quiet} onClick={() => ag({ bands: a.bands.filter((_, k) => k !== i) })}><X size={14} /></button></div>; })}
            <div className="flex flex-wrap gap-2 items-end"><button className={quiet} onClick={() => ag({ bands: [...a.bands, { min: (a.bands.at(-1)?.max ?? 0) + 1, max: (a.bands.at(-1)?.max ?? 0) + 10, label: `Division ${a.bands.length + 1}` }] })}><Plus size={14} /> Add a division</button><Ask label="Anything else is"><input className={`${input} !w-40`} value={a.otherwise} onChange={e => ag({ otherwise: e.target.value })} /></Ask></div></div>}
          {a.outcome === 'qualify' && <div className="grid sm:grid-cols-2 gap-3"><Ask label="Subjects that must be sat"><input inputMode="numeric" className={input} value={a.qualify.minSubjects} onChange={e => ag({ qualify: { ...a.qualify, minSubjects: num(e.target.value) } })} /></Ask><Ask label="Subjects that must be passed"><input inputMode="numeric" className={input} value={a.qualify.minPasses} onChange={e => ag({ qualify: { ...a.qualify, minPasses: num(e.target.value) } })} /></Ask>{([['yes', 'Words when reached'], ['no', 'Words when not reached'], ['short', 'Words when too few were sat']] as const).map(([k, l]) => <Ask key={k} label={l}><input className={input} value={a.qualify[k]} onChange={e => ag({ qualify: { ...a.qualify, [k]: e.target.value } })} /></Ask>)}</div>}
        </>}
        <On label="Show the place in class" value={p.showPosition} onChange={showPosition => change({ showPosition })} />
      </Part>
      <Part title="Missing marks" hint="A mark nobody entered is never counted as zero.">
        <Ask label="Print this instead, such as AB or –"><input className={`${input} !w-40`} value={p.missing.label} onChange={e => change({ missing: { ...p.missing, label: e.target.value } })} /></Ask>
        <On label="Also list ticked subjects that have no mark at all" value={p.missing.showUnentered} onChange={showUnentered => change({ missing: { ...p.missing, showUnentered } })} />
        {p.missing.showUnentered && p.subjects.mode !== 'only' && <p className="text-xs text-amber-700 dark:text-amber-300">This works when Subjects is set to “Only the subjects I tick”.</p>}
      </Part>
      <Part title="Words" hint="Change a word on the design for these learners only. Leave the new word empty to print nothing.">
        {words.map(([k, v], i) => <div key={i} className="flex gap-2 items-center"><input aria-label="Word on the design" placeholder="TOTAL" className={input} value={k} onChange={e => saveWords(words.map((w, n) => (n === i ? [e.target.value, w[1]] : w)))} /><span className="text-xs text-gray-400">becomes</span><input aria-label="New word" placeholder="AGGREGATE" className={input} value={v} onChange={e => saveWords(words.map((w, n) => (n === i ? [w[0], e.target.value] : w)))} /><button aria-label="Remove" className={quiet} onClick={() => saveWords(words.filter((_, n) => n !== i))}><X size={14} /></button></div>)}
        <button className={quiet} onClick={() => setWords([...words, ['', '']])}><Plus size={14} /> Add a word</button>
      </Part>
      <Part title="Design">
        <select aria-label="Design" className={input} value={p.templateId ?? ''} onChange={e => change({ templateId: e.target.value || null })}><option value="">The school’s chosen design</option>{p.templateId && !lists.designs.some(d => String(d.id) === p.templateId) && <option value={p.templateId}>Design {p.templateId} (not found)</option>}{lists.designs.map(d => <option key={d.id} value={String(d.id)}>{d.name}</option>)}</select>
        {p.templateId && <Link className={quiet} href={`/reports/kitchen/drce/${p.templateId}`}><BookOpen size={14} /> Open in the designer</Link>}
      </Part>
    </div>
  );
}

'use client';
/** Academics → Release to Parents: what parents see, which report sets are out, and learners with their own rule. Rules: src/lib/portal/release.ts */
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, EyeOff, Hourglass, Loader2, Search, Send, X } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { apiFetch } from '@/lib/apiClient';
import type { LearnerRule, ParentAccess, SetStatus } from '@/lib/portal/release';

interface Set_ { id: string; type: string; term: string | null; year: string | null; exam: string | null; classes: string[]; learners: number | null; madeAt: string | null; status: SetStatus; at: number | null }
interface Learner { studentId: number; name: string; admissionNo: string | null; className: string | null; rule?: LearnerRule; note?: string | null }
interface Data { settings: ParentAccess; sets: Set_[]; rules: Learner[] }

const API = '/api/admin/parent-access';
const LOOK: Record<SetStatus, { icon: typeof Send; cls: string }> = {
  visible:   { icon: CheckCircle2,  cls: 'text-emerald-700 dark:text-emerald-400' },
  waiting:   { icon: Hourglass,     cls: 'text-amber-700 dark:text-amber-400' },
  scheduled: { icon: CalendarClock, cls: 'text-sky-700 dark:text-sky-400' },
  hidden:    { icon: EyeOff,        cls: 'text-slate-500 dark:text-slate-400' },
};
const box = 'rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 sm:p-5';
const field = 'rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-800 dark:text-white';
const btn = 'inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold disabled:opacity-50';
const main = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`, plain = `${btn} border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800`;

export default function ReleaseToParentsPage() {
  const { t, digits, formatDate } = useI18n();
  const T = (k: string, v?: any) => t(`parentRelease.${k}`, v);
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [s, setS] = useState<ParentAccess | null>(null), [fee, setFee] = useState('');
  const [picked, setPicked] = useState<string[]>([]), [at, setAt] = useState('');
  const [q, setQ] = useState(''), [found, setFound] = useState<Learner[] | null>(null), [note, setNote] = useState('');

  const load = useCallback(async (settings = true) => {
    try {
      const r = await apiFetch<Data>(API, { silent: true });
      setD(r); setErr('');
      if (settings) { setS(r.settings); setFee(r.settings.feeLimit == null ? '' : String(r.settings.feeLimit)); }
    } catch (e: any) { setErr(e?.message || T('failed')); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const c = setTimeout(() => apiFetch<{ learners: Learner[] }>(`${API}?q=${encodeURIComponent(q.trim())}`, { silent: true }).then((r) => setFound(r.learners)).catch(() => setFound([])), 300);
    return () => clearTimeout(c);
  }, [q]);

  // apiFetch itself says what went wrong; the page then shows what is really saved.
  const send = async (method: 'PUT' | 'POST', body: unknown, done: string, settings = false) => {
    setBusy(true);
    try { const rest = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), successMessage: done };
      await (method === 'PUT' ? apiFetch('/api/admin/parent-access', { method: 'PUT', ...rest }) : apiFetch('/api/admin/parent-access', { method: 'POST', ...rest })); setPicked([]); setAt(''); await load(settings); return true; }
    catch { return false; } finally { setBusy(false); }
  };
  const rule = async (l: Learner, r: LearnerRule | null) => { if (await send('POST', { studentId: l.studentId, rule: r, note }, T('saved'))) { setQ(''); setNote(''); } };

  if (err && !d) return <div className="p-6"><p className="text-sm text-rose-600 dark:text-rose-400">{err}</p><button className={`${plain} mt-3`} onClick={() => load()}>{T('retry')}</button></div>;
  if (!d || !s) return <div className="p-10 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label={T('loading')} /></div>;

  const limit = fee.trim() === '' ? null : Number(fee);
  const changed = JSON.stringify({ ...s, feeLimit: limit }) !== JSON.stringify(d.settings);
  const waiting = d.sets.filter((x) => x.status === 'waiting').map((x) => x.id);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const publish = (later: boolean) => send('POST', { snapshotIds: picked, state: 'published', at: later ? new Date(at).getTime() : null }, later ? T('scheduledDone') : T('publishedDone'));

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <header>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">{T('title')}</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{T('intro')}</p>
      </header>

      <section className={box} aria-labelledby="pr-what">
        <h2 id="pr-what" className="font-semibold text-slate-900 dark:text-white">{T('whatTitle')}</h2>
        <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {(['attendance', 'results', 'reports'] as const).map((k) => (
            <label key={k} className="flex min-h-[40px] items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={s.show[k]} onChange={(e) => setS({ ...s, show: { ...s.show, [k]: e.target.checked } })} />{T(`show.${k}`)}
            </label>
          ))}
        </div>
        <fieldset className="mt-3 space-y-2">
          <legend className="text-sm font-medium text-slate-700 dark:text-slate-200">{T('whenTitle')}</legend>
          {(['auto', 'manual'] as const).map((m) => (
            <label key={m} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input type="radio" name="release" className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" checked={s.release === m} onChange={() => setS({ ...s, release: m })} />
              <span>{T(`mode.${m}`)}<span className="block text-xs text-slate-500 dark:text-slate-400">{T(`mode.${m}Help`)}</span></span>
            </label>
          ))}
        </fieldset>
        <label className="mt-4 block text-sm text-slate-700 dark:text-slate-200">{T('fee')}
          <span className="block text-xs text-slate-500 dark:text-slate-400">{T('feeHelp')}</span>
          <input type="number" min={0} inputMode="numeric" value={fee} onChange={(e) => setFee(e.target.value)} placeholder={T('feeOff')} className={`${field} mt-1 w-full max-w-xs`} />
        </label>
        <button className={`${main} mt-4`} disabled={busy || !changed || (limit != null && !(limit >= 0))} onClick={() => send('PUT', { ...s, feeLimit: limit }, T('saved'), true)}>{T('save')}</button>
      </section>

      <section className={box} aria-labelledby="pr-sets">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="pr-sets" className="font-semibold text-slate-900 dark:text-white">{T('setsTitle')}</h2>
          {waiting.length > 0 && <button className={plain} onClick={() => setPicked(waiting)}>{T('pickWaiting', { count: waiting.length })}</button>}
        </div>
        {!d.settings.show.reports && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{T('reportsOff')}</p>}
        {d.sets.length === 0 ? <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">{T('noSets')}</p> : (
          <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {d.sets.map((x) => { const L = LOOK[x.status]; return (
              <li key={x.id}>
                <label className="flex cursor-pointer items-start gap-3 py-3">
                  <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-indigo-600" checked={picked.includes(x.id)} onChange={() => toggle(x.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">{[x.term, x.year, x.exam].filter(Boolean).join(' · ') || T('set')} <span className="font-normal text-slate-500 dark:text-slate-400">({t(`parentRelease.type.${x.type}`, x.type)})</span></span>
                    <span className="block break-words text-xs text-slate-500 dark:text-slate-400">{[x.classes.slice(0, 6).join(', ') + (x.classes.length > 6 ? ` +${digits(x.classes.length - 6)}` : ''), x.learners ? T('learners', { count: x.learners }) : '', x.madeAt ? T('made', { when: formatDate(x.madeAt, 'datetime') }) : ''].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className={`flex shrink-0 items-center gap-1 text-xs font-semibold ${L.cls}`}><L.icon className="h-4 w-4" />{x.status === 'scheduled' && x.at ? T('status.from', { when: formatDate(new Date(x.at), 'datetime') }) : T(`status.${x.status}`)}</span>
                </label>
              </li>); })}
          </ul>
        )}
        {picked.length > 0 && (
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3">
            <p className="w-full text-sm text-slate-600 dark:text-slate-300">{T('picked', { count: picked.length })}</p>
            <button className={main} disabled={busy} onClick={() => publish(false)}><Send className="h-4 w-4" />{T('publishNow')}</button>
            <label className="text-xs text-slate-500 dark:text-slate-400">{T('dateLabel')}<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={`${field} mt-0.5 block`} /></label>
            <button className={plain} disabled={busy || !at} onClick={() => publish(true)}><CalendarClock className="h-4 w-4" />{T('publishAt')}</button>
            <button className={plain} disabled={busy} onClick={() => send('POST', { snapshotIds: picked, state: 'hidden' }, T('hiddenDone'))}><EyeOff className="h-4 w-4" />{T('hide')}</button>
          </div>
        )}
      </section>

      <section className={box} aria-labelledby="pr-who">
        <h2 id="pr-who" className="font-semibold text-slate-900 dark:text-white">{T('whoTitle')}</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{T('whoHelp')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label={T('find')} placeholder={T('find')} className={`${field} w-full ps-9`} /></label>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} aria-label={T('note')} placeholder={T('note')} className={`${field} min-w-[200px] flex-1`} />
        </div>
        {found && (found.length === 0 ? <p className="py-3 text-sm text-slate-500 dark:text-slate-400">{T('noneFound')}</p> : (
          <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 px-3">
            {found.map((l) => <li key={l.studentId} className="flex flex-wrap items-center gap-2 py-2"><Who l={l} />
              <button className={plain} disabled={busy} onClick={() => rule(l, 'hold')}>{T('rule.holdDo')}</button><button className={plain} disabled={busy} onClick={() => rule(l, 'allow')}>{T('rule.allowDo')}</button></li>)}
          </ul>))}
        <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {d.rules.map((l) => (
            <li key={l.studentId} className="flex flex-wrap items-center gap-2 py-2"><Who l={l} />
              <span className={`text-xs font-semibold ${l.rule === 'hold' ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{T(`rule.${l.rule}`)}</span>
              <button className={plain} disabled={busy} onClick={() => rule(l, null)}><X className="h-4 w-4" />{T('rule.remove')}</button></li>))}
        </ul>
      </section>
    </div>
  );
}

function Who({ l }: { l: Learner }) {
  return <span className="min-w-[160px] flex-1 text-sm text-slate-800 dark:text-slate-100">{l.name}<span className="block text-xs text-slate-500 dark:text-slate-400">{[l.admissionNo, l.className, l.note].filter(Boolean).join(' · ')}</span></span>;
}

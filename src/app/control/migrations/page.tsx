'use client';
/** Run database migrations: the files in the codebase, or pasted SQL. Super admin only; password asked for every run. */
import React, { useMemo, useState } from 'react';
import useSWR from 'swr';
import { AlertTriangle, CheckCircle2, Database, Loader2, Play, X } from 'lucide-react';
import { splitSql } from '@/lib/control/sql-split';
import type { MigrationFile, MigrationStatus, PastedRun, RunResult } from '@/lib/control/migrations';

const API = '/api/control-center/migrations';
const get = async (url: string) => {
  const res = await fetch(url), data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not load migrations');
  return data;
};
const STATUS: Record<MigrationStatus, { label: string; cls: string }> = {
  applied: { label: 'Applied', cls: 'bg-emerald-500/15 text-emerald-300' },
  changed: { label: 'Applied, file changed since', cls: 'bg-amber-500/15 text-amber-300' },
  failed: { label: 'Failed', cls: 'bg-rose-500/15 text-rose-300' },
  notRun: { label: 'Not run', cls: 'bg-indigo-500/15 text-indigo-300' },
  unknown: { label: 'No record', cls: 'bg-slate-500/20 text-slate-300' },
};
const card = 'rounded-xl border border-slate-800 bg-slate-900 p-4';
const field = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500';
type Job = { title: string; sql: string; file?: string; checksum?: string; note?: string };

export default function MigrationsPage() {
  const { data, error, mutate } = useSWR<{ files: MigrationFile[]; pasted: PastedRun[] }>(API, get, { shouldRetryOnError: false, revalidateOnFocus: false });
  const [sql, setSql] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [problem, setProblem] = useState('');
  const [showAll, setShowAll] = useState(false);

  const open = async (f: MigrationFile) => {
    setProblem('');
    try {
      const d = await get(`${API}?name=${encodeURIComponent(f.name)}`);
      setJob({ title: f.name, file: f.name, sql: d.sql, checksum: d.checksum, note: f.status === 'unknown' ? 'DRAIS has no record of this file. It may already have been run by hand on the database host.' : undefined });
    } catch (e) { setProblem((e as Error).message); }
  };
  const groups = ([['managed', 'Main migrations'], ['other', 'Other migrations']] as const).map(([k, title]) => ({ k, title, files: (data?.files ?? []).filter((f) => f.folder === k) }));

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-indigo-500/15 p-2"><Database className="h-6 w-6 text-indigo-300" /></div>
        <div><h1 className="text-xl font-semibold text-slate-100">Migrations</h1><p className="mt-1 text-sm text-slate-400">Change the database without signing in to its host. Every run is logged with your name.</p></div>
      </div>
      <p className="flex items-start gap-2 rounded-xl border border-amber-800/60 bg-amber-950/20 p-4 text-sm text-amber-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> This changes the live database of every school and cannot be undone here. Make a backup first.</p>
      {(problem || error) && <p role="alert" className="rounded-xl border border-rose-800 bg-rose-950/30 p-3 text-sm text-rose-200">{problem || error.message}</p>}

      {job ? <Runner key={job.title} job={job} onClose={() => setJob(null)} onDone={() => mutate()} /> : (
        <section className={`${card} space-y-3`}>
          <h2 className="text-sm font-semibold text-slate-100">Paste SQL</h2>
          <textarea value={sql} onChange={(e) => setSql(e.target.value)} rows={8} spellCheck={false} dir="ltr" aria-label="SQL to run" placeholder="ALTER TABLE …;" className={`${field} font-mono`} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">The SQL is kept in the audit log, so do not paste passwords or keys.</p>
            <button type="button" disabled={!sql.trim()} onClick={() => setJob({ title: 'Pasted SQL', sql })} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">Check SQL</button>
          </div>
        </section>
      )}

      {!data && !error && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
      {data && groups.map(({ k, title, files }) => {
        const hidden = files.filter((f) => f.status === 'applied').length, shown = showAll ? files : files.filter((f) => f.status !== 'applied');
        return (
          <section key={k} className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
              {hidden > 0 && <button type="button" onClick={() => setShowAll(!showAll)} className="text-xs text-indigo-300 underline">{showAll ? 'Hide applied' : `Show applied (${hidden})`}</button>}
            </div>
            <p className="mt-1 text-xs text-slate-500">{k === 'managed' ? 'Run these in number order.' : 'Older files with no numbers. "No record" does not mean it was never run.'}</p>
            {shown.length === 0 ? <p className="mt-3 text-sm text-slate-400">{files.length ? 'Everything here has been applied.' : 'No files found.'}</p> : (
              <ul className="mt-3 divide-y divide-slate-800">
                {shown.map((f) => (
                  <li key={f.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                    <span className="min-w-0 flex-1 basis-60 break-all font-mono text-slate-200">{f.name}</span>
                    <span className={`rounded px-2 py-0.5 text-xs ${STATUS[f.status].cls}`}>{STATUS[f.status].label}</span>
                    {f.status !== 'applied' && f.status !== 'changed' && (f.runnable
                      ? <button type="button" onClick={() => open(f)} className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:bg-slate-800">Open</button>
                      : <span className="text-xs text-slate-500">Script: run from the command line</span>)}
                    {(f.at || f.error) && <span className="w-full text-xs text-slate-500">{[f.at && `${f.at} UTC`, f.by].filter(Boolean).join(' · ')}{f.error && <span className="block break-words text-rose-300">{f.error}</span>}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {data && data.pasted.length > 0 && (
        <section className={card}>
          <h2 className="text-sm font-semibold text-slate-100">Pasted SQL runs</h2>
          <ul className="mt-3 divide-y divide-slate-800 text-sm">
            {data.pasted.map((r) => (
              <li key={`${r.name}${r.status}`} className="py-2">
                <span className={`me-2 rounded px-2 py-0.5 text-xs ${STATUS[r.status === 'success' ? 'applied' : 'failed'].cls}`}>{r.status === 'success' ? 'Done' : 'Failed'}</span>
                <span className="break-all font-mono text-slate-200">{r.name}</span>
                <span className="block text-xs text-slate-500">{[r.at && `${r.at} UTC`, r.by].filter(Boolean).join(' · ')}</span>
                {r.error && <span className="block break-words text-xs text-rose-300">{r.error}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Runner({ job, onClose, onDone }: { job: Job; onClose: () => void; onDone: () => void }) {
  const split = useMemo(() => splitSql(job.sql), [job.sql]);
  const [password, setPassword] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<RunResult | null>(null);
  const list = split.ok ? split.statements : [], risky = list.filter((s) => s.risk).length;

  const run = async () => {
    setBusy(true); setError('');
    try {
      const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password, ...(job.file ? { file: job.file, checksum: job.checksum } : { sql: job.sql }) }) });
      const d = await res.json().catch(() => ({}));
      if (res.ok) setResult(d.result); else setError(d.error || 'Could not run the migration');
      if (res.status !== 403) onDone();
    } catch { setError('The connection was lost. The run may still be going: reload this page in a minute and check its status before trying again.'); } finally { setBusy(false); setPassword(''); }
  };
  return (
    <section className={`${card} space-y-4 border-indigo-700`}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="break-all text-sm font-semibold text-slate-100">{job.title}</h2>
        <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded p-1 text-slate-400 hover:bg-slate-800 disabled:opacity-40"><X className="h-4 w-4" /></button>
      </div>
      {result ? (
        <div role="status" className="space-y-2 text-sm">
          <p className={`flex items-center gap-2 font-semibold ${result.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{result.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            {result.ok ? `Done: ${result.total} statements in ${(result.ms / 1000).toFixed(1)} seconds.` : `Stopped at statement ${result.done + 1} of ${result.total}.`}</p>
          {!result.ok && <><p className="break-words text-rose-200">{result.error}</p><pre dir="ltr" className="max-h-40 overflow-auto rounded-lg bg-slate-950 p-3 text-xs text-slate-300">{result.failedSql}</pre><p className="text-slate-300">{result.done ? `The first ${result.done} statements were already applied and stay applied.` : 'Nothing before it was applied.'}</p></>}
          {result.notes.length > 0 && <ul className="max-h-40 overflow-auto text-xs text-slate-400">{result.notes.map((n, i) => <li key={i} className="break-words">{n}</li>)}</ul>}
        </div>
      ) : split.ok === false ? <p role="alert" className="text-sm text-rose-300">{split.error}</p> : !list.length ? <p className="text-sm text-slate-400">There is no SQL to run.</p> : (
        <>
          {job.note && <p className="text-sm text-amber-200">{job.note}</p>}
          <p className="text-sm text-slate-300">Statements: {list.length}.{risky > 0 && <span className="text-rose-300"> {risky} can change or delete existing data.</span>}</p>
          <ol dir="ltr" className="max-h-96 space-y-2 overflow-auto">
            {list.map((s, i) => (
              <li key={i} className={`rounded-lg border p-2 ${s.risk ? 'border-rose-700 bg-rose-950/20' : 'border-slate-800 bg-slate-950'}`}>
                <p className="text-xs text-slate-500">{i + 1}{s.risk && <span className="ms-2 font-semibold text-rose-300">{s.risk}</span>}</p>
                <pre className="whitespace-pre-wrap break-words text-xs text-slate-200">{s.sql}</pre>
              </li>
            ))}
          </ol>
          <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void run(); }}>
            <label className="block text-xs text-slate-400">Your Control Center password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} mt-1`} /></label>
            {risky > 0 && <label className="block text-xs text-slate-400">Type RUN to confirm<input value={word} onChange={(e) => setWord(e.target.value)} className={`${field} mt-1`} /></label>}
            <button type="submit" disabled={busy || !password || (risky > 0 && word !== 'RUN')} className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Run on live database</button>
          </form>
        </>
      )}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    </section>
  );
}

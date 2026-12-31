'use client';

/** How the Control Center itself looks. No school's theme is read or changed here. */
import React, { useState } from 'react';
import useSWR from 'swr';
import { Loader2 } from 'lucide-react';
import ThemeStudio, { type StudioUi, type StudioValue } from '@/components/theme/ThemeStudio';
import { CONSOLE_THEME_URL } from '@/components/control/useConsoleLook';

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
const ui: StudioUi = {
  title: 'text-xs font-medium text-slate-200', hint: 'text-xs text-slate-400',
  on: 'border-indigo-500 bg-indigo-500/15 text-indigo-300', off: 'border-slate-700 text-slate-300 enabled:hover:border-slate-500',
  input: 'rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100', warn: 'text-xs text-amber-300', link: 'font-semibold text-indigo-400 underline',
  card: 'rounded-xl border border-slate-800 bg-slate-900 p-4', heading: 'text-sm font-semibold text-slate-100', body: 'text-slate-100',
  pick: 'border-slate-800 enabled:hover:border-slate-600', picked: 'border-indigo-500',
  primary: 'inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50',
  plain: 'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800',
  floating: 'sticky bottom-20 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-3 shadow-xl lg:bottom-4',
};

export default function ConsoleThemePage() {
  const { data, mutate } = useSWR<{ success?: boolean; error?: string; can_edit: boolean; current: StudioValue }>(CONSOLE_THEME_URL, fetcher, { revalidateOnFocus: false });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!data) return <div className="py-12 text-center"><Loader2 className="inline h-6 w-6 animate-spin text-indigo-400" /></div>;
  if (!data.success) return <p role="alert" className="text-sm text-rose-300">{data.error || 'Could not load the theme.'}</p>;
  const send = async (body: object, done: string) => {
    setMessage(null);
    try {
      const r = await fetch(CONSOLE_THEME_URL, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not save the theme. Try again.');
      await mutate(); setMessage({ ok: true, text: done });
    } catch (e) { setMessage({ ok: false, text: (e as Error).message }); }
  };
  return (
    <div className="space-y-4 pb-16">
      <div><h1 className="text-xl font-bold text-slate-100">Theme</h1><p className="text-sm text-slate-400">How the Control Center looks, for every operator. Schools are not affected: each school chooses its own theme.</p></div>
      {message && <p role="status" className={`text-sm ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</p>}
      <ThemeStudio
        saved={data.current} ui={ui} sample="console" canEdit={data.can_edit} colours={null} startDark={false}
        intro="The Control Center uses its original look. Pick a theme to see it in the preview. Nothing changes until you save."
        onSave={(v) => send(v, 'Saved. Every operator sees it when they next open a page.')}
        onReset={async () => { if (confirm('Go back to the original Control Center look?')) await send({ reset: true }, 'Back to the original look.'); }}
      />
    </div>
  );
}

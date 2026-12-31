'use client';

/**
 * Settings → School Theme: how DRAIS looks for everyone in this school, and only this school.
 * Nothing changes until Save. People's own choices in Appearance still win on their own screen.
 */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { Loader2, Lock, Palette } from 'lucide-react';
import { toast } from 'react-hot-toast';
import ThemeStudio, { StudioToggle, type StudioUi, type StudioValue } from '@/components/theme/ThemeStudio';
import { refreshSchoolTheme } from '@/components/theme/SchoolThemeApplier';
import { useThemeStore } from '@/hooks/useThemeStore';

interface Data { success?: boolean; error?: string; can_edit: boolean; colours: string[] | null; logo: string | null; current: StudioValue & { personal_mode: boolean; tab_icon: boolean } }
const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
const small = 'text-xs text-slate-500 dark:text-slate-400';
const ui: StudioUi = {
  title: 'text-sm font-medium text-slate-800 dark:text-slate-200', hint: small,
  on: 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-400 dark:bg-blue-900/30 dark:text-blue-300',
  off: 'border-slate-300 text-slate-700 enabled:hover:border-slate-400 dark:border-slate-600 dark:text-slate-300',
  input: 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100',
  warn: 'text-xs text-amber-700 dark:text-amber-400', link: 'font-semibold text-blue-600 underline dark:text-blue-400',
  card: 'rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800', heading: 'text-base font-semibold text-slate-900 dark:text-white',
  body: 'text-slate-900 dark:text-white', pick: 'border-slate-200 enabled:hover:border-slate-400 dark:border-slate-700', picked: 'border-blue-600 dark:border-blue-400',
  primary: 'inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50',
  plain: 'inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700',
  floating: 'sticky bottom-20 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-slate-300 !bg-white p-3 shadow-xl lg:bottom-4 dark:border-slate-600 dark:!bg-slate-800',
};

export default function SchoolThemePage() {
  const { data, mutate } = useSWR<Data>('/api/settings/theme', fetcher, { revalidateOnFocus: false });
  const dark = useThemeStore((s) => s.mode === 'dark');
  const [personal, setPersonal] = useState(true);
  const [icon, setIcon] = useState(false);
  const now = data?.current;
  const back = () => { if (now) { setPersonal(now.personal_mode); setIcon(now.tab_icon); } };
  useEffect(back, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  if (data && !data.success) return <p role="alert" className="p-6 text-sm text-red-600 dark:text-red-400">{data.error || 'Could not load the themes. Refresh the page to try again.'}</p>;
  if (!data || !now) return <div className="flex items-center gap-2 p-6 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading themes…</div>;

  const send = async (body: object, done: string) => {
    try {
      const r = await fetch('/api/settings/theme', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not save the theme. Try again.');
      await mutate(); await refreshSchoolTheme();
      toast.success(done);
    } catch (e) { toast.error((e as Error).message); }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 pb-24 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900 dark:text-white"><Palette className="h-6 w-6" /> School Theme</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">How DRAIS looks for everyone in your school. To change only your own screen, use <Link href="/settings/appearance" className={ui.link}>Appearance</Link>.</p>
      </div>
      {!data.can_edit && <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"><Lock className="h-4 w-4 flex-shrink-0" /> Only people who may change school settings can save a theme.</p>}
      <ThemeStudio
        saved={now} ui={ui} sample="school" canEdit={data.can_edit} colours={data.colours} startDark={dark}
        intro="Your school has not chosen a theme yet. Pick one to see it in the preview. Nothing changes until you save."
        extrasDirty={personal !== now.personal_mode || icon !== now.tab_icon} onDiscard={back}
        onSave={(v) => send({ ...v, personal_mode: personal, tab_icon: icon }, 'Theme saved for your school.')}
        onReset={async () => { if (confirm('Go back to the plain DRAIS look? Your school\'s theme, colours and layout choices are cleared.')) await send({ reset: true }, 'Back to the plain DRAIS look.'); }}
        modeExtra={<StudioToggle ui={ui} on={personal} disabled={!data.can_edit} onChange={setPersonal} title="People may choose light or dark themselves" hint="Off: everyone gets the setting above." />}
      >
        <section className={`${ui.card} space-y-4`}>
          <h2 className={ui.heading}>Logo</h2>
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {data.logo ? <img src={data.logo} alt="Your school's logo" className="h-12 w-12 rounded-lg border border-slate-200 bg-white object-contain p-1 dark:border-slate-600" /> : <span className={small}>No logo yet.</span>}
            <Link href="/settings/school" className={`text-sm ${ui.link}`}>{data.logo ? 'Change the logo' : 'Add a logo'}</Link>
          </div>
          <StudioToggle ui={ui} on={icon && !!data.logo} disabled={!data.can_edit || !data.logo} onChange={setIcon} title="Show the logo on the browser tab" hint="Off: the tab shows the DRAIS icon." />
        </section>
      </ThemeStudio>
    </div>
  );
}

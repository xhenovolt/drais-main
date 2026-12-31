'use client';

/**
 * The theme page: pick a ready-made look, change any part of it, watch the live preview, save.
 * The school app (Settings → School Theme) and the Control Center (Theme) both use it, each for
 * itself. The two colour their pages differently, so each passes its own classes.
 */
import React, { useEffect, useState } from 'react';
import { Check, Loader2, Lock, Moon, RotateCcw, Save, Sun, Undo2 } from 'lucide-react';
import ThemePreviewFrame from '@/components/theme/ThemePreviewFrame';
import { LookChoice, LookColour, LookCorners, LookFont, LookThumb, type LookUi, type SetLook } from '@/components/theme/LookControls';
import { effectiveTheme } from '@/lib/theme/apply';
import { LOOKS, SCHOOL_KEYS, lookChanges, mergeLook, type Look } from '@/lib/theme/look';
import { SCHOOL_THEMES, themeOf } from '@/lib/theme/school-themes';

export interface StudioUi extends LookUi { card: string; heading: string; body: string; pick: string; picked: string; primary: string; plain: string; floating: string }
export interface StudioValue { code: string | null; look: Look | null }

export default function ThemeStudio({ saved, extrasDirty, onSave, onReset, onDiscard, canEdit, colours, startDark, ui, sample, intro, modeExtra, children }: {
  saved: StudioValue; onSave: (v: { code: string; look: Look }) => Promise<void>; onReset: () => Promise<void>; onDiscard?: () => void;
  /** Settings outside the look (the page's own) that are waiting to be saved. */
  extrasDirty?: boolean; canEdit: boolean;
  /** Colour sets that may be used. null = all, and own colours. */
  colours: string[] | null;
  startDark: boolean; ui: StudioUi; sample: 'school' | 'console'; intro: string; modeExtra?: React.ReactNode; children?: React.ReactNode;
}) {
  const [draft, setDraft] = useState<StudioValue>(saved);
  const [busy, setBusy] = useState(false);
  const [dark, setDark] = useState(startDark);
  const key = (v: StudioValue) => JSON.stringify([v.code, v.look && SCHOOL_KEYS.map((k) => v.look![k])]);
  const savedKey = key(saved);
  useEffect(() => { setDraft(saved); }, [savedKey]);

  const off = !canEdit || busy;
  const { look } = draft;
  const base = LOOKS.find((l) => l.code === draft.code);
  const dirty = key(draft) !== savedKey || (!!extrasDirty && !!base);
  const put = (part: Partial<Look>) => setDraft((d) => (d.look && base ? { ...d, look: mergeLook(base.look, { ...d.look, ...part }) } : d));
  const set: SetLook = (k, v) => put({ [k]: v } as Partial<Look>);
  const changed = base && look ? Object.keys(lookChanges(base.look, look)).length : 0;
  const original = !!base && !!look && (['primary', 'secondary', 'accent'] as const).every((k) => look[k] === base.look[k]);
  const colourSet = look ? themeOf(look) : null;
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } finally { setBusy(false); } };
  // What someone sees who has changed nothing for themselves.
  const preview = look && effectiveTheme({ primary: '#2563eb', primaryExplicit: false, glassMode: 'school', radius: 'school', font: null, fontScale: 1 },
    { primary: null, secondary: null, accent: null, glass: false, radius: null, look }, dark);

  return (
    <div className="space-y-5">
      <section className={ui.card}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className={ui.heading}>Choose a theme</h2>
          {canEdit && saved.code && <button type="button" onClick={() => run(onReset)} disabled={busy} className={ui.plain}><RotateCcw className="h-4 w-4" /> Reset</button>}
        </div>
        {!draft.code && <p className={`${ui.hint} mt-1`}>{intro}</p>}
        <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {LOOKS.map((l) => {
            const on = l.code === draft.code;
            return (
              <button key={l.code} type="button" disabled={off} aria-pressed={on} onClick={() => setDraft({ code: l.code, look: l.code === saved.code ? saved.look : l.look })}
                className={`flex flex-col overflow-hidden rounded-xl border-2 text-start disabled:cursor-not-allowed ${on ? ui.picked : ui.pick}`}>
                <LookThumb look={l.look} className="h-28 w-full" />
                <span className="flex-1 p-2.5">
                  <span className={`flex items-center gap-1 text-sm font-semibold ${ui.body}`}><span className="min-w-0 flex-1 truncate">{l.name}</span>{on && <Check className="h-4 w-4 flex-shrink-0" />}</span>
                  <span className={`${ui.hint} mt-0.5 block`}>{l.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {look && base && preview && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="order-2 min-w-0 space-y-5 lg:order-1">
            <section className={ui.card}>
              <h2 className={ui.heading}>Colours</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={off} aria-pressed={original} onClick={() => put({ primary: base.look.primary, secondary: base.look.secondary, accent: base.look.accent })}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${original ? ui.on : ui.off}`}><Dots c={[base.look.primary, base.look.secondary, base.look.accent]} /> {base.name}</button>
                {SCHOOL_THEMES.map((t) => {
                  const open = !colours || colours.includes(t.id) || (!!saved.look && themeOf(saved.look) === t.id); const on = !original && colourSet === t.id;
                  return <button key={t.id} type="button" disabled={off || !open} aria-pressed={on} title={open ? t.name : `${t.name} is not included in your plan`} aria-label={t.name}
                    onClick={() => put({ primary: t.primary, secondary: t.secondary, accent: t.accent })} className={`flex items-center gap-1 rounded-lg border p-1.5 ${on ? ui.on : ui.off}`}>
                    <span className={open ? '' : 'opacity-35'}><Dots c={[t.primary, t.secondary, t.accent]} /></span>{!open && <Lock className="h-3 w-3" />}</button>;
                })}
              </div>
              {!colours || colours.includes('custom') ? (
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <LookColour look={look} set={set} field="primary" label="Main colour" onWhite ui={ui} disabled={off} />
                  <LookColour look={look} set={set} field="secondary" label="Second colour" onWhite ui={ui} disabled={off} />
                  <LookColour look={look} set={set} field="accent" label="Small touches" ui={ui} disabled={off} />
                </div>
              ) : <p className={`${ui.hint} mt-3`}>Choosing your own colours is not included in your plan.</p>}
            </section>

            <section className={`${ui.card} space-y-4`}>
              <h2 className={ui.heading}>Menu and page</h2>
              {(['layout', 'sidebar', ...(look.layout === 'horizontal' ? [] : ['frame' as const]), 'active', 'bar', 'header', 'width'] as const).map((f) => <LookChoice key={f} look={look} set={set} field={f} ui={ui} disabled={off} />)}
            </section>

            <section className={`${ui.card} space-y-4`}>
              <h2 className={ui.heading}>Cards, buttons and tables</h2>
              {(['card', 'button', 'table', 'density'] as const).map((f) => <LookChoice key={f} look={look} set={set} field={f} ui={ui} disabled={off} />)}
              <LookCorners look={look} set={set} ui={ui} disabled={off} />
            </section>

            <section className={`${ui.card} space-y-4`}>
              <h2 className={ui.heading}>Text</h2>
              <LookFont look={look} set={set} ui={ui} disabled={off} />
              <LookChoice look={look} set={set} field="scale" ui={ui} disabled={off} />
            </section>

            <section className={`${ui.card} space-y-4`}>
              <h2 className={ui.heading}>Light and dark</h2>
              <LookChoice look={look} set={set} field="mode" ui={ui} disabled={off} />
              {modeExtra}
            </section>
            {children}
          </div>

          <div className="order-1 min-w-0 lg:sticky lg:top-20 lg:order-2">
            <section className={ui.card} data-no-look>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className={ui.heading}>Preview</h2>
                <div className="flex gap-1.5">
                  {([[false, 'Light', Sun], [true, 'Dark', Moon]] as const).map(([v, label, Icon]) => <button key={label} type="button" aria-pressed={dark === v} onClick={() => setDark(v)} className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${dark === v ? ui.on : ui.off}`}><Icon className="h-3.5 w-3.5" /> {label}</button>)}
                </div>
              </div>
              <ThemePreviewFrame theme={preview} sample={sample} height={360} />
              <p className={`${ui.hint} mt-3`}>{base.name}{changed ? ', with your changes' : ''}.{changed && canEdit ? <> <button type="button" className={ui.link} onClick={() => setDraft({ code: base.code, look: base.look })}>Remove the changes</button></> : null}</p>
            </section>
          </div>
        </div>
      )}

      {canEdit && dirty && base && look && (
        <div className={ui.floating} data-no-look>
          <button type="button" onClick={() => run(() => onSave({ code: base.code, look }))} disabled={busy} className={ui.primary}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</button>
          <button type="button" onClick={() => { setDraft(saved); onDiscard?.(); }} disabled={busy} className={ui.plain}><Undo2 className="h-4 w-4" /> Discard</button>
          <span className={ui.hint}>Not saved yet</span>
        </div>
      )}
    </div>
  );
}

const Dots = ({ c }: { c: string[] }) => <span className="flex overflow-hidden rounded">{c.map((x, i) => <span key={i} className="h-5 w-3.5" style={{ background: x }} />)}</span>;

export function StudioToggle({ on, onChange, title, hint, disabled, ui }: { on: boolean; onChange: (v: boolean) => void; title: string; hint: string; disabled?: boolean; ui: LookUi }) {
  return (
    <label className={`flex items-start gap-3 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 flex-shrink-0 accent-blue-600" />
      <span><span className={`${ui.title} block`}>{title}</span><span className={`${ui.hint} block`}>{hint}</span></span>
    </label>
  );
}

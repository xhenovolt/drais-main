'use client';

/**
 * Login Pages: how the DRAIS login and sign-up pages look, for everyone who opens them.
 * Draft → preview on a computer and a phone → publish. Earlier versions can be brought back.
 */
import React, { useEffect, useRef, useState } from 'react';
import useSWR from 'swr';
import { ArrowDown, History, Loader2, Moon, Plus, RotateCcw, Save, Send, Sun, Trash2, Undo2, Upload } from 'lucide-react';
import { cleanGreetings, DEFAULT_GREETINGS, greetingFor, kampalaToday, occasions, type GreetingSettings } from '@/lib/theme/greetings';
import { LOOKS } from '@/lib/theme/look';
import { cleanDesign, DEFAULT_DESIGN, DESIGN_CHOICES, imageUrl, type LoginDesign } from '@/lib/theme/login-design';

interface Version { id: string; design: LoginDesign | null; at: string; by: string }
interface Data { success?: boolean; error?: string; can_edit: boolean; draft: LoginDesign | null; live: Version | null; past: Version[]; greetings: GreetingSettings }
const URL_ = '/api/control-center/login-design';
const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({}));
const card = 'rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-4';
const heading = 'text-sm font-semibold text-slate-100';
const label = 'mb-1 block text-xs font-medium text-slate-200';
const input = 'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100';
const chip = (on: boolean) => `rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:cursor-not-allowed ${on ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300' : 'border-slate-700 text-slate-300 enabled:hover:border-slate-500'}`;
const plain = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50';
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Make a picture smaller in the browser before sending it. Drawing it again also drops location data. */
async function shrink(file: File, max: number): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('Use a JPG, PNG or WebP picture.'); });
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/webp', 0.8));
  if (!out) throw new Error('This picture could not be read. Try another one.');
  return out;
}

export default function LoginDesignPage() {
  const { data, mutate } = useSWR<Data>(URL_, fetcher, { revalidateOnFocus: false });
  const [d, setD] = useState<LoginDesign>(DEFAULT_DESIGN);
  const [links, setLinks] = useState<{ label: string; url: string }[]>([]);
  const [hi, setHi] = useState<GreetingSettings>(DEFAULT_GREETINGS);
  const [date, setDate] = useState(() => kampalaToday());
  const [page, setPage] = useState<'login' | 'signup'>('login');
  const [dark, setDark] = useState(false);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const kept = data?.draft ?? data?.live?.design ?? DEFAULT_DESIGN;
  const keptKey = JSON.stringify(kept);
  useEffect(() => { setD(kept); setLinks(kept.links); }, [keptKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const hiKey = JSON.stringify(data?.greetings);
  useEffect(() => { if (data?.greetings) setHi(data.greetings); }, [hiKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!data) return <div className="py-12 text-center"><Loader2 className="inline h-6 w-6 animate-spin text-indigo-400" /></div>;
  if (!data.success) return <p role="alert" className="text-sm text-rose-300">{data.error || 'Could not load the design.'}</p>;

  const wanted = { ...d, links };
  const draft = cleanDesign(wanted);
  const off = !data.can_edit || !!busy;
  const set = (part: Partial<LoginDesign>) => setD((x) => ({ ...x, ...part }));
  const dirty = !same(draft, kept);
  const isLive = !!data.live?.design && same(draft, data.live.design);
  const hiClean = cleanGreetings(hi);
  const hiDirty = !same(hi, data.greetings);
  const hiBad = hi.custom.length !== hiClean.custom.length;
  const year = Number(date.slice(0, 4)) || new Date().getFullYear();
  const own = (i: number, part: Partial<GreetingSettings['custom'][number]>) => setHi({ ...hi, custom: hi.custom.map((c, j) => (j === i ? { ...c, ...part } : c)) });
  const badLink = links.some((l) => (l.label.trim() || l.url.trim()) && !cleanDesign({ links: [l] }).links.length);

  const post = async (body: Record<string, unknown>, done: string) => {
    setBusy(String(body.action)); setMessage(null);
    try {
      const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not save. Try again.');
      await mutate(); setMessage({ ok: true, text: done });
    } catch (e) { setMessage({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };
  const upload = async (file: File | undefined, field: 'image' | 'logoImage') => {
    if (!file) return;
    setBusy(field); setMessage(null);
    try {
      const form = new FormData(); form.append('file', await shrink(file, field === 'image' ? 1920 : 480), 'picture');
      const r = await fetch(`${URL_}/image`, { method: 'POST', body: form });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The picture could not be saved. Try again.');
      set(field === 'image' ? { image: j.id, background: 'image' } : { logoImage: j.id, logo: 'own' });
    } catch (e) { setMessage({ ok: false, text: (e as Error).message }); } finally { setBusy(''); }
  };

  const Choice = ({ field, title }: { field: keyof typeof DESIGN_CHOICES; title: string }) => (
    <div role="group" aria-label={title}><span className={label}>{title}</span><div className="flex flex-wrap gap-1.5">
      {Object.entries(DESIGN_CHOICES[field]).map(([v, name]) => <button key={v} type="button" disabled={off} aria-pressed={d[field] === v} onClick={() => set({ [field]: v } as Partial<LoginDesign>)} className={chip(d[field] === v)}>{name}</button>)}
    </div></div>
  );
  const colour = (field: 'from' | 'to' | 'primary' | 'secondary', title: string) => (
    <label><span className={label}>{title}</span><input type="color" value={d[field]} disabled={off} onChange={(e) => set({ [field]: e.target.value })} className="h-9 w-full cursor-pointer rounded-lg border border-slate-700 bg-slate-950 p-1" /></label>
  );
  const text = (field: 'headline' | 'subtext' | 'signupHeadline' | 'signupSubtext' | 'footer', title: string, max: number) => (
    <label className="block"><span className={label}>{title}</span><input value={d[field]} maxLength={max} disabled={off} onChange={(e) => set({ [field]: e.target.value })} className={input} /></label>
  );
  const picker = (field: 'image' | 'logoImage', title: string) => (
    <label className={`${plain} ${off ? 'opacity-50' : 'cursor-pointer'}`}>{busy === field ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} {title}
      <input type="file" accept="image/png,image/jpeg,image/webp" disabled={off} className="sr-only" onChange={(e) => { void upload(e.target.files?.[0], field); e.target.value = ''; }} /></label>
  );

  return (
    <div className="space-y-4 pb-16">
      <div><h1 className="text-xl font-bold text-slate-100">Login Pages &amp; Greetings</h1><p className="text-sm text-slate-400">How the DRAIS login and sign-up pages look for everyone. Signing in works the same whatever you choose, and no school&apos;s theme changes.</p></div>
      <p className="text-sm text-slate-300">{data.live?.design ? <>Your design has been live since {when(data.live.at)}{data.live.by && `, published by ${data.live.by}`}.</> : 'The original pages are live.'}{data.draft && !(data.live?.design && same(data.draft, data.live.design)) ? ' A draft is waiting.' : ''}</p>
      {message && <p role="status" className={`text-sm ${message.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{message.text}</p>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="order-2 min-w-0 space-y-4 lg:order-1">
          <section className={card}>
            <h2 className={heading}>Layout</h2>
            <Choice field="layout" title="Arrangement" />
            {d.layout === 'split' && <Choice field="side" title="Welcome side" />}
          </section>
          {d.layout !== 'minimal' && (
            <section className={card}>
              <h2 className={heading}>Background</h2>
              <Choice field="background" title="Fill with" />
              {d.background === 'gradient' && <div className="grid grid-cols-2 gap-3">{colour('from', 'From')}{colour('to', 'To')}</div>}
              {d.background === 'image' && <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.image ? <img src={imageUrl(d.image)} alt="The background picture" className="h-28 w-full rounded-lg object-cover" /> : <p className="text-xs text-amber-300">No picture yet, so the plain background is used.</p>}
                {picker('image', d.image ? 'Change picture' : 'Add picture')}
                <label className="block"><span className={label}>Darken the picture: {d.dim}%</span><input type="range" min={40} max={85} value={d.dim} disabled={off} onChange={(e) => set({ dim: Number(e.target.value) })} className="w-full accent-indigo-500" /></label>
              </>}
            </section>
          )}
          <section className={card}>
            <h2 className={heading}>Logo and words</h2>
            <Choice field="logo" title="Logo" />
            {d.logo === 'own' && <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {d.logoImage && <img src={imageUrl(d.logoImage)} alt="The logo" className="h-10 max-w-28 object-contain" />}
              {picker('logoImage', d.logoImage ? 'Change logo' : 'Add logo')}</div>}
            {text('headline', 'Login heading', 80)}{text('subtext', 'Login text', 200)}
            {text('signupHeadline', 'Sign-up heading', 80)}{text('signupSubtext', 'Sign-up text', 200)}
          </section>
          <section className={card}>
            <h2 className={heading}>Colours and buttons</h2>
            <div className="flex flex-wrap gap-1.5">{LOOKS.map((l) => <button key={l.code} type="button" disabled={off} title={l.name} aria-label={`Colours of ${l.name}`} onClick={() => set({ primary: l.look.primary, secondary: l.look.secondary, radius: l.look.radius, from: l.look.primary, to: l.look.darkBg })} className="flex overflow-hidden rounded-md border border-slate-700">{[l.look.primary, l.look.secondary].map((c, i) => <span key={i} className="h-6 w-5" style={{ background: c }} />)}</button>)}</div>
            <div className="grid grid-cols-2 gap-3">{colour('primary', 'Main colour')}{colour('secondary', 'Second colour')}</div>
            <Choice field="button" title="Button" />
            <label className="block"><span className={label}>Rounded corners</span><input type="range" min={0} max={20} value={d.radius} disabled={off} onChange={(e) => set({ radius: Number(e.target.value) })} className="w-full accent-indigo-500" /></label>
          </section>
          <section className={card}>
            <h2 className={heading}>Below the form</h2>
            {text('footer', 'Footer text', 200)}
            <div className="space-y-2"><span className={label}>Links</span>
              {links.map((l, i) => <div key={i} className="flex gap-1.5">
                <input aria-label="Link name" placeholder="Help" value={l.label} maxLength={30} disabled={off} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className={`${input} !w-24`} />
                <input aria-label="Link address" placeholder="https://…" value={l.url} maxLength={300} disabled={off} onChange={(e) => setLinks(links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} className={input} />
                <button type="button" aria-label="Remove link" disabled={off} onClick={() => setLinks(links.filter((_, j) => j !== i))} className="px-1.5 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div>)}
              {badLink && <p className="text-xs text-amber-300">A link needs a name and an address that starts with https://, mailto:, tel: or /.</p>}
              {links.length < 4 && <button type="button" disabled={off} onClick={() => setLinks([...links, { label: '', url: '' }])} className={plain}><Plus className="h-3.5 w-3.5" /> Add link</button>}
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={d.note} disabled={off} onChange={(e) => set({ note: e.target.checked })} className="h-4 w-4 accent-indigo-500" /> Show the demo note under the login form</label>
          </section>
          <section className={card}>
            <h2 className={heading}>Greetings</h2>
            <p className="text-xs text-slate-400">On these days the login page greets people in place of the login heading, with or without a design of your own.</p>
            <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={hi.on} disabled={off} onChange={(e) => setHi({ ...hi, on: e.target.checked })} className="h-4 w-4 accent-indigo-500" /> Greet people on holidays</label>
            <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={hi.animate} disabled={off} onChange={(e) => setHi({ ...hi, animate: e.target.checked })} className="h-4 w-4 accent-indigo-500" /> Light moving decoration</label>
            {hi.on && <ul className="max-h-72 space-y-1 overflow-y-auto">{occasions(year).map((o) => <li key={o.id + o.from} className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" aria-label={o.name} checked={!hi.off.includes(o.id)} disabled={off} onChange={(e) => setHi({ ...hi, off: e.target.checked ? hi.off.filter((x) => x !== o.id) : [...hi.off, o.id] })} className="h-4 w-4 flex-shrink-0 accent-indigo-500" />
              <button type="button" onClick={() => { setDate(o.from); setPage('login'); }} title="Show it in the preview" className="min-w-0 flex-1 truncate text-start hover:underline">{o.title}</button>
              <span className="flex-shrink-0 text-slate-400">{day(o.from)}{o.to !== o.from && ` to ${day(o.to)}`}</span></li>)}</ul>}
            <p className="text-xs text-slate-400">Eid and Ramadan follow the moon and can be a day out. To greet people on another day, add your own message.</p>
            <div className="space-y-3"><span className={label}>Your own messages</span>
              {hi.custom.map((c, i) => <div key={i} className="space-y-1.5 rounded-lg border border-slate-800 p-2">
                <div className="flex gap-1.5"><input aria-label="Message" placeholder="Welcome to Term 1" maxLength={80} value={c.title} disabled={off} onChange={(e) => own(i, { title: e.target.value })} className={input} />
                  <button type="button" aria-label="Remove message" disabled={off} onClick={() => setHi({ ...hi, custom: hi.custom.filter((_, j) => j !== i) })} className="px-1.5 text-slate-400 hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div>
                <input aria-label="Second line" placeholder="Second line (optional)" maxLength={200} value={c.text} disabled={off} onChange={(e) => own(i, { text: e.target.value })} className={input} />
                <div className="grid grid-cols-2 gap-1.5"><input type="date" aria-label="First day" value={c.from} disabled={off} onChange={(e) => own(i, { from: e.target.value })} className={input} /><input type="date" aria-label="Last day" value={c.to} min={c.from} disabled={off} onChange={(e) => own(i, { to: e.target.value })} className={input} /></div>
              </div>)}
              {hiBad && <p className="text-xs text-amber-300">Each message needs words, a first day and a last day that is not earlier.</p>}
              {hi.custom.length < 20 && <button type="button" disabled={off} onClick={() => setHi({ ...hi, custom: [...hi.custom, { title: '', text: '', from: date, to: date }] })} className={plain}><Plus className="h-3.5 w-3.5" /> Add message</button>}
            </div>
            {data.can_edit && <button type="button" disabled={off || hiBad || !hiDirty} onClick={() => post({ action: 'greetings', greetings: hiClean }, 'Greetings saved. They are live now.')} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"><Save className="h-3.5 w-3.5" /> Save greetings</button>}
          </section>
        </div>

        <div className="order-1 min-w-0 space-y-4 lg:sticky lg:top-20 lg:order-2" data-no-look>
          <section className={card}>
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className={`${heading} me-auto`}>Preview</h2>
              {([['login', 'Login'], ['signup', 'Sign up']] as const).map(([v, n]) => <button key={v} type="button" aria-pressed={page === v} onClick={() => setPage(v)} className={chip(page === v)}>{n}</button>)}
              <button type="button" aria-pressed={dark} onClick={() => setDark(!dark)} title="People see light or dark as their own device is set" className={`${chip(false)} flex items-center gap-1`}>{dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />} {dark ? 'Light' : 'Dark'}</button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300"><label className="flex items-center gap-2">Show it as on <input type="date" value={date} onChange={(e) => { if (e.target.value) setDate(e.target.value); }} className={`${input} !w-auto !py-1`} /></label>
              {date !== kampalaToday() && <button type="button" onClick={() => setDate(kampalaToday())} className={plain}>Today</button>}
              {!greetingFor(date, hiClean) && <span className="text-slate-400">No greeting on this day.</span>}</div>
            <div className="flex flex-col items-start gap-4 sm:flex-row">
              <Frame name="Computer" width={1280} height={820} design={draft} page={page} dark={dark} greetings={hiClean} date={date} className="w-full min-w-0 sm:flex-[3.2]" />
              <Frame name="Phone" width={390} height={780} design={draft} page={page} dark={dark} greetings={hiClean} date={date} className="w-40 sm:w-auto sm:min-w-0 sm:flex-1" />
            </div>
          </section>
          {data.can_edit && (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={off || badLink || isLive} onClick={() => post({ action: 'publish', design: draft }, 'Published. Everyone who opens the login page sees it now.')} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">{busy === 'publish' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {isLive ? 'Live now' : 'Publish'}</button>
              <button type="button" disabled={off || badLink || !dirty} onClick={() => post({ action: 'draft', design: draft }, 'Draft saved. Visitors do not see it yet.')} className={plain}><Save className="h-3.5 w-3.5" /> Save draft</button>
              {dirty && <button type="button" disabled={off} onClick={() => { setD(kept); setLinks(kept.links); }} className={plain}><Undo2 className="h-3.5 w-3.5" /> Discard</button>}
              {data.live?.design && <button type="button" disabled={off} onClick={() => { if (confirm('Bring back the original login pages? Your design stays here as a draft.')) void post({ action: 'original' }, 'The original pages are back.'); }} className={plain}><RotateCcw className="h-3.5 w-3.5" /> Use the original pages</button>}
            </div>
          )}
          {data.past.length > 0 && (
            <section className={card}>
              <h2 className={`${heading} flex items-center gap-1.5`}><History className="h-4 w-4" /> Earlier versions</h2>
              <ul className="!mt-2 divide-y divide-slate-800">
                {data.past.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-xs text-slate-300">
                    <span className="min-w-0 flex-1">{when(v.at)}{v.by && ` · ${v.by}`}<span className="block text-slate-400">{v.design ? `${DESIGN_CHOICES.layout[v.design.layout]}: ${v.design.headline || 'no heading'}` : 'The original pages'}</span></span>
                    {v.design && <button type="button" onClick={() => { setD(v.design!); setLinks(v.design!.links); }} className={plain}><ArrowDown className="h-3.5 w-3.5" /> Open</button>}
                    {data.can_edit && <button type="button" disabled={off} onClick={() => { if (confirm('Make this version live again?')) void post({ action: 'restore', id: v.id }, 'That version is live again.'); }} className={plain}><RotateCcw className="h-3.5 w-3.5" /> Bring back</button>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** A screen of the given size, made smaller to fit. */
function Frame({ name, width, height, design, page, dark, greetings, date, className }: { greetings: GreetingSettings; date: string; name: string; width: number; height: number; design: LoginDesign; page: string; dark: boolean; className: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [scale, setScale] = useState(0.4);
  const latest = useRef({ design, page, dark, greetings, date }); latest.current = { design, page, dark, greetings, date };
  const send = () => frame.current?.contentWindow?.postMessage({ type: 'drais-login-preview', ...latest.current }, window.location.origin);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setScale(Math.min(1, e.contentRect.width / width)));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [width]);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === 'drais-login-preview-ready') send(); };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  useEffect(send, [JSON.stringify([design, greetings]), page, dark, date]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <figure className={className}>
      <div ref={box} className="w-full overflow-hidden rounded-lg border border-slate-700 bg-slate-950" style={{ height: height * scale }}>
        <iframe ref={frame} src="/theme-preview/login" title={`${name} preview`} onLoad={send} className="border-0" style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
      </div>
      <figcaption className="mt-1 text-center text-xs text-slate-400">{name}</figcaption>
    </figure>
  );
}

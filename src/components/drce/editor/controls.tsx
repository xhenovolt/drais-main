'use client';
/** Small inputs shared by the newer designer panels. */
import React, { useId, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ImagePlus, Loader2, X } from 'lucide-react';
import { REPORT_FONTS } from '@/lib/drce/fonts';
import { uploadPicture } from './upload';

const box = 'w-full text-xs border border-gray-200 dark:border-slate-600 rounded-md px-2 py-1.5 bg-white dark:bg-slate-800 text-gray-800 dark:text-gray-100';

export function Fold({ title, children, open: start = true }: { title: string; children: React.ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(start);
  return (
    <section className="border-b border-gray-100 dark:border-slate-700">
      <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)} className="w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800">
        {title}{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      </button>
      {open && <div className="px-3 pb-3 space-y-2.5">{children}</div>}
    </section>
  );
}

export function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="flex items-center gap-2"><span className="w-[84px] flex-shrink-0 text-xs text-gray-500 dark:text-gray-400">{label}</span><div className="flex-1 min-w-0">{children}</div></div>;
}

export function Color({ label, value, onChange, none }: { label: string; value?: string; onChange: (v: string | undefined) => void; none?: string }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value ?? '') ? value! : /^#[0-9a-f]{3}$/i.test(value ?? '') ? `#${[...value!.slice(1)].map(c => c + c).join('')}` : '#ffffff';
  const empty = !value || value === 'transparent';
  return (
    <Line label={label}>
      <div className="flex items-center gap-1.5">
        <label className="relative w-7 h-7 rounded-md border border-gray-300 dark:border-slate-500 flex-shrink-0 cursor-pointer overflow-hidden"
          style={{ background: empty ? 'repeating-conic-gradient(#d1d5db 0 25%, #fff 0 50%) 0 0/10px 10px' : value }}>
          <input type="color" aria-label={label} value={hex} onChange={e => onChange(e.target.value)} className="absolute inset-0 opacity-0 w-full h-full cursor-pointer" />
        </label>
        <input type="text" aria-label={`${label}, code`} value={value ?? ''} placeholder={none ?? 'As designed'} onChange={e => onChange(e.target.value || undefined)} className={`${box} font-mono`} />
        {none && !empty && <button type="button" title={none} aria-label={none} onClick={() => onChange(undefined)} className="p-1 text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"><X size={13} /></button>}
      </div>
    </Line>
  );
}

export function Slide({ label, value, min, max, step = 1, unit = '', onChange, rest }: { label: string; value: number | undefined; min: number; max: number; step?: number; unit?: string; onChange: (v: number | undefined) => void; rest: number }) {
  const v = value ?? rest;
  return (
    <Line label={label}>
      <div className="flex items-center gap-2">
        <input type="range" aria-label={label} min={min} max={max} step={step} value={v} onChange={e => onChange(Number(e.target.value))} className="flex-1 min-w-0 accent-indigo-600" />
        <input type="number" aria-label={`${label}, number`} min={min} max={max} step={step} value={value ?? ''} placeholder={String(rest)} onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
          className={`${box} !w-14 text-right tabular-nums`} />
        {unit && <span className="text-[11px] text-gray-400 w-3">{unit}</span>}
      </div>
    </Line>
  );
}

/** One press to choose, everything in view. Only long lists use a drop-down. */
export function Chips<T extends string>({ label, value, options, onChange }: { label?: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(([v, t]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}
          className={`px-2 py-1.5 text-[11px] leading-tight rounded-md border ${v === value ? 'bg-indigo-600 border-indigo-600 text-white' : 'bg-white dark:bg-slate-800 border-gray-200 dark:border-slate-600 text-gray-700 dark:text-gray-300 hover:border-indigo-400'}`}>{t}</button>
      ))}
    </div>
  );
}

export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <Line label={label}>
      {options.length <= 8 ? <Chips label={label} value={value} options={options} onChange={onChange} /> : (
        <select id={id} aria-label={label} value={value} onChange={e => onChange(e.target.value as T)} className={box}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
      )}
    </Line>
  );
}

export function Words({ label, value, onChange, lines, hint }: { label: string; value: string; onChange: (v: string) => void; lines?: boolean; hint?: string }) {
  return (
    <div>
      <Line label={label}>{lines
        ? <textarea aria-label={label} value={value} rows={3} dir="auto" onChange={e => onChange(e.target.value)} className={`${box} resize-y`} />
        : <input type="text" aria-label={label} value={value} dir="auto" onChange={e => onChange(e.target.value)} className={box} />}</Line>
      {hint && <p className="text-[11px] text-gray-400 mt-1 ml-[92px] leading-snug">{hint}</p>}
    </div>
  );
}

export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer"><input type="checkbox" checked={value} onChange={e => onChange(e.target.checked)} className="w-4 h-4 accent-indigo-600" />{label}</label>;
}

const KINDS: [string, string][] = [['plain', 'Plain'], ['classic', 'Classic'], ['strong', 'Headings'], ['handwriting', 'Handwriting']];

export function FontPick({ label = 'Font', value, onChange, inherit }: { label?: string; value?: string; onChange: (v: string | undefined) => void; inherit?: string }) {
  const [open, setOpen] = useState(false);
  const now = REPORT_FONTS.find(f => f.value === value);
  return (
    <div>
      <Line label={label}>
        <button type="button" aria-expanded={open} aria-label={label} onClick={() => setOpen(v => !v)} className={`${box} flex items-center justify-between text-left`}>
          <span className="truncate" style={value ? { fontFamily: value } : undefined}>{now?.label ?? (value ? value.split(',')[0].replace(/"/g, '') : inherit ?? 'Choose')}</span><ChevronDown size={12} />
        </button>
      </Line>
      {open && (
        <div className="mt-1.5 max-h-64 overflow-y-auto rounded-md border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-800">
          {inherit && <button type="button" onClick={() => { onChange(undefined); setOpen(false); }} className="w-full text-left px-3 py-2 text-xs text-gray-500 hover:bg-gray-50 dark:hover:bg-slate-700">{inherit}</button>}
          {KINDS.map(([k, t]) => (
            <div key={k}>
              <div className="px-3 pt-2 pb-0.5 text-[11px] text-gray-400">{t}</div>
              {REPORT_FONTS.filter(f => f.kind === k).map(f => (
                <button key={f.label} type="button" onClick={() => { onChange(f.value); setOpen(false); }} style={{ fontFamily: f.value }}
                  className={`w-full text-left px-3 py-1.5 text-[15px] ${f.value === value ? 'bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-200' : 'text-gray-800 dark:text-gray-100 hover:bg-gray-50 dark:hover:bg-slate-700'}`}>{f.label}</button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PicturePick({ label = 'Picture', value, onChange }: { label?: string; value?: string | null; onChange: (v: string | undefined) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Line label={label}>
      <input ref={ref} type="file" accept="image/*" aria-label={`${label}, choose a file`} className="hidden" onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        setBusy(true); const url = await uploadPicture(f); setBusy(false); if (url) onChange(url);
      }} />
      <div className="flex items-center gap-1.5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {value && <img src={value} alt="" className="w-8 h-8 rounded object-contain border border-gray-200 dark:border-slate-600 bg-white" />}
        <button type="button" disabled={busy} onClick={() => ref.current?.click()} className={`${box} flex items-center justify-center gap-1.5 hover:bg-gray-50 dark:hover:bg-slate-700`}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}{busy ? 'Uploading' : value ? 'Change' : 'Upload'}
        </button>
        {value && <button type="button" aria-label="Remove picture" title="Remove picture" onClick={() => onChange(undefined)} className="p-1 text-gray-400 hover:text-rose-600"><X size={13} /></button>}
      </div>
    </Line>
  );
}

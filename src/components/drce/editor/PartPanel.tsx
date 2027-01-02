'use client';
/** Words and look of one small part: a heading, the word TOTAL, one label, one column of values. */
import React, { useEffect, useState } from 'react';
import { ClipboardPaste, Copy, Eye, EyeOff, RotateCcw } from 'lucide-react';
import type { DRCEMutation, DRCEPart, DRCESection } from '@/lib/drce/schema';
import { partName } from '@/lib/drce/parts';
import { Check, Color, Fold, Pick, Slide, Words } from './controls';
import { partMutation, parts, usePickedPart } from './partStore';

let copied: Omit<DRCEPart, 'text' | 'hide'> | null = null;
const btn = 'flex-1 inline-flex items-center justify-center gap-1.5 text-xs text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-slate-600 rounded-md py-1.5 hover:bg-gray-50 dark:hover:bg-slate-700 disabled:opacity-40';

export function PartPanel({ section, onMutate }: { section: DRCESection; onMutate: (m: DRCEMutation) => void }) {
  const picked = usePickedPart();
  const [list, setList] = useState<{ key: string; text: string; piece?: string }[]>([]);
  const [, again] = useState(0);
  const mine = picked?.sectionId === section.id && picked.key ? picked : null;
  // What can be changed is what the page shows now, hidden parts included.
  useEffect(() => {
    const t = setTimeout(() => {
      const seen = new Map<string, { text: string; piece?: string }>();
      document.querySelectorAll<HTMLElement>(`[data-drce-section-id="${CSS.escape(section.id)}"] [data-drce-part]`).forEach(el => {
        if (el.closest('[data-drce-section-id]')?.getAttribute('data-drce-section-id') !== section.id) return;
        const k = el.dataset.drcePart!; if (!seen.has(k)) seen.set(k, { text: el.dataset.drcePartText ?? '', piece: el.closest<HTMLElement>('[data-drce-piece]')?.dataset.drcePiece });
      });
      setList([...seen].map(([key, v]) => ({ key, ...v })));
    }, 60);
    return () => clearTimeout(t);
  }, [section]);
  if (!list.length) return null;

  const p: DRCEPart = (mine && section.frame?.parts?.[mine.key]) || {};
  const kind = mine?.key.split(':')[0];
  const set = (patch: Partial<DRCEPart>) => mine && onMutate(partMutation(section, mine.key, patch));
  const column = kind === 'cell', sized = kind === 'photo' || kind === 'code' || mine?.key === 'school:logo';
  const wordy = mine && !column && !['value', 'photo', 'code'].includes(kind!) && mine.key !== 'school:logo';
  const col = (key: string) => (section.type === 'results_table' ? section.columns.find(c => c.id === key.split(':')[1])?.header : undefined);
  const named = (i: { key: string; text: string }) => { const t = (i.key.startsWith('cell:') ? col(i.key) : i.text || col(i.key)) || ''; return t ? `${partName(i.key)}: ${t}` : partName(i.key); };
  return (
    <div>
      <Fold title="One small part">
        {!mine && <p className="text-xs text-gray-600 dark:text-gray-300">{list.some(i => i.piece) ? 'Drag any part on the page to where you want it. Click it to change it.' : 'Click a word on the page to change it.'}</p>}
        {section.frame?.loose && <button type="button" className={`${btn} w-full`} onClick={() => { parts.pick(null); onMutate({ type: 'SET_FRAME', sectionId: section.id, frame: { loose: undefined, looseH: undefined } }); }}><RotateCcw size={12} /> Put every part back in line</button>}
        {mine ? (
          <div className="flex items-center justify-between gap-2 text-xs"><b className="truncate text-gray-800 dark:text-gray-100">{named(list.find(i => i.key === mine.key) ?? mine)}</b><button type="button" className="text-indigo-600 dark:text-indigo-400 whitespace-nowrap py-1" onClick={() => parts.pick(null)}>All parts</button></div>
        ) : (
          <ul className="max-h-44 overflow-y-auto -mx-1">
            {list.map(i => {
              const off = !!section.frame?.parts?.[i.key]?.hide;
              return (
                <li key={i.key} className="flex items-center rounded hover:bg-gray-50 dark:hover:bg-slate-800">
                  <button type="button" className={`flex-1 min-w-0 truncate text-left text-xs px-1 py-1.5 ${off ? 'text-gray-400 line-through' : 'text-gray-700 dark:text-gray-200'}`} onClick={() => parts.pick({ sectionId: section.id, ...i })}>{named(i)}</button>
                  <button type="button" aria-label={`${off ? 'Show' : 'Hide'} ${named(i)}`} aria-pressed={off} className="p-1.5 text-gray-500 hover:text-gray-800 dark:hover:text-gray-100" onClick={() => onMutate(partMutation(section, i.key, { hide: off ? undefined : true }))}>{off ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                </li>
              );
            })}
          </ul>
        )}
        {mine && (
          <div className="space-y-2 pt-1">
            {wordy && <Words label="Words" value={p.text ?? list.find(i => i.key === mine.key)?.text ?? mine.text} onChange={v => set({ text: v === (list.find(i => i.key === mine.key)?.text ?? mine.text) ? undefined : v })} />}
            <button type="button" className={`${btn} w-full`} onClick={() => set({ hide: p.hide ? undefined : true })}>{p.hide ? <><Eye size={12} /> Show it again</> : <><EyeOff size={12} /> Hide only this</>}</button>
            {!sized && <>
              <Slide label="Letter size" value={p.size} rest={11} min={5} max={48} step={0.5} onChange={v => set({ size: v })} />
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <Check label="Bold" value={p.bold === true} onChange={v => set({ bold: v })} />
                <Check label="Slanted" value={p.italic === true} onChange={v => set({ italic: v })} />
                <Check label="Underline" value={p.underline === true} onChange={v => set({ underline: v || undefined })} />
                <Check label="CAPITALS" value={p.upper === true} onChange={v => set({ upper: v })} />
              </div>
              <Color label="Letters" value={p.color} none="As the rest" onChange={v => set({ color: v })} />
              <Color label="Behind" value={p.bg} none="As the rest" onChange={v => set({ bg: v })} />
              <Pick label="Side" value={p.align ?? 'auto'} options={[['auto', 'As the rest'], ['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} onChange={v => set({ align: v === 'auto' ? undefined : v as DRCEPart['align'] })} />
              <Slide label="Space, sides" value={p.padX} rest={4} min={0} max={40} onChange={v => set({ padX: v })} />
              <Slide label="Space, ends" value={p.padY} rest={2} min={0} max={40} onChange={v => set({ padY: v })} />
              <Slide label="Height" value={p.h} rest={0} min={0} max={200} onChange={v => set({ h: v || undefined })} />
            </>}
            {kind === 'photo' && <><Slide label="Width" value={p.w} rest={84} min={30} max={260} onChange={v => set({ w: v })} /><Slide label="Height" value={p.h} rest={96} min={30} max={320} onChange={v => set({ h: v })} /></>}
            {kind !== 'code' && <Pick label="Border" value={p.line ?? 'auto'} options={[['auto', 'As the rest'], ['none', 'None'], ['solid', 'Line'], ['dashed', 'Dashes'], ['dotted', 'Dots'], ['double', 'Double']]} onChange={v => set(v === 'auto' ? { line: undefined, lineWidth: undefined, lineColor: undefined } : { line: v as DRCEPart['line'] })} />}
            {p.line && p.line !== 'none' && <><Slide label="Thickness" value={p.lineWidth} rest={1} min={1} max={8} onChange={v => set({ lineWidth: v })} /><Color label="Line colour" value={p.lineColor} onChange={v => set({ lineColor: v })} /></>}
            <div className="flex gap-2">
              <button type="button" className={btn} onClick={() => { const { text: _t, hide: _h, ...look } = p; copied = look; again(n => n + 1); }}><Copy size={12} /> Copy look</button>
              <button type="button" className={btn} disabled={!copied} onClick={() => copied && set(copied)}><ClipboardPaste size={12} /> Paste look</button>
            </div>
            {Object.keys(p).length > 0 && <button type="button" className={`${btn} w-full`} onClick={() => onMutate(partMutation(section, mine.key, null))}><RotateCcw size={12} /> Put this part back</button>}
          </div>
        )}
      </Fold>
    </div>
  );
}

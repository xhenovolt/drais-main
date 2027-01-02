'use client';
/** Look and place — the same controls for every kind of section. */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { DRCEFrame, DRCEMutation, DRCESection } from '@/lib/drce/schema';
import { Check, Color, Fold, FontPick, Pick, PicturePick, Slide } from './controls';

export function FramePanel({ section, onMutate }: { section: DRCESection; onMutate: (m: DRCEMutation) => void }) {
  const f = section.frame ?? {};
  const set = (frame: Partial<DRCEFrame>) => onMutate({ type: 'SET_FRAME', sectionId: section.id, frame });
  const free = f.place === 'free';
  const sides = f.borderSides?.length ? f.borderSides : (['top', 'right', 'bottom', 'left'] as const);
  const dressed = Object.keys(f).some(k => !['place', 'x', 'y', 'w', 'h', 'grow', 'side', 'locked', 'parts', 'loose', 'looseH'].includes(k));
  return (
    <div className="border-t border-gray-100 dark:border-slate-700">
      <Fold title="Box and background">
        <Color label="Background" value={f.bg} none="None" onChange={v => set(v ? { bg: v } : { bg: undefined, bg2: undefined, bgAngle: undefined })} />
        {f.bg && <Color label="Fades into" value={f.bg2} none="One colour only" onChange={v => set({ bg2: v })} />}
        {f.bg2 && <Slide label="Direction" value={f.bgAngle} rest={90} min={0} max={360} step={15} unit="°" onChange={v => set({ bgAngle: v })} />}
        <PicturePick label="Picture behind" value={f.bgImage} onChange={v => set({ bgImage: v })} />
        {f.bgImage && <Pick label="Picture" value={f.bgFit ?? 'cover'} options={[['cover', 'Fill'], ['contain', 'Whole'], ['repeat', 'Repeat']]} onChange={v => set({ bgFit: v })} />}
        <Slide label="Border" value={f.borderWidth} rest={0} min={0} max={12} onChange={v => set({ borderWidth: v || undefined })} />
        {!!f.borderWidth && (
          <>
            <Color label="Border colour" value={f.borderColor} onChange={v => set({ borderColor: v })} />
            <Pick label="Border line" value={f.borderStyle ?? 'solid'} options={[['solid', 'Solid'], ['dashed', 'Dashes'], ['dotted', 'Dots'], ['double', 'Double']]} onChange={v => set({ borderStyle: v })} />
            <div className="flex flex-wrap gap-x-3 gap-y-1 ml-[92px]">
              {(['top', 'right', 'bottom', 'left'] as const).map(s => (
                <Check key={s} label={s[0].toUpperCase() + s.slice(1)} value={sides.includes(s)} onChange={on => { const n = on ? [...sides, s] : sides.filter(x => x !== s); if (n.length) set({ borderSides: n.length === 4 ? undefined : [...n] }); }} />
              ))}
            </div>
          </>
        )}
        <Slide label="Round corners" value={f.radius} rest={0} min={0} max={40} onChange={v => set({ radius: v || undefined })} />
        <Pick label="Shadow" value={f.shadow ?? 'none'} options={[['none', 'None'], ['soft', 'Soft'], ['medium', 'Medium'], ['strong', 'Strong']]} onChange={v => set({ shadow: v === 'none' ? undefined : v })} />
        <Slide label="See-through" value={f.opacity == null ? undefined : Math.round((1 - f.opacity) * 100)} rest={0} min={0} max={95} unit="%" onChange={v => set({ opacity: v ? 1 - v / 100 : undefined })} />
      </Fold>
      <Fold title="Letters" open={false}>
        <FontPick value={f.font} inherit="Same as the page" onChange={v => set({ font: v })} />
        <Slide label="Size of all" value={f.scale == null ? undefined : Math.round(f.scale * 100)} rest={100} min={50} max={200} step={5} unit="%" onChange={v => set({ scale: !v || v === 100 ? undefined : v / 100 })} />
        <Slide label="Letter gap" value={f.letterSpacing} rest={0} min={-1} max={10} step={0.5} onChange={v => set({ letterSpacing: v || undefined })} />
        <Slide label="Line height" value={f.lineHeight} rest={1.2} min={0.9} max={2.5} step={0.1} onChange={v => set({ lineHeight: v })} />
      </Fold>
      <Fold title="Size and space" open={false}>
        {f.grow == null && <Slide label="Width" value={typeof f.w === 'number' ? f.w : undefined} rest={700} min={60} max={1100} step={5} onChange={v => set({ w: v, ...(v ? {} : { side: undefined }) })} />}
        {!free && f.w != null && <Pick label="Where" value={f.side ?? 'left'} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} onChange={v => set({ side: v === 'left' ? undefined : v })} />}
        {f.grow != null && <Slide label="Share of row" value={f.grow} rest={1} min={0.2} max={6} step={0.1} onChange={v => set({ grow: v ?? 1 })} />}
        <Slide label="Height, least" value={f.h} rest={0} min={0} max={600} step={5} onChange={v => set({ h: v || undefined })} />
        <Slide label="Inside, sides" value={f.padX} rest={0} min={0} max={60} onChange={v => set({ padX: v })} />
        <Slide label="Inside, ends" value={f.padY} rest={0} min={0} max={60} onChange={v => set({ padY: v })} />
        {!free && <Slide label="Space above" value={f.spaceTop} rest={0} min={-30} max={80} onChange={v => set({ spaceTop: v })} />}
        {!free && <Slide label="Space below" value={f.spaceBottom} rest={0} min={-30} max={80} onChange={v => set({ spaceBottom: v })} />}
        {!free && f.grow == null && <Check label="Start on a new sheet of paper" value={!!f.newSheet} onChange={v => set({ newSheet: v || undefined })} />}
        {!free && f.grow == null && <Check label="May continue on the next sheet" value={!!f.split} onChange={v => set({ split: v || undefined })} />}
        <Slide label="Turn" value={f.rotate} rest={0} min={-180} max={180} unit="°" onChange={v => set({ rotate: v || undefined })} />
      </Fold>
      {dressed && (
        <div className="p-3">
          <button type="button" className="w-full flex items-center justify-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-slate-600 rounded-md py-1.5 hover:bg-gray-50 dark:hover:bg-slate-800"
            onClick={() => set(Object.fromEntries(Object.keys(f).filter(k => !['place', 'x', 'y', 'w', 'h', 'grow', 'side', 'locked', 'parts', 'loose', 'looseH'].includes(k)).map(k => [k, undefined])))}>
            <RotateCcw size={12} /> Remove these looks
          </button>
        </div>
      )}
    </div>
  );
}

'use client';
/** Settings for the sections added with the designer, and the extra looks of the results table. */
import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { DRCEChartSection, DRCEColorRule, DRCEMutation, DRCEPictureSection, DRCEResultsTableSection, DRCESection, DRCEStatCardsSection } from '@/lib/drce/schema';
import { newId, newItemId } from '@/lib/drce/ids';
import { Check, Color, Fold, Pick, PicturePick, Slide, Words } from './controls';

type Emit = (m: DRCEMutation) => void;
const styler = (id: string, emit: Emit) => (path: string, value: unknown) => emit({ type: 'SET_SECTION_STYLE', sectionId: id, path, value });
const propper = (id: string, emit: Emit) => (path: string, value: unknown) => emit({ type: 'SET_SECTION_PROP', sectionId: id, path, value });

export function PicturePanel({ section: s, onMutate }: { section: DRCEPictureSection; onMutate: Emit }) {
  const st = styler(s.id, onMutate), pr = propper(s.id, onMutate);
  return (
    <Fold title="Picture">
      <Pick label="Shows" value={(s.binding ?? '') as string} options={[['', 'An uploaded picture'], ['student.photoUrl', 'The learner’s photo'], ['meta.logoUrl', 'The school logo']]} onChange={v => pr('binding', v || undefined)} />
      <PicturePick label={s.binding ? 'If missing' : 'Picture'} value={s.src} onChange={v => pr('src', v ?? '')} />
      <Slide label="Width" value={s.style.width} rest={120} min={20} max={760} onChange={v => st('width', v)} />
      <Slide label="Height" value={s.style.height} rest={120} min={20} max={900} onChange={v => st('height', v)} />
      <Pick label="Shape" value={s.style.mask ?? 'none'} options={[['none', 'Square'], ['rounded', 'Rounded'], ['circle', 'Round']]} onChange={v => st('mask', v)} />
      <Pick label="Fit" value={s.style.fit ?? 'contain'} options={[['contain', 'Whole'], ['cover', 'Fill'], ['stretch', 'Stretch']]} onChange={v => st('fit', v)} />
      <Pick label="Where" value={s.style.align ?? 'center'} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} onChange={v => st('align', v)} />
      <Slide label="Border" value={s.style.borderWidth} rest={0} min={0} max={12} onChange={v => st('borderWidth', v)} />
      {!!s.style.borderWidth && <Color label="Border colour" value={s.style.borderColor} onChange={v => st('borderColor', v)} />}
    </Fold>
  );
}

const SCORES: ['total' | 'endTermScore' | 'midTermScore', string][] = [['total', 'Total'], ['endTermScore', 'End of term'], ['midTermScore', 'Mid-term']];

export function ChartPanel({ section: s, onMutate }: { section: DRCEChartSection; onMutate: Emit }) {
  const st = styler(s.id, onMutate), pr = propper(s.id, onMutate);
  return (
    <Fold title="Chart">
      <Words label="Title" value={s.title ?? ''} onChange={v => pr('title', v)} />
      <Pick label="Kind" value={s.kind} options={[['bars', 'Bars'], ['columns', 'Columns'], ['line', 'Line'], ['web', 'Web'], ['rings', 'Rings']]} onChange={v => pr('kind', v)} />
      <Pick label="Shows" value={s.metric} options={SCORES} onChange={v => pr('metric', v)} />
      {s.kind !== 'rings' && <Pick label="Beside" value={(s.compare ?? '') as string} options={[['', 'Nothing'], ...SCORES.filter(x => x[0] !== s.metric)] as [string, string][]} onChange={v => pr('compare', v)} />}
      <Color label="Colour" value={s.style.color} onChange={v => st('color', v)} />
      {s.compare && <Color label="Second" value={s.style.compareColor} onChange={v => st('compareColor', v)} />}
      {s.kind !== 'bars' && s.kind !== 'rings' && <Slide label="Height" value={s.style.height} rest={170} min={90} max={480} step={5} onChange={v => st('height', v)} />}
      <Slide label="Out of" value={s.style.max} rest={100} min={10} max={300} step={5} onChange={v => st('max', v)} />
      <Slide label="Letter size" value={s.style.fontSize} rest={10} min={7} max={18} onChange={v => st('fontSize', v)} />
      <Check label="Show the marks" value={s.style.showValues !== false} onChange={v => st('showValues', v)} />
    </Fold>
  );
}

const FIGURES: [string, string][] = [
  ['Position in class', '{assessment.classPosition}'], ['Position in stream', '{assessment.streamPosition}'], ['Learners in class', '{assessment.totalStudents}'],
  ['Aggregates', '{assessment.aggregates}'], ['Division', '{assessment.division}'], ['Class', '{student.className}'], ['Admission number', '{student.admissionNo}'],
];

export function StatCardsPanel({ section: s, onMutate }: { section: DRCEStatCardsSection; onMutate: Emit }) {
  const st = styler(s.id, onMutate);
  const items = s.items ?? [];
  const save = (x: typeof items) => onMutate({ type: 'SET_SECTION_PROP', sectionId: s.id, path: 'items', value: x });
  return (
    <>
      <Fold title="Cards">
        {items.map((it, i) => (
          <div key={it.id} className="rounded-md border border-gray-200 dark:border-slate-600 p-2 space-y-1.5">
            <Words label="Under it" value={it.label} onChange={v => save(items.map(x => (x.id === it.id ? { ...x, label: v } : x)))} />
            <Pick label="Figure" value={FIGURES.some(f => f[1] === it.value) ? it.value : 'own'} options={[...FIGURES.map(f => [f[1], f[0]] as [string, string]), ['own', 'My own words']]}
              onChange={v => save(items.map(x => (x.id === it.id ? { ...x, value: v === 'own' ? '' : v, label: FIGURES.find(f => f[1] === v)?.[0] ?? x.label } : x)))} />
            {!FIGURES.some(f => f[1] === it.value) && <Words label="Words" value={it.value} onChange={v => save(items.map(x => (x.id === it.id ? { ...x, value: v } : x)))} />}
            <div className="flex justify-end gap-2 text-[11px]">
              {i > 0 && <button type="button" className="text-gray-500 hover:text-gray-800 dark:hover:text-gray-200" onClick={() => { const a = [...items]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; save(a); }}>Move earlier</button>}
              <button type="button" aria-label={`Remove ${it.label}`} className="text-rose-600 flex items-center gap-1" onClick={() => save(items.filter(x => x.id !== it.id))}><Trash2 size={11} />Remove</button>
            </div>
          </div>
        ))}
        <button type="button" className="w-full flex items-center justify-center gap-1 text-xs border border-dashed border-indigo-300 rounded-md py-1.5 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
          onClick={() => { const f = FIGURES.find(x => !items.some(i => i.value === x[1])) ?? FIGURES[0]; save([...items, { id: newItemId(), label: f[0], value: f[1] }]); }}><Plus size={12} />Add a card</button>
      </Fold>
      <Fold title="Card look">
        <Pick label="Kind" value={s.style.look ?? 'line-top'} options={[['plain', 'Plain box'], ['line-top', 'Line on top'], ['line-left', 'Line at the side'], ['filled', 'Filled with colour']]} onChange={v => st('look', v)} />
        <Color label="Colour" value={s.style.accent} onChange={v => st('accent', v)} />
        <Color label="Card" value={s.style.background} onChange={v => st('background', v)} />
        <Color label="Figure" value={s.style.valueColor} onChange={v => st('valueColor', v)} />
        <Slide label="Figure size" value={s.style.valueFontSize} rest={17} min={10} max={44} onChange={v => st('valueFontSize', v)} />
        <Slide label="Words size" value={s.style.labelFontSize} rest={9.5} min={7} max={18} step={0.5} onChange={v => st('labelFontSize', v)} />
        <Slide label="In one row" value={s.style.perRow} rest={items.length || 1} min={1} max={8} onChange={v => st('perRow', v)} />
        <Slide label="Gap" value={s.style.gap} rest={8} min={0} max={30} onChange={v => st('gap', v)} />
        <Slide label="Round corners" value={s.style.radius} rest={6} min={0} max={30} onChange={v => st('radius', v)} />
        <Pick label="Words" value={s.style.align ?? 'center'} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right']]} onChange={v => st('align', v)} />
      </Fold>
    </>
  );
}

export function NarrativePanel({ section: s, onMutate }: { section: Extract<DRCESection, { type: 'narrative_block' }>; onMutate: Emit }) {
  const st = styler(s.id, onMutate), x = (s.style ?? {}) as Record<string, string | number | undefined>;
  const put = (path: string) => (v: string) => onMutate({ type: 'SET_SECTION_CONTENT', sectionId: s.id, path, value: v });
  return (
    <Fold title="Paragraph">
      <Words label="Words" lines value={s.content?.text ?? ''} onChange={put('text')} hint="Words in curly brackets, like {student.firstName}, are filled in for each learner." />
      <Pick label="Lines up" value={(x.textAlign ?? 'left') as string} options={[['left', 'Left'], ['center', 'Middle'], ['right', 'Right'], ['justify', 'Both sides']]} onChange={v => st('textAlign', v)} />
      <Check label="Slanted letters" value={x.fontStyle === 'italic'} onChange={v => st('fontStyle', v ? 'italic' : 'normal')} />
      <Color label="Letters" value={x.color as string} onChange={v => st('color', v)} />
      <Color label="Background" value={x.background as string} none="None" onChange={v => st('background', v ?? 'transparent')} />
      <Slide label="Letter size" value={x.fontSize as number} rest={12} min={7} max={40} onChange={v => st('fontSize', v)} />
    </Fold>
  );
}

const TABLES: [string, Record<string, unknown>][] = [
  ['Full lines', { lines: 'grid', stripe: undefined, rowPadding: undefined }],
  ['Lines between rows', { lines: 'rows', stripe: undefined, rowPadding: 5 }],
  ['Striped rows', { lines: 'none', stripe: '#f1f5f9', rowPadding: 5 }],
  ['Striped with lines', { lines: 'rows', stripe: '#f6f7f9', rowPadding: 5 }],
  ['Lines between columns', { lines: 'columns', stripe: undefined, rowPadding: 5 }],
  ['No lines', { lines: 'none', stripe: undefined, rowPadding: 4 }],
];

export function TableLookPanel({ section: s, onMutate }: { section: DRCEResultsTableSection; onMutate: Emit }) {
  const t = s.style, st = styler(s.id, onMutate), rules = t.colorRules ?? [];
  const save = (r: DRCEColorRule[]) => st('colorRules', r.length ? r : undefined);
  const edit = (id: string, x: Partial<DRCEColorRule>) => save(rules.map(r => (r.id === id ? { ...r, ...x } : r)));
  return (
    <>
      <Fold title="Table look">
        <div className="grid grid-cols-3 gap-1.5">
          {TABLES.map(([name, x]) => {
            const on = t.lines === x.lines && Boolean(t.stripe) === Boolean(x.stripe);
            return (
              <button key={name} type="button" aria-pressed={on} onClick={() => onMutate({ type: 'BATCH', mutations: Object.entries(x).map(([path, value]) => ({ type: 'SET_SECTION_STYLE', sectionId: s.id, path, value })) })}
                className={`rounded-md border p-1.5 ${on ? 'border-indigo-600' : 'border-gray-200 dark:border-slate-600 hover:border-gray-400'}`}>
                <span className="block bg-white"><span className="block h-2.5" style={{ background: t.headerBackground || '#e5e7eb' }} />
                  {[0, 1, 2].map(i => <span key={i} className="flex h-2.5" style={{ background: i % 2 && x.stripe ? '#dbe2ea' : '#fff', borderBottom: x.lines === 'grid' || x.lines === 'rows' ? '1px solid #94a3b8' : undefined }}>
                    {[0, 1, 2].map(c => <span key={c} className="flex-1" style={{ borderRight: (x.lines === 'grid' || (x.lines === 'columns' && c < 2)) ? '1px solid #94a3b8' : undefined, borderLeft: x.lines === 'grid' && !c ? '1px solid #94a3b8' : undefined }} />)}
                  </span>)}
                </span>
                <span className="block text-[10px] leading-tight mt-1 text-gray-600 dark:text-gray-300">{name}</span>
              </button>
            );
          })}
        </div>
        <Color label="Head" value={t.headerBackground} onChange={v => st('headerBackground', v ?? '#ffffff')} />
        <Color label="Head letters" value={t.headerColor} onChange={v => st('headerColor', v)} />
        <Color label="Row letters" value={t.rowColor} onChange={v => st('rowColor', v)} />
        <Color label="Stripe" value={t.stripe || undefined} none="None" onChange={v => st('stripe', v)} />
        <Color label="Lines" value={t.lineColor} onChange={v => onMutate({ type: 'BATCH', mutations: [{ type: 'SET_SECTION_STYLE', sectionId: s.id, path: 'lineColor', value: v }, ...(t.lines ? [] : [{ type: 'SET_SECTION_STYLE' as const, sectionId: s.id, path: 'lines', value: 'grid' }])] })} />
        <Color label="Totals row" value={t.totalsBackground} onChange={v => st('totalsBackground', v)} />
        <Color label="Totals letters" value={t.totalsColor} onChange={v => st('totalsColor', v)} />
        <Slide label="Row height" value={t.rowPadding} rest={t.padding ?? 4} min={0} max={18} onChange={v => st('rowPadding', v)} />
        <Check label="Subject names in bold" value={Boolean(t.firstColumnBold)} onChange={v => st('firstColumnBold', v || undefined)} />
      </Fold>
      <Fold title="Colour by mark or grade" open={rules.length > 0}>
        {rules.map((r, i) => (
          <div key={r.id} className="rounded-md border border-gray-200 dark:border-slate-600 p-2 space-y-1.5">
            <Pick label="When the" value={r.grades != null ? 'grade' : 'mark'} options={[['mark', 'Mark is'], ['grade', 'Grade is']]} onChange={v => edit(r.id, v === 'grade' ? { grades: 'D1, D2', from: undefined, to: undefined } : { grades: undefined, from: 80, to: 100 })} />
            {r.grades != null ? <Words label="One of" value={r.grades} onChange={v => edit(r.id, { grades: v })} /> : (
              <div className="flex items-center gap-2 ml-[92px] text-xs text-gray-500">
                <input type="number" aria-label="From mark" value={r.from ?? ''} onChange={e => edit(r.id, { from: e.target.value === '' ? undefined : Number(e.target.value) })} className="w-16 border border-gray-200 dark:border-slate-600 rounded px-2 py-1 bg-white dark:bg-slate-800" /> to
                <input type="number" aria-label="To mark" value={r.to ?? ''} onChange={e => edit(r.id, { to: e.target.value === '' ? undefined : Number(e.target.value) })} className="w-16 border border-gray-200 dark:border-slate-600 rounded px-2 py-1 bg-white dark:bg-slate-800" />
              </div>
            )}
            <Pick label="In" value={r.columnId} options={[['*', r.grades != null ? 'Every grade column' : 'Every marks column'], ...s.columns.map(c => [c.id, c.header || 'Column'] as [string, string])]} onChange={v => edit(r.id, { columnId: v })} />
            <Color label="Letters" value={r.color} onChange={v => edit(r.id, { color: v })} />
            <Color label="Behind" value={r.background} none="None" onChange={v => edit(r.id, { background: v })} />
            <div className="flex items-center justify-between"><Check label="As a small badge" value={Boolean(r.pill)} onChange={v => edit(r.id, { pill: v })} />
              <button type="button" aria-label={`Remove rule ${i + 1}`} className="text-[11px] text-rose-600 flex items-center gap-1" onClick={() => save(rules.filter(x => x.id !== r.id))}><Trash2 size={11} />Remove</button></div>
          </div>
        ))}
        {!rules.length && (
          <button type="button" className="w-full text-xs border border-gray-200 dark:border-slate-600 rounded-md py-1.5 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-slate-800"
            onClick={() => save([
              { id: newId('cl'), columnId: '*', grades: 'D1, D2', color: '#166534', background: '#dcfce7', pill: true },
              { id: newId('cl'), columnId: '*', grades: 'C3, C4, C5, C6', color: '#1e40af', background: '#dbeafe', pill: true },
              { id: newId('cl'), columnId: '*', grades: 'P7, P8', color: '#92400e', background: '#fef3c7', pill: true },
              { id: newId('cl'), columnId: '*', grades: 'F9', color: '#991b1b', background: '#fee2e2', pill: true },
            ])}>Start with D1 to F9 badges</button>
        )}
        <button type="button" className="w-full flex items-center justify-center gap-1 text-xs border border-dashed border-indigo-300 rounded-md py-1.5 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
          onClick={() => save([...rules, { id: newId('cl'), columnId: '*', from: 80, to: 100, color: '#166534', bold: true }])}><Plus size={12} />Add a rule</button>
      </Fold>
    </>
  );
}

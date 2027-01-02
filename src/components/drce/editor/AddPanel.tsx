'use client';
/** Everything that can be put on a page. Press and drag it there, or click it. */
import React, { useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { DRCEDocument, DRCESection, DRCEShape } from '@/lib/drce/schema';
import type { Adding } from './stage/Stage';
import { SECTION_ICONS, SECTION_LABELS, buildNewSection } from './sectionFactory';
import { READY_SHAPES, makeReadyShape, readyNodes } from '@/lib/drce/readyShapes';
import { nodesToPathD } from '@/lib/drce/paths';
import { newShapeId } from '@/lib/drce/ids';
import { uploadPicture } from './upload';

interface Item { id: string; name: string; words?: string; icon: React.ReactNode; add: Adding }

const sec = (type: string, name = SECTION_LABELS[type] ?? type, patch?: (s: DRCESection) => DRCESection, id = type): Item =>
  ({ id, name, icon: <span className="text-lg leading-none">{SECTION_ICONS[type] ?? '📄'}</span>, add: { kind: 'section', label: name, make: () => (patch ? patch(buildNewSection(type)) : buildNewSection(type)) } });

export function AddPanel({ doc, onStart }: { doc: DRCEDocument; onStart: (a: Adding) => void }) {
  const [q, setQ] = useState('');
  const color = doc.theme.primaryColor || '#1e3a8a';
  const fileRef = useRef<HTMLInputElement>(null);

  const groups = useMemo(() => {
    const basic = { fill: color, stroke: color, strokeWidth: 0, opacity: 1, rotation: 0 };
    const draw = (id: string, name: string, icon: React.ReactNode, make: (x: number, y: number) => DRCEShape, words?: string): Item => ({ id, name, icon, words, add: { kind: 'shape', label: name, make } });
    const text = (id: string, name: string, content: string, x: Partial<Extract<DRCEShape, { type: 'text' }>>, w: number, h: number): Item =>
      draw(id, name, <span className="font-semibold" style={{ fontSize: Math.min(20, x.fontSize ?? 14), fontFamily: x.fontFamily }}>Aa</span>, (X, Y) => ({ id: newShapeId(), type: 'text', x: X, y: Y, w, h, content, fontSize: 14, color: '#1f2937', background: 'transparent', bold: false, italic: false, align: 'left', rotation: 0, ...x } as DRCEShape), 'words letters');
    const svg = (el: React.ReactNode) => <svg width="26" height="26" viewBox="0 0 26 26">{el}</svg>;
    const pic = (id: string, name: string, binding: string, mask: 'circle' | 'rounded' | 'none') =>
      sec('picture', name, s => ({ ...s, binding, style: { width: 96, height: 96, fit: mask === 'none' ? 'contain' : 'cover', align: 'center', mask } } as unknown as DRCESection), id);
    const chart = (kind: string, name: string) => sec('chart', name, s => ({ ...s, kind } as DRCESection), `chart-${kind}`);
    const columns = (n: number) => sec('container', `${n} columns`, s => ({ ...s, style: { layout: 'row', gap: 12, align: 'stretch' }, children: Array.from({ length: n }, (_, i) => ({
      ...buildNewSection('narrative_block', i), content: { text: 'Write here' }, frame: { grow: 1 },
    })) } as unknown as DRCESection), `columns-${n}`);

    return [
      { name: 'Learner and school', items: [sec('header'), sec('student_info'), pic('pic-learner', 'Learner photo', 'student.photoUrl', 'rounded'), pic('pic-logo', 'School logo', 'meta.logoUrl', 'none'), sec('header_block', 'One school detail')] },
      { name: 'Results', items: [sec('results_table'), sec('stat_cards'), sec('assessment'), sec('grade_table'), chart('bars', 'Bars chart'), chart('columns', 'Columns chart'), chart('line', 'Line chart'), chart('web', 'Web chart'), chart('rings', 'Rings'), sec('promotion_directive')] },
      { name: 'Words', items: [sec('banner'), sec('ribbon'), sec('narrative_block', 'Paragraph'), sec('comments'), sec('next_term_begins'), sec('signature_block')] },
      { name: 'Layout', items: [columns(2), columns(3), sec('container', 'Box for sections'), sec('divider'), sec('spacer'), sec('table', 'Empty table'), sec('block_ref')] },
      { name: 'Free text', items: [
        text('t-title', 'Big title', 'Title', { fontSize: 30, bold: true, align: 'center', color }, 300, 46),
        text('t-text', 'Text', 'Write here', {}, 180, 30),
        text('t-script', 'Handwriting', 'Well done!', { fontSize: 28, fontFamily: '"Report Great Vibes", cursive', align: 'center', color }, 200, 46),
        text('t-name', 'Learner name', '{student.fullName}', { fontSize: 20, bold: true, align: 'center' }, 260, 34),
      ] },
      { name: 'Drawings', items: [
        draw('rect', 'Box', svg(<rect x="3" y="6" width="20" height="14" fill="currentColor" />), (x, y) => ({ ...basic, id: newShapeId(), type: 'rect', x, y, w: 120, h: 70, radius: 0 })),
        draw('round', 'Round box', svg(<rect x="3" y="6" width="20" height="14" rx="5" fill="currentColor" />), (x, y) => ({ ...basic, id: newShapeId(), type: 'rect', x, y, w: 120, h: 70, radius: 14 })),
        draw('circle', 'Circle', svg(<circle cx="13" cy="13" r="10" fill="currentColor" />), (x, y) => ({ ...basic, id: newShapeId(), type: 'ellipse', x, y, w: 80, h: 80 })),
        draw('line', 'Line', svg(<line x1="3" y1="13" x2="23" y2="13" stroke="currentColor" strokeWidth="2.5" />), (x, y) => ({ id: newShapeId(), type: 'line', x1: x, y1: y, x2: x + 180, y2: y, stroke: color, strokeWidth: 2, opacity: 1, dashed: false, startArrow: false, endArrow: false, arrowSize: 8 } as DRCEShape)),
        draw('arrow', 'Arrow', svg(<path d="M3 13H20M14 7l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" />), (x, y) => ({ id: newShapeId(), type: 'arrow', x1: x, y1: y, x2: x + 120, y2: y, stroke: color, strokeWidth: 2, opacity: 1, dashed: false, startArrow: false, endArrow: true, arrowSize: 8 } as DRCEShape)),
        ...(['triangle', 'diamond', 'pentagon', 'hexagon', 'star'] as const).map(k => draw(k, k[0].toUpperCase() + k.slice(1), svg(<polygon points={{ triangle: '13,3 23,22 3,22', diamond: '13,2 24,13 13,24 2,13', pentagon: '13,2 24,10 20,23 6,23 2,10', hexagon: '13,2 23,8 23,19 13,24 3,19 3,8', star: '13,2 16,10 24,10 18,15 20,23 13,18 6,23 8,15 2,10 10,10' }[k]} fill="currentColor" />), (x, y) => ({ ...basic, id: newShapeId(), type: k, x, y, w: 80, h: 80 } as DRCEShape))),
        ...READY_SHAPES.map(r => {
          const k = 24 / Math.max(r.w, r.h), w = r.w * k, h = r.h * k;
          return draw(r.id, r.name, svg(<path d={nodesToPathD(readyNodes(r, 13 - w / 2, 13 - h / 2, w, h), true)} fill="currentColor" />), (x, y) => makeReadyShape(r.id, x, y, color)!);
        }),
      ] },
      { name: 'Codes', items: [
        draw('qr', 'QR code', svg(<path d="M3 3h8v8H3zM15 3h8v8h-8zM3 15h8v8H3zM15 15h3v3h-3zM20 20h3v3h-3zM20 15h3v3h-3z" fill="currentColor" />), (x, y) => ({ id: newShapeId(), type: 'qrcode', x, y, w: 84, h: 84, value: '', binding: 'meta.verificationUrl', fg: '#000', bg: '#fff', level: 'M', includeMargin: false, opacity: 1, rotation: 0 } as DRCEShape), 'verify'),
        draw('bar', 'Barcode', svg(<path d="M3 4h2v18H3zM7 4h1v18H7zM10 4h3v18h-3zM15 4h1v18h-1zM18 4h2v18h-2zM22 4h1v18h-1z" fill="currentColor" />), (x, y) => ({ id: newShapeId(), type: 'barcode', symbology: 'code128', x, y, w: 170, h: 48, value: '', binding: 'student.admissionNo', fg: '#111', bg: '#fff', showLabel: true, opacity: 1, rotation: 0 } as DRCEShape)),
      ] },
      { name: 'New curriculum (competency)', items: ['competency_table', 'descriptor_grid', 'aoi_breakdown', 'skills_block', 'project_outcomes'].map(k => sec(k)) },
    ] as { name: string; items: Item[] }[];
  }, [color]);

  const s = q.trim().toLowerCase();
  return (
    <div className="flex flex-col h-full">
      <div className="p-2 border-b border-gray-100 dark:border-slate-700">
        <label className="flex items-center gap-2 px-2 rounded-md border border-gray-200 dark:border-slate-600 bg-white dark:bg-slate-800">
          <Search size={13} className="text-gray-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find something to add" aria-label="Find something to add" className="flex-1 min-w-0 bg-transparent text-xs py-2 outline-none text-gray-800 dark:text-gray-100" />
        </label>
        <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 px-0.5">Drag it onto the page, or click it.</p>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {groups.map(g => {
          const items = s ? g.items.filter(i => `${i.name} ${i.words ?? ''} ${g.name}`.toLowerCase().includes(s)) : g.items;
          if (!items.length) return null;
          return (
            <div key={g.name}>
              <h3 className="text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1.5 px-0.5">{g.name}</h3>
              <div className="grid grid-cols-3 gap-1.5">
                {items.map(i => (
                  <button key={i.id} type="button" data-add-item={i.id}
                    onPointerDown={e => { if (e.button === 0) { if (e.pointerType === 'mouse') e.preventDefault(); onStart(i.add); } }}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onStart(i.add); const el = e.currentTarget; setTimeout(() => el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })), 30); } }}
                    className="flex flex-col items-center justify-start gap-1 pt-2 pb-1.5 px-1 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-gray-300 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 cursor-grab select-none min-h-[62px]">
                    <span className="h-[26px] flex items-center">{i.icon}</span>
                    <span className="text-[10.5px] leading-tight text-center">{i.name}</span>
                  </button>
                ))}
                {g.name === 'Learner and school' && (
                  <button type="button" onClick={() => fileRef.current?.click()} className="flex flex-col items-center gap-1 pt-2 pb-1.5 px-1 rounded-lg border border-dashed border-gray-300 dark:border-slate-600 text-gray-600 dark:text-gray-300 hover:border-indigo-400 min-h-[62px]">
                    <span className="h-[26px] flex items-center text-lg">🖼️</span><span className="text-[10.5px] leading-tight text-center">Upload a picture</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" aria-label="Upload a picture" onChange={async e => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        const url = await uploadPicture(f); if (!url) return;
        onStart({ kind: 'shape', label: 'Picture', make: (x, y) => ({ id: newShapeId(), type: 'image', x, y, w: 200, h: 140, src: url, fit: 'contain', opacity: 1, rotation: 0 } as DRCEShape) });
        setTimeout(() => window.dispatchEvent(new PointerEvent('pointerup')), 60);
      }} />
    </div>
  );
}

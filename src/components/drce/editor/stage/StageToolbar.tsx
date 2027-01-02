'use client';
/** The small bar above whatever is selected. */
import React from 'react';
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  AlignHorizontalSpaceAround, AlignVerticalSpaceAround, ArrowDown, ArrowUp, BringToFront, SendToBack, Copy, Group, Ungroup,
  Lock, LockOpen, Move, MoveDiagonal2, Paintbrush, PaintRoller, PenTool, Pencil, Pin, PinOff, Trash2, SquareStack, Layers2,
} from 'lucide-react';
import type { DRCEContainerSection, DRCEDocument, DRCEMutation, DRCESection, DRCEShape } from '@/lib/drce/schema';
import { selection } from '../selectionStore';
import { copyLook, duplicateSelection, findSection, findShape, hasLook, pasteLook } from '../clipboardOps';
import { parentOf } from '@/lib/drce/layout';
import { alignBoxes, fitShape, r1, type Align, type Box } from '@/lib/drce/geometry';
import { newId } from '@/lib/drce/ids';

interface Props {
  doc: DRCEDocument;
  sections: DRCESection[];
  ids: string[];
  box: Box;
  width: number;
  turnSpace: boolean;
  page: { w: number; h: number };
  flow: () => Box;
  boxOf: (kind: 'section' | 'shape', id: string) => { b: Box; turn: number } | null;
  onMutate: (m: DRCEMutation, join?: string) => void;
  fixedSlot: boolean;
  onGrip: (e: React.PointerEvent) => void;
  onEditWords?: () => void;
  onEditPoints?: () => void;
}

/** Move one step up or down among its neighbours. */
export function stepSection(sections: DRCESection[], id: string, dir: -1 | 1): DRCEMutation | null {
  const par = parentOf(sections, id); if (!par) return null;
  const list = [...(par.parent ? par.parent.children ?? [] : sections)].filter(s => s.frame?.place !== 'free' || s.id === id).sort((a, b) => a.order - b.order);
  const mate = list[list.findIndex(s => s.id === id) + dir]; if (!mate) return null;
  const row = par.parent?.style?.layout === 'row';
  return { type: 'PLACE_SECTION', sectionId: id, targetId: mate.id, side: row ? (dir < 0 ? 'left' : 'right') : dir < 0 ? 'top' : 'bottom' };
}

export function removeSelection(emit: (m: DRCEMutation) => void) {
  const s = selection.snapshot();
  const ms: DRCEMutation[] = [
    ...[...s.sectionIds].map(id => ({ type: 'DELETE_SECTION' as const, sectionId: id })),
    ...[...s.shapeIds].map(id => ({ type: 'DELETE_SHAPE' as const, id })),
  ];
  if (!ms.length) return;
  emit(ms.length === 1 ? ms[0] : { type: 'BATCH', mutations: ms });
  selection.clear();
}

export function StageToolbar(p: Props) {
  const sel = selection.snapshot();
  const { doc, sections, onMutate } = p;
  const shapes = [...sel.shapeIds].map(id => findShape(doc, id)).filter((s): s is DRCEShape => !!s);
  const secs = [...sel.sectionIds].map(id => findSection(doc, id)).filter((s): s is DRCESection => !!s);
  const n = shapes.length + secs.length;
  if (!n) return null;
  const one = n === 1;
  const sec = one ? secs[0] : null, shp = one ? shapes[0] : null;
  const free = sec ? sec.frame?.place === 'free' || (sec as { style?: { position?: string } }).style?.position === 'absolute' : false;
  const parent = sec ? parentOf(sections, sec.id)?.parent ?? null : null;
  const locked = one && Boolean(shp?.locked || sec?.frame?.locked);
  const placeable = shapes.length > 0 || secs.some(s => s.frame?.place === 'free');
  const grouped = shapes.length > 1 && shapes.every(s => s.group && s.group === shapes[0].group);
  const words = Boolean(p.onEditWords) && (shp?.type === 'text' || (sec && ['banner', 'ribbon', 'next_term_begins', 'narrative_block', 'chart'].includes(sec.type)) || (sec?.type === 'header_block' && ['custom_text', 'motto'].includes(sec.kind)));

  const shapeEach = (u: (s: DRCEShape) => Partial<DRCEShape>) => onMutate({ type: 'BATCH', mutations: shapes.map(s => ({ type: 'UPDATE_SHAPE', id: s.id, updates: u(s) })) });
  const order = (to: 'front' | 'back') => onMutate({ type: 'BATCH', mutations: (to === 'back' ? [...shapes].reverse() : shapes).flatMap((s): DRCEMutation[] => [{ type: 'UPDATE_SHAPE', id: s.id, updates: { behind: false } }, { type: 'ORDER_SHAPE', id: s.id, to }]) });
  const behind = shapes.length > 0 && shapes.every(s => s.behind);

  const align = (how: Align) => {
    const items = [...shapes.map(s => ({ kind: 'shape' as const, id: s.id })), ...secs.filter(s => s.frame?.place === 'free').map(s => ({ kind: 'section' as const, id: s.id }))]
      .flatMap(i => { const b = p.boxOf(i.kind, i.id); return b ? [{ ...i, b: b.b }] : []; });
    if (!items.length) return;
    const to = alignBoxes(items.map(i => i.b), how, items.length === 1 ? { x: 0, y: 0, w: p.page.w, h: p.page.h } : undefined);
    const f = p.flow();
    onMutate({ type: 'BATCH', mutations: items.map((i, k): DRCEMutation => i.kind === 'shape'
      ? { type: 'UPDATE_SHAPE', id: i.id, updates: fitShape(findShape(doc, i.id)!, to[k]) }
      : { type: 'FREE_SECTION', sectionId: i.id, x: r1(to[k].x - f.x), y: r1(to[k].y - f.y), w: r1(to[k].w) }) });
  };

  const above = p.box.y > 48;
  const top = above ? p.box.y - 44 : p.box.y + p.box.h + (p.turnSpace && (shp || free) ? 42 : 12);
  // Kept inside the page, so it never slips under the side panels.
  const centre = Math.min(Math.max(p.box.x + p.box.w / 2, 150), Math.max(150, p.width - 150));

  return (
    <div data-stage-ui data-stage-toolbar onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
      style={{ position: 'absolute', left: centre, top, transform: 'translateX(-50%)', pointerEvents: 'auto' }}
      className="flex items-center gap-0.5 bg-white dark:bg-slate-900 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl px-1 py-1 select-none">
      {!locked && !p.fixedSlot && (
        <button type="button" aria-label="Hold and drag to move" title="Hold and drag to move" onPointerDown={e => { e.stopPropagation(); p.onGrip(e); }} style={{ touchAction: 'none' }}
          className="w-8 h-8 rounded-md flex items-center justify-center cursor-move hover:bg-gray-100 dark:hover:bg-slate-700"><Move size={15} /></button>
      )}
      {words && <B t="Change the words" on={p.onEditWords!}><Pencil size={14} /></B>}
      {p.onEditPoints && <B t="Move the points of this drawing" on={p.onEditPoints}><PenTool size={14} /></B>}
      {sec && !p.fixedSlot && !free && (
        <>
          <B t={parent?.style?.layout === 'row' ? 'Move one place left' : 'Move up'} on={() => { const m = stepSection(sections, sec.id, -1); if (m) onMutate(m); }}><ArrowUp size={14} className={parent?.style?.layout === 'row' ? '-rotate-90' : ''} /></B>
          <B t={parent?.style?.layout === 'row' ? 'Move one place right' : 'Move down'} on={() => { const m = stepSection(sections, sec.id, 1); if (m) onMutate(m); }}><ArrowDown size={14} className={parent?.style?.layout === 'row' ? '-rotate-90' : ''} /></B>
          <B t="Let me place it anywhere on the page" on={() => { const b = p.boxOf('section', sec.id), f = p.flow(); if (b) onMutate({ type: 'FREE_SECTION', sectionId: sec.id, x: r1(b.b.x - f.x), y: r1(b.b.y - f.y), w: r1(b.b.w) }); }}><PinOff size={14} /></B>
        </>
      )}
      {sec && free && <B t="Put it back in its turn on the page" on={() => onMutate({ type: 'RELEASE_SECTION', sectionId: sec.id })}><Pin size={14} /></B>}
      {parent && <B t={parent.style?.layout === 'row' ? 'Select the whole row' : 'Select what it sits in'} on={() => selection.select('section', (parent as DRCEContainerSection).id)}><SquareStack size={14} /></B>}

      {placeable && (
        <>
          <I />
          <Menu t="Line up" icon={<AlignCenterVertical size={14} />}>
            <B t="Left edges" on={() => align('left')}><AlignStartVertical size={14} /></B>
            <B t="Middle, side to side" on={() => align('center')}><AlignCenterVertical size={14} /></B>
            <B t="Right edges" on={() => align('right')}><AlignEndVertical size={14} /></B>
            <B t="Top edges" on={() => align('top')}><AlignStartHorizontal size={14} /></B>
            <B t="Middle, up and down" on={() => align('middle')}><AlignCenterHorizontal size={14} /></B>
            <B t="Bottom edges" on={() => align('bottom')}><AlignEndHorizontal size={14} /></B>
            {n > 2 && <B t="Equal gaps across" on={() => align('spread-x')}><AlignHorizontalSpaceAround size={14} /></B>}
            {n > 2 && <B t="Equal gaps down" on={() => align('spread-y')}><AlignVerticalSpaceAround size={14} /></B>}
          </Menu>
        </>
      )}
      {shapes.length > 0 && !secs.length && (
        <>
          <B t="Bring to the front" on={() => order('front')}><BringToFront size={14} /></B>
          <B t="Send to the back of the drawings" on={() => order('back')}><SendToBack size={14} /></B>
          <B t={behind ? 'Put in front of the report text' : 'Put behind the report text'} active={behind} on={() => shapeEach(() => ({ behind: !behind }))}><Layers2 size={14} /></B>
          {shapes.length > 1 && (grouped
            ? <B t="Separate the group" on={() => shapeEach(() => ({ group: undefined }))}><Ungroup size={14} /></B>
            : <B t="Group, so they move together" on={() => { const g = newId('grp'); shapeEach(() => ({ group: g })); }}><Group size={14} /></B>)}
        </>
      )}
      <I />
      <B t="Copy this look" on={() => { copyLook(doc, sel); }}><Paintbrush size={14} /></B>
      {hasLook() && <B t="Use the copied look here" on={() => pasteLook(doc, sel, onMutate)}><PaintRoller size={14} /></B>}
      {!p.fixedSlot && <B t="Make another (Ctrl+D)" on={() => duplicateSelection(doc, sel, onMutate)}>{one ? <Copy size={14} /> : <MoveDiagonal2 size={14} />}</B>}
      {one && <B t={locked ? 'Unlock' : 'Lock in place'} active={locked} on={() => (shp ? onMutate({ type: 'UPDATE_SHAPE', id: shp.id, updates: { locked: !locked } }) : onMutate({ type: 'SET_FRAME', sectionId: sec!.id, frame: { locked: locked ? undefined : true } }))}>{locked ? <Lock size={14} /> : <LockOpen size={14} />}</B>}
      {!locked && !p.fixedSlot && <B t="Delete (Del)" danger on={() => removeSelection(onMutate)}><Trash2 size={14} /></B>}
    </div>
  );
}

const I = () => <span className="w-px h-5 bg-gray-200 dark:bg-slate-700 mx-0.5" />;

function B({ t, on, children, danger, active }: { t: string; on: () => void; children: React.ReactNode; danger?: boolean; active?: boolean }) {
  return (
    <button type="button" title={t} aria-label={t} aria-pressed={active} onClick={on}
      className={`w-8 h-8 rounded-md flex items-center justify-center ${danger ? 'text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/30' : active ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-200' : 'hover:bg-gray-100 dark:hover:bg-slate-700'}`}>
      {children}
    </button>
  );
}

function Menu({ t, icon, children }: { t: string; icon: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <span className="relative">
      <B t={t} active={open} on={() => setOpen(v => !v)}>{icon}</B>
      {open && <span className="absolute left-1/2 -translate-x-1/2 top-10 z-10 flex bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg shadow-xl p-1">{children}</span>}
    </span>
  );
}

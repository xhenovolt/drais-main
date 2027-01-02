'use client';
/**
 * The page you design on.
 *
 * The page is drawn by the same renderer that prints it; this layer only
 * listens to the mouse, works out what a drag means, and shows it live by
 * drawing the document with the pending change applied. The change itself is
 * saved once, when the mouse is released, so one drag is one Undo.
 *
 * All positions are in page pixels. The picture on screen is scaled, the
 * handles are not: they live in a layer on top, in screen pixels.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DRCEContainerSection, DRCEDataContext, DRCEDocument, DRCEMutation, DRCEPathShape, DRCESection, DRCEShape, DRCETextShape } from '@/lib/drce/schema';
import type { DRCERenderContext } from '../../types';
import { DRCEDocumentRenderer } from '../../DRCEDocumentRenderer';
import { ShapeCanvas, type DrawTool } from '../../canvas/ShapeCanvas';
import { selection, useSelection } from '../selectionStore';
import { cloneSectionMutation, cloneShape } from '../clipboardOps';
import { SECTION_LABELS } from '../sectionFactory';
import { applyMutation } from '@/lib/drce/mutations';
import { findInTree, parentOf, type DropSide } from '@/lib/drce/layout';
import { resolvePageDimensions } from '@/lib/drce/styleResolver';
import { textTarget, type TextTarget } from '@/lib/drce/editText';
import { newId } from '@/lib/drce/ids';
import { HANDLES, fitShape, inside, outer, r1, resizeBox, shapeBox, shapeTurn, snapBox, touches, union, type Box, type Handle } from '@/lib/drce/geometry';
import { StageToolbar } from './StageToolbar';
import { partMutation, parts, usePickedPart } from '../partStore';

export type MoveMode = 'order' | 'free';
export type Adding =
  | { kind: 'section'; label: string; make: () => DRCESection }
  | { kind: 'shape'; label: string; make: (x: number, y: number) => DRCEShape };

interface Props {
  document: DRCEDocument;
  onMutate: (m: DRCEMutation, join?: string) => void;
  pageId: string | null;
  dataCtx: DRCEDataContext;
  renderCtx: DRCERenderContext;
  scale: number;
  tool: DrawTool;
  onToolDone: () => void;
  mode: MoveMode;
  snap: boolean;
  grid: boolean;
  adding: Adding | null;
  onAddingDone: () => void;
  onUploadImage: (f: File) => Promise<string | null>;
  onOpenLook: () => void;
  scrollRef: React.RefObject<HTMLElement | null>;
}

interface Pt { x: number; y: number }
interface Drop { id: string; side: DropSide; line: Box }
type Live = { ms: DRCEMutation[]; guides?: { v: number | null; h: number | null }; drop?: Drop | null; ghost?: Box & { label: string }; note?: string } | null;

const GRID = 10;
const pct = (v: number) => Math.round(v * 10000) / 100;
/** Pieces that carry their own width and height. */
const SIZED = /^(school:logo|photo|code)$/;
const layoutOf = (s: DRCESection) => (s.type === 'container' ? (s as DRCEContainerSection).style?.layout ?? 'stack' : null);
const kidsOf = (s: DRCESection) => (s.type === 'container' ? [...((s as DRCEContainerSection).children ?? [])].sort((a, b) => a.order - b.order) : []);
const isFree = (s: DRCESection) => s.frame?.place === 'free' || (s as { style?: { position?: string } }).style?.position === 'absolute';
const ratioKept = (s: DRCEShape) => s.type === 'image' || s.type === 'qrcode';
const tie = (ms: DRCEMutation[]): DRCEMutation => (ms.length === 1 ? ms[0] : { type: 'BATCH', mutations: ms });

export function Stage(p: Props) {
  const { document: doc, pageId, scale, tool, mode, onMutate } = p;
  const sel = useSelection();
  const rootRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Live>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ box: Box; target: TextTarget; key: string } | null>(null);
  const [nodesOf, setNodesOf] = useState<string | null>(null);
  const [view, setView] = useState<{ h: number; off: number; boxes: Record<string, { b: Box; turn: number }>; cols: { id: string; x: number; y: number; h: number }[]; piece: Box | null }>({ h: 1123, off: 0, boxes: {}, cols: [], piece: null });

  // ── what is on this page ──────────────────────────────────────────────────
  const pageIndex = (doc.pages ?? []).findIndex(x => x.id === pageId);
  const page = pageIndex >= 0 ? doc.pages![pageIndex] : null;
  const sections = page ? page.sections ?? [] : doc.sections ?? [];
  const shapes = useMemo(() => [...(pageIndex > 0 ? [] : doc.shapes ?? []), ...(page?.shapes ?? [])], [doc.shapes, page, pageIndex]);
  const dims = resolvePageDimensions({ ...doc.theme, ...(page?.themeOverride ?? {}) } as DRCEDocument['theme']);

  const shown = useMemo(() => {
    const d = live?.ms.length ? applyMutation(doc, tie(live.ms)) : doc;
    if (!d.pages?.length) return d;
    const at = Math.max(0, d.pages.findIndex(x => x.id === pageId));
    // Only the page being edited. The document's own drawings belong to page 1.
    return { ...d, pages: [{ ...d.pages[at], pageBreakBefore: 'auto' as const }], shapes: at === 0 ? d.shapes : [] };
  }, [doc, live, pageId]);
  const renderCtx = useMemo(() => ({ ...p.renderCtx, editor: true }), [p.renderCtx]);
  const bitNow = usePickedPart();

  const find = useCallback((id: string) => findInTree(sections, id) ?? (page?.pageHeader?.id === id ? page.pageHeader : page?.pageFooter?.id === id ? page.pageFooter : null), [sections, page]);
  const shapeOf = useCallback((id: string) => shapes.find(s => s.id === id) ?? null, [shapes]);

  // ── reading positions off the page ────────────────────────────────────────
  const origin = useCallback(() => {
    const el = paperRef.current?.querySelector<HTMLElement>('[data-drce-page-id]') ?? paperRef.current!;
    const r = el.getBoundingClientRect();
    return { x: r.left + el.clientLeft * scale, y: r.top + el.clientTop * scale, el };
  }, [scale]);

  const toBox = useCallback((r: { left: number; top: number; width: number; height: number }, o = origin()): Box =>
    ({ x: (r.left - o.x) / scale, y: (r.top - o.y) / scale, w: r.width / scale, h: r.height / scale }), [origin, scale]);

  const sectionEl = (id: string) => paperRef.current?.querySelector<HTMLElement>(`[data-drce-section-id="${CSS.escape(id)}"]`) ?? null;

  /** Box of a section, before turning. Null when it draws nothing. */
  const measure = useCallback((id: string): { b: Box; turn: number } | null => {
    const el = sectionEl(id);
    if (!el) return null;
    const o = origin();
    if (getComputedStyle(el).display === 'contents') {
      const b = union([...el.children].map(c => toBox(c.getBoundingClientRect(), o)).filter(x => x.w || x.h));
      return b && { b, turn: 0 };
    }
    const b = toBox(el.getBoundingClientRect(), o);
    const turn = find(id)?.frame?.rotate ?? 0;
    if (!turn) return { b, turn: 0 };
    const w = el.offsetWidth, h = el.offsetHeight;
    return { b: { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h }, turn };
  }, [origin, toBox, find]);

  const boxOf = useCallback((kind: 'section' | 'shape', id: string): { b: Box; turn: number } | null => {
    if (kind === 'section') return measure(id);
    const s = shapeOf(id);
    return s ? { b: shapeBox(s), turn: shapeTurn(s) } : null;
  }, [measure, shapeOf]);

  const flowBox = useCallback((): Box => {
    const el = paperRef.current?.querySelector('[data-drce-flow]');
    return el ? toBox(el.getBoundingClientRect()) : { x: 0, y: 0, w: dims.width, h: 100 };
  }, [toBox, dims.width]);

  // Where the selected things are now. Runs after every draw; only changes state when a place changed.
  const refresh = useCallback(() => {
    if (!paperRef.current) return;
    const o = origin();
    const boxes: Record<string, { b: Box; turn: number }> = {};
    const shownShapes = [...(shown.shapes ?? []), ...(shown.pages?.[0]?.shapes ?? [])];
    for (const id of [...sel.sectionIds, ...(hover && !sel.shapeIds.has(hover) ? [hover] : [])]) { const m = measure(id); if (m) boxes[id] = m; }
    for (const id of sel.shapeIds) { const s = shownShapes.find(x => x.id === id); if (s) boxes[id] = { b: shapeBox(s), turn: shapeTurn(s) }; }
    if (hover) { const s = shownShapes.find(x => x.id === hover); if (s) boxes[hover] = { b: shapeBox(s), turn: shapeTurn(s) }; }
    const one = sel.primary?.kind === 'section' ? sel.primary.id : null;
    const cols = one && find(one)?.type === 'results_table'
      ? [...(sectionEl(one)?.querySelectorAll<HTMLElement>('th[data-drce-col]') ?? [])].map(th => { const b = toBox(th.getBoundingClientRect(), o); return { id: th.dataset.drceCol!, x: b.x + b.w, y: b.y, h: b.h }; })
      : [];
    const pk = parts.get(), pel = pk?.piece && sel.sectionIds.has(pk.sectionId) ? sectionEl(pk.sectionId)?.querySelector<HTMLElement>(`[data-drce-piece="${CSS.escape(pk.piece)}"]`) : null;
    const next = { h: o.el.offsetHeight, off: o.el.clientLeft, boxes, cols, piece: pel ? toBox(pel.getBoundingClientRect(), o) : null };
    setView(v => (JSON.stringify(v) === JSON.stringify(next) ? v : next));
  }, [origin, measure, sel, hover, shown, find, toBox]);
  useLayoutEffect(refresh);
  const refreshRef = useRef(refresh); refreshRef.current = refresh;
  useEffect(() => {
    // Pictures and fonts arrive later and push things around.
    const ro = new ResizeObserver(() => refreshRef.current());
    if (paperRef.current) ro.observe(paperRef.current);
    return () => ro.disconnect();
  }, []);

  // Undo can take away what was selected.
  useEffect(() => {
    const a = [...sel.sectionIds].filter(id => find(id)), b = [...sel.shapeIds].filter(id => shapeOf(id));
    if (a.length !== sel.sectionIds.size || b.length !== sel.shapeIds.size) selection.set(a, b);
  }, [sel, find, shapeOf]);

  // ── where would it land? ──────────────────────────────────────────────────
  const dropAt = (pt: Pt, skip: Set<string>): Drop | null => {
    const near = (list: DRCESection[], dist: (b: Box) => number) => {
      let best: { s: DRCESection; b: Box } | null = null, d = Infinity;
      for (const s of list) {
        if (skip.has(s.id) || isFree(s) || s.visible === false) continue;
        const m = measure(s.id); if (!m) continue;
        const q = dist(m.b); if (q < d) { d = q; best = { s, b: m.b }; }
      }
      return best;
    };
    const gapY = (b: Box) => Math.max(0, b.y - pt.y, pt.y - b.y - b.h);
    const gapX = (b: Box) => Math.max(0, b.x - pt.x, pt.x - b.x - b.w);
    let at = near([...sections].sort((a, b) => a.order - b.order), gapY);
    let within = 'stack';
    for (let i = 0; at && i < 8; i++) {
      const { s, b } = at, lay = layoutOf(s);
      if (!lay || lay === 'absolute' || gapY(b) > 0) break;
      if (!kidsOf(s).some(k => !skip.has(k.id))) return { id: s.id, side: 'inside', line: b };
      // The outer edge of a container means the container itself.
      if (pt.y < b.y + 8 || pt.y > b.y + b.h - 8 || pt.x < b.x + 10 || pt.x > b.x + b.w - 10) break;
      const inner = near(kidsOf(s), q => Math.hypot(gapX(q), gapY(q)));
      if (!inner) break;
      at = inner; within = lay;
    }
    if (!at) return null;
    const { s, b } = at;
    const fx = pt.x - b.x, fy = pt.y - b.y;
    let side: DropSide;
    if (within === 'row') side = b.h > 60 && fy < b.h * 0.25 ? 'top' : b.h > 60 && fy > b.h * 0.75 ? 'bottom' : fx < b.w / 2 ? 'left' : 'right';
    else {
      const zone = Math.min(b.w * 0.2, 130);
      side = gapY(b) > 0 ? (fy < 0 ? 'top' : 'bottom') : fx < zone ? 'left' : fx > b.w - zone ? 'right' : fy < b.h / 2 ? 'top' : 'bottom';
    }
    const t = 4;
    const line = side === 'top' ? { x: b.x, y: b.y - t, w: b.w, h: t } : side === 'bottom' ? { x: b.x, y: b.y + b.h, w: b.w, h: t }
      : side === 'left' ? { x: b.x - t, y: b.y, w: t, h: b.h } : { x: b.x + b.w, y: b.y, w: t, h: b.h };
    return { id: s.id, side, line };
  };
  // On a right-to-left page a row starts at the right, so "right of" means "before".
  const readSide = (d: Drop): DropSide => (p.renderCtx.isRTL && (d.side === 'left' || d.side === 'right') ? (d.side === 'left' ? 'right' : 'left') : d.side);

  /** Lines to snap to: the page, its margins, and everything not being moved. */
  const snapLines = (moving: Set<string>) => {
    const f = flowBox();
    const xs = [0, dims.width / 2, dims.width, f.x, f.x + f.w], ys = [0, dims.minHeight / 2, dims.minHeight, f.y];
    const add = (b: Box) => { xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h); };
    for (const s of shapes) if (!moving.has(s.id) && !s.hidden) add(outer(shapeBox(s), shapeTurn(s)));
    for (const s of sections) if (!moving.has(s.id)) { const m = measure(s.id); if (m) add(outer(m.b, m.turn)); }
    return { xs, ys };
  };

  // ── one drag from press to release ────────────────────────────────────────
  const endRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endRef.current?.(), []);
  /** Follows the pointer until it is released. `move` gets page points; Escape or a browser scroll gives up. */
  const track = (e: { clientX: number; clientY: number; pointerId?: number }, h: { move: (pt: Pt, d: Pt, ev: PointerEvent) => void; end: (moved: boolean, ev: PointerEvent | null) => void; threshold?: number }) => {
    endRef.current?.();
    const at = (ev: { clientX: number; clientY: number }): Pt => { const o = origin(); return { x: (ev.clientX - o.x) / scale, y: (ev.clientY - o.y) / scale }; };
    const from = at(e), sx = e.clientX, sy = e.clientY;
    let moved = false, last: PointerEvent | null = null, raf = 0;
    const step = () => { if (!last) return; const q = at(last); h.move(q, { x: q.x - from.x, y: q.y - from.y }, last); };
    const creep = () => {
      raf = requestAnimationFrame(creep);
      const box = p.scrollRef.current; if (!box || !last || !moved) return;
      const r = box.getBoundingClientRect();
      const inX = last.clientX > r.left && last.clientX < r.right;
      const dy = !inX ? 0 : last.clientY > r.bottom - 36 ? 12 : last.clientY < r.top + 36 ? -12 : 0;
      if (dy) { const was = box.scrollTop; box.scrollTop += dy; if (box.scrollTop !== was) step(); }
    };
    const onMove = (ev: PointerEvent) => {
      if (e.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      last = ev;
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < (h.threshold ?? 4)) return;
      moved = true; step();
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onGiveUp); window.removeEventListener('keydown', onKey, true);
      endRef.current = null;
    };
    const onUp = (ev: PointerEvent) => { if (e.pointerId !== undefined && ev.pointerId !== e.pointerId) return; stop(); h.end(moved, ev); };
    const onGiveUp = () => { stop(); setLive(null); setMarquee(null); h.end(false, null); };
    const onKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); onGiveUp(); } };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onGiveUp); window.addEventListener('keydown', onKey, true);
    raf = requestAnimationFrame(creep);
    endRef.current = stop;
  };

  const liveRef = useRef<Live>(null);
  const show = (l: Live) => { liveRef.current = l; setLive(l); };
  const commit = () => { const ms = liveRef.current?.ms ?? []; show(null); if (ms.length) onMutate(tie(ms)); };

  // ── moving ────────────────────────────────────────────────────────────────
  const startMove = (e: React.PointerEvent, grabbed: { kind: 'section' | 'shape'; id: string }) => {
    const now = selection.snapshot();
    const movShapes = [...now.shapeIds].map(shapeOf).filter((s): s is DRCEShape => !!s && !s.locked);
    const picked = [...now.sectionIds].map(id => findInTree(sections, id)).filter((s): s is DRCESection => !!s && !s.frame?.locked);
    // A section inside another selected one goes along with it.
    const secs = picked.filter(s => !picked.some(o => o !== s && findInTree(kidsOf(o), s.id)));
    const grabbedSection = grabbed.kind === 'section' ? secs.find(s => s.id === grabbed.id) : null;

    if (grabbedSection && !isFree(grabbedSection) && mode === 'order') {
      const list = secs.filter(s => !isFree(s));
      const skip = new Set(list.map(s => s.id));
      const m = measure(grabbedSection.id); if (!m) return;
      const label = list.length > 1 ? `${list.length} sections` : SECTION_LABELS[grabbedSection.type] ?? grabbedSection.type;
      track(e, {
        move: (pt, d, ev) => {
          const drop = dropAt(pt, ev.altKey ? new Set() : skip);
          show({ ms: [], drop, ghost: { x: m.b.x + d.x, y: m.b.y + d.y, w: m.b.w, h: m.b.h, label: ev.altKey ? `Copy of ${label}` : label } });
        },
        end: (moved, ev) => {
          const drop = liveRef.current?.drop; show(null);
          if (!moved || !drop) return;
          const ms: DRCEMutation[] = [], ids: string[] = [];
          let target = drop.id, side = readSide(drop);
          for (const s of list) {
            if (ev?.altKey) {
              const c = cloneSectionMutation(doc, s);
              ms.push({ ...(c.m as Extract<DRCEMutation, { type: 'INSERT_SECTION' }>), targetId: target, side }); ids.push(c.id); target = c.id;
            } else { ms.push({ type: 'PLACE_SECTION', sectionId: s.id, targetId: target, side }); ids.push(s.id); target = s.id; }
            side = side === 'left' || side === 'right' ? 'right' : 'bottom';
          }
          onMutate(tie(ms)); selection.set(ids);
        },
      });
      return;
    }

    const movSecs = secs.filter(s => isFree(s) || (mode === 'free' && !(page?.pageHeader?.id === s.id || page?.pageFooter?.id === s.id)));
    const items = [
      ...movShapes.map(s => ({ s, sec: null as DRCESection | null, b: shapeBox(s), turn: shapeTurn(s) })),
      ...movSecs.flatMap(s => { const m = measure(s.id); return m ? [{ s: null as DRCEShape | null, sec: s, b: m.b, turn: m.turn }] : []; }),
    ];
    if (!items.length) return;
    const flow = flowBox();
    const all = union(items.map(i => outer(i.b, i.turn)))!;
    const lines = snapLines(new Set([...now.shapeIds, ...now.sectionIds]));
    const groups = new Map<string, string>();
    const copies = items.map(i => {
      if (i.s) { if (i.s.group && !groups.has(i.s.group)) groups.set(i.s.group, newId('grp')); return { shape: cloneShape(i.s, 0, i.s.group ? groups.get(i.s.group) : undefined) }; }
      return { section: cloneSectionMutation(doc, i.sec!) };
    });
    let copied = false;
    track(e, {
      move: (_pt, d, ev) => {
        let dx = d.x, dy = d.y;
        if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        let guides = { v: null as number | null, h: null as number | null };
        if (p.grid) { dx = Math.round((all.x + dx) / GRID) * GRID - all.x; dy = Math.round((all.y + dy) / GRID) * GRID - all.y; }
        if (p.snap && !ev.ctrlKey && !ev.metaKey) {
          const s = snapBox({ ...all, x: all.x + dx, y: all.y + dy }, lines.xs, lines.ys, 5 / scale);
          dx += s.dx; dy += s.dy; guides = { v: s.vx, h: s.hy };
        }
        // Keep a corner of it on the page, so it can always be found again.
        dx = Math.min(Math.max(dx, 12 - all.x - all.w), dims.width - 12 - all.x);
        dy = Math.max(dy, 12 - all.y - all.h);
        copied = ev.altKey;
        const ms: DRCEMutation[] = items.flatMap((i, n): DRCEMutation[] => {
          const to = { ...i.b, x: i.b.x + dx, y: i.b.y + dy };
          if (i.s) {
            const updates = fitShape(i.s, to);
            return copied ? [{ type: 'ADD_SHAPE', shape: { ...copies[n].shape!, ...updates } as DRCEShape }] : [{ type: 'UPDATE_SHAPE', id: i.s.id, updates }];
          }
          const put = (id: string): DRCEMutation => ({ type: 'FREE_SECTION', sectionId: id, x: r1(to.x - flow.x), y: r1(to.y - flow.y), w: r1(to.w) });
          return copied ? [copies[n].section!.m, put(copies[n].section!.id)] : [put(i.sec!.id)];
        });
        show({ ms, guides, note: `${Math.round(all.x + dx)}, ${Math.round(all.y + dy)}` });
      },
      end: moved => {
        if (!moved) { show(null); return; }
        commit();
        if (copied) selection.set(copies.flatMap(c => (c.section ? [c.section.id] : [])), copies.flatMap(c => (c.shape ? [c.shape.id] : [])));
      },
    });
  };

  // ── pieces inside a section: the logo, a field, a signature ───────────────
  type Place = { x: number; y: number; w?: number; fit?: boolean };
  /** Where every piece of a section is now, in the form it is stored. Null when the section has no movable pieces. */
  const readPieces = (sid: string) => {
    const s = find(sid), root = sectionEl(sid), box = root?.querySelector<HTMLElement>('[data-drce-loose]');
    if (!s || !root || !box || s.frame?.locked || s.frame?.rotate) return null;
    const cs = getComputedStyle(box), o = origin(), all = toBox(box.getBoundingClientRect(), o), n = (v: string) => parseFloat(v) || 0;
    const B = { x: all.x + n(cs.paddingLeft) + n(cs.borderLeftWidth), y: all.y + n(cs.paddingTop) + n(cs.borderTopWidth), w: box.clientWidth - n(cs.paddingLeft) - n(cs.paddingRight) };
    const boxes: Record<string, Box> = {}, at: Record<string, Place> = {};
    root.querySelectorAll<HTMLElement>('[data-drce-piece]').forEach(el => {
      if (el.closest('[data-drce-section-id]') !== root) return;
      const key = el.dataset.drcePiece!, b = toBox(el.getBoundingClientRect(), o), had = s.frame?.loose?.[key];
      if (!b.w && !b.h) { if (had) at[key] = had; return; }
      boxes[key] = b;
      // A picture or code keeps its own size; words keep the width they have now.
      at[key] = had ?? { x: pct((b.x - B.x) / B.w), y: r1(b.y - B.y), ...(SIZED.test(key) ? {} : { w: pct(b.w / B.w) }) };
    });
    return { s, B, boxes, at: { ...(s.frame?.loose ?? {}), ...at } };
  };
  const looseFrame = (L: NonNullable<ReturnType<typeof readPieces>>, key: string, place: Place, b: Box): DRCEMutation => {
    const ends = Object.entries({ ...L.boxes, [key]: b }).map(([, q]) => q.y + q.h - L.B.y);
    return { type: 'SET_FRAME', sectionId: L.s.id, frame: { loose: { ...L.at, [key]: place }, looseH: Math.max(8, Math.ceil(Math.max(...ends))) } };
  };
  /** Words in a wide box are grabbed by the words, so a centred school name can go to either edge. */
  const inkOf = (sid: string, key: string, b: Box): Box => {
    const el = sectionEl(sid)?.querySelector<HTMLElement>(`[data-drce-piece="${CSS.escape(key)}"]`); if (!el) return b;
    const r = window.document.createRange(); r.selectNodeContents(el);
    let q = union([...r.getClientRects()].filter(c => c.width).map(c => toBox(c)));
    // The box itself is among them when it holds another box; the words alone are what count.
    const walk = window.document.createTreeWalker(el, NodeFilter.SHOW_TEXT), words: Box[] = [];
    while (walk.nextNode()) { r.selectNodeContents(walk.currentNode); for (const c of r.getClientRects()) if (c.width) words.push(toBox(c)); }
    q = union(words) ?? q;
    return q && q.w < b.w - 6 ? { x: Math.max(b.x, q.x - 2), y: b.y, w: Math.min(b.w, q.w + 4), h: b.h } : b;
  };
  const movePiece = (L: NonNullable<ReturnType<typeof readPieces>>, key: string, from: Box, tight: boolean, dx: number, dy: number) => {
    let x = from.x + dx, y = from.y + dy;
    if (mode === 'order') { x = Math.min(Math.max(x, L.B.x), Math.max(L.B.x, L.B.x + L.B.w - from.w)); y = Math.max(y, L.B.y); }
    const place: Place = { ...L.at[key], x: pct((x - L.B.x) / L.B.w), y: r1(y - L.B.y), ...(tight ? { w: pct(from.w / L.B.w), fit: true } : {}) };
    return { m: looseFrame(L, key, place, { ...from, x, y }), b: { ...from, x, y } };
  };
  const startPiece = (e: React.PointerEvent, sid: string, key: string) => {
    const L = readPieces(sid); if (!L?.boxes[key]) return false;
    const ink = key.startsWith('school:') && !SIZED.test(key) ? inkOf(sid, key, L.boxes[key]) : L.boxes[key], tight = ink !== L.boxes[key];
    const rest = Object.entries(L.boxes).filter(([k]) => k !== key).map(([, b]) => b);
    const xs = [L.B.x, L.B.x + L.B.w / 2, L.B.x + L.B.w, ...rest.flatMap(b => [b.x, b.x + b.w / 2, b.x + b.w])], ys = [L.B.y, ...rest.flatMap(b => [b.y, b.y + b.h / 2, b.y + b.h])];
    track(e, {
      move: (_q, d, ev) => {
        let dx = d.x, dy = d.y, guides = { v: null as number | null, h: null as number | null };
        if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        if (p.snap && !ev.ctrlKey && !ev.metaKey) { const s = snapBox({ ...ink, x: ink.x + dx, y: ink.y + dy }, xs, ys, 5 / scale); dx += s.dx; dy += s.dy; guides = { v: s.vx, h: s.hy }; }
        const r = movePiece(L, key, ink, tight, dx, dy);
        show({ ms: [r.m], guides });
      },
      end: moved => (moved ? commit() : show(null)),
    });
    return true;
  };
  /** The corner of a picked piece: pictures and codes grow, words get a wider or narrower line. */
  const startPieceSize = (e: React.PointerEvent, sid: string, key: string) => {
    e.stopPropagation(); e.preventDefault();
    const L = readPieces(sid); if (!L?.boxes[key]) return;
    const b = L.boxes[key], st = (L.s as { style?: Record<string, number | string | undefined> }).style ?? {};
    const style = (path: string, v: number): DRCEMutation => ({ type: 'SET_SECTION_STYLE', sectionId: sid, path, value: Math.round(v) });
    track(e, {
      threshold: 1,
      move: (_q, d, ev) => {
        const k = Math.max(0.2, Math.max((b.w + d.x) / b.w, (b.h + d.y) / b.h));
        if (key === 'school:logo') { const f = Math.min(k, 400 / b.h); show({ ms: [style('logoWidth', Number(st.logoWidth ?? 64) * f), style('logoHeight', Number(st.logoHeight ?? 64) * f)] }); return; }
        if (key === 'photo') { const f = ev.shiftKey ? null : k; show({ ms: [partMutation(L.s, 'photo', { w: Math.max(24, Math.round(f ? b.w * f : b.w + d.x)), h: Math.max(24, Math.round(f ? b.h * f : b.h + d.y)) })] }); return; }
        if (key === 'code') {
          const old = (st.look ?? 'classic') === 'classic' && (st.code ?? 'bars') === 'bars';
          show({ ms: old ? [style('barcodeWidth', Math.max(20, b.w + d.x)), style('barcodeHeight', Math.max(20, Number(st.barcodeHeight ?? 64) + d.y))] : [style('codeSize', Math.max(40, b.w * k))] }); return;
        }
        const w = Math.min(Math.max(20, b.w + d.x), L.B.x + L.B.w - b.x);
        show({ ms: [looseFrame(L, key, { ...L.at[key], w: pct(w / L.B.w), fit: undefined }, b)], note: `${Math.round(w)}` });
      },
      end: m => (m ? commit() : show(null)),
    });
  };
  // With a piece picked, the arrow keys move it and Delete hides it; the section itself stays.
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = e => {
    const pk = parts.get(), el = e.target as HTMLElement | null;
    if (!pk || !sel.sectionIds.has(pk.sectionId) || sel.sectionIds.size + sel.shapeIds.size > 1 || editing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (el?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const by = e.shiftKey ? 10 : 1, step = ({ ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] } as Record<string, number[]>)[e.key];
    const s = find(pk.sectionId);
    if (step && pk.piece) {
      const L = readPieces(pk.sectionId); if (!L?.boxes[pk.piece]) return;
      e.preventDefault(); e.stopPropagation();
      onMutate(movePiece(L, pk.piece, L.boxes[pk.piece], false, step[0], step[1]).m, `piece/${pk.sectionId}/${pk.piece}`);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && s) {
      e.preventDefault(); e.stopPropagation();
      if (pk.key) onMutate(partMutation(s, pk.key, { hide: true }));
    } else if (e.key === 'Escape') { e.stopPropagation(); parts.pick(null); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keyRef.current(e); window.addEventListener('keydown', f, true); return () => window.removeEventListener('keydown', f, true); }, []);

  // ── resizing ──────────────────────────────────────────────────────────────
  const startResize = (e: React.PointerEvent, h: Handle) => {
    e.stopPropagation(); e.preventDefault();
    const pr = sel.primary; if (!pr) return;
    const at = boxOf(pr.kind, pr.id); if (!at) return;
    const lines = snapLines(new Set([pr.id]));
    const reach = 5 / scale;
    const pull = (b: Box): Box => {
      if (!p.snap || at.turn) return b;
      const best = (v: number, list: number[]) => list.reduce((m, t) => (Math.abs(t - v) < Math.abs(m - v) && Math.abs(t - v) <= reach ? t : m), Infinity);
      const o = { ...b };
      if (h.includes('e')) { const t = best(b.x + b.w, lines.xs); if (t !== Infinity) o.w = t - b.x; }
      if (h.includes('w')) { const t = best(b.x, lines.xs); if (t !== Infinity) { o.w = b.x + b.w - t; o.x = t; } }
      if (h.includes('s')) { const t = best(b.y + b.h, lines.ys); if (t !== Infinity) o.h = t - b.y; }
      if (h.includes('n')) { const t = best(b.y, lines.ys); if (t !== Infinity) { o.h = b.y + b.h - t; o.y = t; } }
      return o;
    };
    const size = (b: Box) => `${Math.round(b.w)} × ${Math.round(b.h)}`;

    if (pr.kind === 'shape') {
      const s = shapeOf(pr.id)!;
      track(e, {
        threshold: 1,
        move: (_q, d, ev) => {
          const keep = ratioKept(s) !== ev.shiftKey;
          let b = resizeBox(at.b, h, d.x, d.y, at.turn, keep);
          if (!keep) b = pull(b);
          show({ ms: [{ type: 'UPDATE_SHAPE', id: s.id, updates: fitShape(s, b) }], note: size(b) });
        },
        end: m => (m ? commit() : show(null)),
      });
      return;
    }

    const s = find(pr.id); if (!s) return;
    const list = findInTree(sections, s.id) ? sections : null;
    const parent = list ? parentOf(list, s.id)?.parent ?? null : null;
    const flow = flowBox();
    // Widths as they were when the drag began: the page changes while it goes on.
    const began: Record<string, Box> = {};
    for (const k of parent ? kidsOf(parent) : []) { const m = measure(k.id); if (m) began[k.id] = m.b; }
    const room = parent ? measure(parent.id)?.b.w ?? flow.w : flow.w;
    const style = (path: string, value: number): DRCEMutation => ({ type: 'SET_SECTION_STYLE', sectionId: s.id, path, value: Math.round(value) });
    track(e, {
      threshold: 1,
      move: (_q, d, ev) => {
        if (s.type === 'picture' && !isFree(s)) {
          const w0 = s.style.width ?? 120, h0 = s.style.height ?? 120;
          const b = resizeBox({ x: 0, y: 0, w: w0, h: h0 }, h, d.x, d.y, 0, !ev.shiftKey, 16);
          show({ ms: [style('width', b.w), style('height', b.h)], note: size(b) }); return;
        }
        const b = pull(resizeBox(at.b, h, d.x, d.y, at.turn, false, 16));
        const ms: DRCEMutation[] = [];
        const tall = h.includes('n') || h.includes('s'), wide = h.includes('e') || h.includes('w');
        if (s.type === 'picture') ms.push(style('width', b.w), style('height', b.h));
        if (tall) {
          if (s.type === 'spacer') ms.push(style('height', b.h));
          else if (s.type === 'chart') ms.push(style('height', (s.style.height ?? 170) + (b.h - at.b.h)));
          else if (s.type !== 'picture') ms.push({ type: 'SET_FRAME', sectionId: s.id, frame: { h: Math.round(b.h) } });
        }
        if (isFree(s)) ms.push({ type: 'FREE_SECTION', sectionId: s.id, x: r1(b.x - flow.x), y: r1(b.y - flow.y), w: r1(b.w) });
        else if (wide && parent && layoutOf(parent) === 'row') {
          // Share the line with the neighbour on that side; the rest of the row stays.
          const row = kidsOf(parent).filter(k => k.visible !== false), i = row.findIndex(k => k.id === s.id);
          const towardsNext = (h.includes('e')) !== Boolean(p.renderCtx.isRTL);
          const mate = row[towardsNext ? i + 1 : i - 1], mb = mate && began[mate.id];
          if (!mate || !mb) return;
          const both = at.b.w + mb.w, w = Math.min(Math.max(b.w, 24), both - 24);
          // Children without a share yet get one that matches how wide they are now.
          const share = row.map(k => k.frame?.grow ?? (began[k.id]?.w ?? 100) / 100);
          const sum = share[i] + share[row.indexOf(mate)];
          row.forEach((k, n) => { if (k !== s && k !== mate && k.frame?.grow == null) ms.push({ type: 'SET_FRAME', sectionId: k.id, frame: { grow: r1(share[n] * 10) / 10 } }); });
          const g = Math.round((sum * w / both) * 1000) / 1000;
          ms.push({ type: 'SET_FRAME', sectionId: s.id, frame: { grow: g } }, { type: 'SET_FRAME', sectionId: mate.id, frame: { grow: Math.round((sum - g) * 1000) / 1000 } });
          show({ ms, note: `${Math.round((w / both) * 100)}% / ${Math.round((1 - w / both) * 100)}%` }); return;
        } else if (wide) {
          const side = s.frame?.side;
          const w = side === 'center' ? at.b.w + (b.w - at.b.w) * 2 : b.w;
          ms.push({ type: 'SET_FRAME', sectionId: s.id, frame: w >= room - 3 ? { w: undefined, side: undefined } : { w: Math.round(w), ...(h.includes('w') && !side ? { side: 'right' as const } : {}) } });
        }
        show({ ms, note: size(b) });
      },
      end: m => (m ? commit() : show(null)),
    });
  };

  const startEnd = (e: React.PointerEvent, which: 1 | 2) => {
    e.stopPropagation(); e.preventDefault();
    const s = shapeOf(sel.primary!.id) as Extract<DRCEShape, { x1: number }> | null; if (!s) return;
    const fixed = which === 1 ? { x: s.x2, y: s.y2 } : { x: s.x1, y: s.y1 };
    track(e, {
      threshold: 1,
      move: (q, _d, ev) => {
        let { x, y } = q;
        // Nearly level, upright — or any eighth of a turn with Shift.
        const a = Math.atan2(y - fixed.y, x - fixed.x), len = Math.hypot(x - fixed.x, y - fixed.y);
        const near = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
        if (ev.shiftKey || (p.snap && Math.abs(a - near) * len < 5 / scale)) { x = fixed.x + Math.cos(near) * len; y = fixed.y + Math.sin(near) * len; }
        show({ ms: [{ type: 'UPDATE_SHAPE', id: s.id, updates: (which === 1 ? { x1: r1(x), y1: r1(y) } : { x2: r1(x), y2: r1(y) }) as Partial<DRCEShape> }] });
      },
      end: m => (m ? commit() : show(null)),
    });
  };

  const startTurn = (e: React.PointerEvent) => {
    e.stopPropagation(); e.preventDefault();
    const pr = sel.primary!; const at = boxOf(pr.kind, pr.id); if (!at) return;
    const c = { x: at.b.x + at.b.w / 2, y: at.b.y + at.b.h / 2 };
    track(e, {
      threshold: 1,
      move: (q, _d, ev) => {
        let a = (Math.atan2(q.y - c.y, q.x - c.x) * 180) / Math.PI + 90;
        const near = Math.round(a / 45) * 45;
        a = ev.shiftKey ? Math.round(a / 15) * 15 : Math.abs(a - near) < 3 ? near : Math.round(a);
        a = ((a % 360) + 360) % 360; if (a > 180) a -= 360;
        show({ ms: [pr.kind === 'shape' ? { type: 'UPDATE_SHAPE', id: pr.id, updates: { rotation: a } as Partial<DRCEShape> } : { type: 'SET_FRAME', sectionId: pr.id, frame: { rotate: a || undefined } }], note: `${a}°` });
      },
      end: m => (m ? commit() : show(null)),
    });
  };

  // ── results table columns ─────────────────────────────────────────────────
  const startColumn = (e: React.PointerEvent, i: number) => {
    e.stopPropagation(); e.preventDefault();
    const s = find(sel.primary!.id); if (s?.type !== 'results_table') return;
    const ths = [...(sectionEl(s.id)?.querySelectorAll<HTMLElement>('th[data-drce-col]') ?? [])];
    const ws = ths.map(t => t.getBoundingClientRect().width / scale), total = ws.reduce((a, b) => a + b, 0);
    const rtl = p.renderCtx.isRTL ? -1 : 1;
    track(e, {
      threshold: 1,
      move: (_q, d) => {
        // One side grows; the other side gives room, nearest column first, and none gets too thin to read.
        const next = [...ws], least = ws.map(w => Math.min(w, 34));
        const grow = d.x * rtl > 0 ? i : i + 1, step = d.x * rtl > 0 ? 1 : -1;
        let need = Math.abs(d.x), got = 0;
        for (let n = grow + step; n >= 0 && n < next.length && need > 0; n += step) { const t = Math.min(need, next[n] - least[n]); next[n] -= t; need -= t; got += t; }
        next[grow] += got;
        show({ ms: ths.map((t, n) => ({ type: 'SET_COLUMN_PROP', sectionId: s.id, columnId: t.dataset.drceCol!, path: 'width', value: `${Math.round((next[n] / total) * 1000) / 10}%` })), note: `${Math.round((next[i] / total) * 100)}% / ${Math.round((next[i + 1] / total) * 100)}%` });
      },
      end: m => (m ? commit() : show(null)),
    });
  };
  /** Drag a column by its heading to another place in the table. */
  const startColumnMove = (e: React.PointerEvent, s: Extract<DRCESection, { type: 'results_table' }>, colId: string) => {
    const ths = [...(sectionEl(s.id)?.querySelectorAll<HTMLElement>('th[data-drce-col]') ?? [])].map(t => ({ id: t.dataset.drceCol!, b: toBox(t.getBoundingClientRect()) }));
    const me = ths.find(t => t.id === colId); if (!me) return;
    let order: string[] | null = null;
    track(e, {
      move: (q, d) => {
        const rest = ths.filter(t => t.id !== colId);
        const before = (t: { b: Box }) => (p.renderCtx.isRTL ? q.x > t.b.x + t.b.w / 2 : q.x < t.b.x + t.b.w / 2);
        const at = rest.findIndex(before), ids = rest.map(t => t.id);
        ids.splice(at < 0 ? ids.length : at, 0, colId);
        const hidden = [...s.columns].sort((a, b) => a.order - b.order).map(c => c.id).filter(id => !ids.includes(id));
        order = [...ids, ...hidden];
        show({ ms: [{ type: 'REORDER_COLUMNS', sectionId: s.id, ids: order }], ghost: { ...me.b, x: me.b.x + d.x, label: 'Column' } });
      },
      end: m => { show(null); if (m && order) onMutate({ type: 'REORDER_COLUMNS', sectionId: s.id, ids: order }); },
    });
  };

  // ── pressing on the page ──────────────────────────────────────────────────
  const hit = (t: EventTarget | null): { kind: 'section' | 'shape'; id: string } | null => {
    const el = t as Element | null;
    const sh = el?.closest?.('[data-drce-shape-id]'); if (sh) return { kind: 'shape', id: sh.getAttribute('data-drce-shape-id')! };
    const se = el?.closest?.('[data-drce-section-id]'); if (se) return { kind: 'section', id: se.getAttribute('data-drce-section-id')! };
    return null;
  };
  const withGroup = (id: string) => { const g = shapeOf(id)?.group; return g ? shapes.filter(s => s.group === g).map(s => s.id) : [id]; };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || tool !== 'select' || nodesOf || (e.target as Element).closest('[data-stage-ui]')) return;
    (window.document.activeElement as HTMLElement | null)?.blur?.();
    const h = hit(e.target);
    const mouse = e.pointerType === 'mouse';
    if (mouse) e.preventDefault();

    if (!h) {
      if (!e.shiftKey) { selection.clear(); parts.pick(null); }
      if (!mouse) return;
      const o = origin(), from = { x: (e.clientX - o.x) / scale, y: (e.clientY - o.y) / scale };
      const was = e.shiftKey ? selection.snapshot() : null;
      track(e, {
        move: q => {
          const b = { x: Math.min(from.x, q.x), y: Math.min(from.y, q.y), w: Math.abs(q.x - from.x), h: Math.abs(q.y - from.y) };
          setMarquee(b);
          const a = sections.filter(s => { const m = measure(s.id); return m && (isFree(s) ? touches(b, m.b) : inside(m.b, b)); }).map(s => s.id);
          const c = [...new Set(shapes.filter(s => !s.hidden && touches(b, outer(shapeBox(s), shapeTurn(s)))).flatMap(s => withGroup(s.id)))];
          selection.set([...new Set([...(was?.sectionIds ?? []), ...a])], [...new Set([...(was?.shapeIds ?? []), ...c])]);
        },
        end: () => setMarquee(null),
      });
      return;
    }

    const now = selection.snapshot();
    const on = h.kind === 'section' ? now.sectionIds.has(h.id) : now.shapeIds.has(h.id);
    if (e.shiftKey) { for (const id of h.kind === 'shape' ? withGroup(h.id) : [h.id]) selection.toggle(h.kind, id); return; }
    const many = now.sectionIds.size + now.shapeIds.size > 1;
    // First press picks the section, the next one the word or cell inside it.
    const direct = h.kind === 'section' && !many && (on || find(h.id)?.type === 'header');   // the header is all pieces, so they answer at once
    const inside1 = (q: string) => { const el = direct ? (e.target as Element).closest<HTMLElement>(q) : null; return el?.closest('[data-drce-section-id]')?.getAttribute('data-drce-section-id') === h.id ? el : null; };
    const bit = inside1('[data-drce-part]'), pc = inside1('[data-drce-piece]')?.dataset.drcePiece;
    const wasPiece = parts.get()?.sectionId === h.id ? parts.get()?.piece : undefined;
    parts.pick(bit || pc ? { sectionId: h.id, key: bit?.dataset.drcePart ?? '', text: bit?.dataset.drcePartText ?? '', piece: pc } : null);
    if (!on) { if (h.kind === 'shape') selection.set([], withGroup(h.id)); else selection.select('section', h.id); }
    else if (now.primary?.id !== h.id) { if (many) selection.focus(h.kind, h.id); else selection.select(h.kind, h.id); }

    // With a finger, the page scrolls unless the thing was already picked; the grip on the toolbar always moves it.
    if (pc && (mouse || wasPiece === pc) && startPiece(e, h.id, pc)) return;
    if (!mouse) return;
    const s = h.kind === 'section' ? find(h.id) : null;
    const th = (e.target as Element).closest<HTMLElement>('th[data-drce-col]');
    if (s?.type === 'results_table' && on && !many && th) { startColumnMove(e, s, th.dataset.drceCol!); return; }
    startMove(e, h);
  };

  const editWords = useCallback((kind: 'section' | 'shape', id: string, colId?: string | null) => {
    if (kind === 'shape') {
      const s = shapeOf(id) as DRCETextShape | null; if (s?.type !== 'text') return false;
      setEditing({ key: id, box: shapeBox(s), target: { value: s.content, lines: true, save: v => ({ type: 'UPDATE_SHAPE', id, updates: { content: v } as Partial<DRCEShape> }) } });
      return true;
    }
    const s = find(id); if (!s) return false;
    const t = textTarget(s, p.renderCtx.language, colId); if (!t) return false;
    const cell = colId ? sectionEl(id)?.querySelector(`th[data-drce-col="${CSS.escape(colId)}"]`) : null;
    const box = cell ? toBox(cell.getBoundingClientRect()) : measure(id)?.b; if (!box) return false;
    setEditing({ key: id, box, target: t });
    return true;
  }, [shapeOf, find, toBox, measure, p.renderCtx.language]);

  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool !== 'select' || (e.target as Element).closest('[data-stage-ui]')) return;
    const h = hit(e.target); if (!h) return;
    if (h.kind === 'shape' && shapeOf(h.id)?.type === 'path') { setNodesOf(h.id); return; }
    const col = (e.target as Element).closest<HTMLElement>('th[data-drce-col]')?.dataset.drceCol;
    // A word inside a section is written in place; the column heading keeps its own way unless it was already changed here.
    const bit = (e.target as Element).closest<HTMLElement>('[data-drce-part]'), sec = h.kind === 'section' ? find(h.id) : null;
    const key = bit?.dataset.drcePart ?? '';
    if (sec && bit && (/^(head|total|sum|label|group|grade|name):/.test(key) || (/^school:/.test(key) && key !== 'school:logo')) && !(col && sec.frame?.parts?.[key]?.text === undefined)) {
      const was = bit.dataset.drcePartText ?? '';
      parts.pick({ sectionId: sec.id, key, text: was, piece: bit.closest<HTMLElement>('[data-drce-piece]')?.dataset.drcePiece });
      setEditing({ key: `${sec.id}:${key}`, box: toBox(bit.getBoundingClientRect()), target: { value: sec.frame?.parts?.[key]?.text ?? was, save: v => partMutation(sec, key, { text: v === was ? undefined : v }) } as TextTarget });
      return;
    }
    if (!editWords(h.kind, h.id, col)) p.onOpenLook();
  };

  // ── bringing something new onto the page ──────────────────────────────────
  useEffect(() => {
    const a = p.adding; if (!a) return;
    const root = p.scrollRef.current!;
    const over = (ev: PointerEvent) => { const r = root.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; };
    const middle = (): Pt => {
      const r = root.getBoundingClientRect(), o = origin();
      return { x: dims.width / 2, y: Math.min(Math.max((r.top + r.height / 2 - o.y) / scale, 60), dims.minHeight - 60) };
    };
    const centred = (at: Pt) => { const s = a.kind === 'shape' ? a.make(0, 0) : null; if (!s) return null; const b = shapeBox(s); return { ...s, ...fitShape(s, { ...b, x: at.x - b.w / 2, y: at.y - b.h / 2 }) } as DRCEShape; };
    let isOver = false, at: Pt | null = null;
    const move = (ev: PointerEvent) => {
      isOver = over(ev);
      const o = origin(); at = { x: (ev.clientX - o.x) / scale, y: (ev.clientY - o.y) / scale };
      if (!isOver) { show(null); return; }
      const free = a.kind === 'shape' || mode === 'free';
      const size = a.kind === 'shape' ? shapeBox(a.make(0, 0)) : { w: 280, h: 46 };
      show({ ms: [], drop: free ? null : dropAt(at, new Set()), ghost: { x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h, label: a.label } });
    };
    const done = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', give); show(null); p.onAddingDone(); };
    const give = () => done();
    const up = (ev: PointerEvent) => {
      const drop = liveRef.current?.drop, clicked = !at || !over(ev) && ev.target instanceof Element && !!ev.target.closest('[data-add-item]');
      const inPage = isOver; done();
      if (!clicked && !inPage) return;                      // let go somewhere else: nothing happens
      if (a.kind === 'shape') {
        const s = centred(clicked ? middle() : at!)!;
        onMutate({ type: 'ADD_SHAPE', shape: s }); selection.select('shape', s.id); return;
      }
      const s = a.make();
      if (!clicked && mode === 'free') {
        const f = flowBox(), w = Math.min(f.w, 380);
        onMutate({ type: 'ADD_SECTION', afterId: null, section: { ...s, frame: { ...(s.frame ?? {}), place: 'free', x: r1(at!.x - f.x - w / 2), y: r1(at!.y - f.y - 20), w } } as DRCESection });
      } else if (!clicked && drop) onMutate({ type: 'INSERT_SECTION', section: s, targetId: drop.id, side: readSide(drop) });
      else {
        // A click puts it after what is selected, or inside a selected empty container.
        const pr = selection.snapshot().primary, on = pr?.kind === 'section' ? findInTree(sections, pr.id) : null;
        if (on?.type === 'container') onMutate({ type: 'INSERT_SECTION', section: s, targetId: on.id, side: 'inside' });
        else if (on && !isFree(on)) onMutate({ type: 'INSERT_SECTION', section: s, targetId: on.id, side: 'bottom' });
        else onMutate({ type: 'ADD_SECTION', section: s, afterId: null });
      }
      selection.select('section', s.id);
      requestAnimationFrame(() => requestAnimationFrame(() => sectionEl(s.id)?.scrollIntoView({ block: 'nearest' })));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', give);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', give); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.adding]);

  const onDropFile = async (e: React.DragEvent) => {
    const file = e.dataTransfer.files?.[0]; if (!file) return;
    e.preventDefault();
    if (!file.type.startsWith('image/')) return;
    const o = origin(), x = (e.clientX - o.x) / scale, y = (e.clientY - o.y) / scale;
    const url = await p.onUploadImage(file); if (!url) return;
    const id = newId('sh');
    onMutate({ type: 'ADD_SHAPE', shape: { id, type: 'image', x: x - 80, y: y - 60, w: 160, h: 120, src: url, fit: 'contain', opacity: 1, rotation: 0 } });
    selection.select('shape', id);
  };

  // ── drawing it ────────────────────────────────────────────────────────────
  const px = (b: Box): React.CSSProperties => ({ position: 'absolute', left: (b.x + view.off) * scale, top: (b.y + view.off) * scale, width: b.w * scale, height: b.h * scale });
  const ids = [...sel.sectionIds, ...sel.shapeIds];
  const one = ids.length === 1 && sel.primary ? sel.primary : null;
  const oneShape = one?.kind === 'shape' ? shapeOf(one.id) : null;
  const oneSection = one?.kind === 'section' ? find(one.id) : null;
  const locked = Boolean(oneShape?.locked || oneSection?.frame?.locked);
  const oneBox = one ? view.boxes[one.id] : null;
  const isEnds = oneShape?.type === 'line' || oneShape?.type === 'arrow';
  const fixedSlot = Boolean(oneSection && (page?.pageHeader?.id === oneSection.id || page?.pageFooter?.id === oneSection.id));
  const busy = Boolean(live || marquee);
  const all = union(ids.flatMap(id => (view.boxes[id] ? [outer(view.boxes[id].b, view.boxes[id].turn)] : [])));
  const over = view.h > dims.minHeight + 2;
  const accent = '#4f46e5';

  return (
    <div
      ref={rootRef}
      data-stage="1"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onPointerMove={e => { if (busy || tool !== 'select') return; const h = hit(e.target); setHover(h?.id ?? null); }}
      onPointerLeave={() => setHover(null)}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
      onDrop={onDropFile}
      style={{ position: 'relative', minWidth: '100%', width: 'max-content', minHeight: '100%', padding: 28, boxSizing: 'border-box', userSelect: 'none', WebkitUserSelect: 'none' }}
    >
      <div style={{ position: 'relative', width: dims.width * scale, height: view.h * scale, margin: '0 auto' }}>
        <div ref={paperRef} style={{ position: 'absolute', left: 0, top: 0, width: dims.width, transform: `scale(${scale})`, transformOrigin: '0 0', background: '#fff', boxShadow: '0 4px 32px rgba(0,0,0,0.14)', cursor: tool === 'select' ? 'default' : 'crosshair' }}>
          {bitNow && sel.sectionIds.has(bitNow.sectionId) && <style>{`.drce-stage-page [data-drce-section-id="${CSS.escape(bitNow.sectionId)}"] [data-drce-part="${CSS.escape(bitNow.key)}"] { outline: 2px solid #f59e0b; outline-offset: -1px; }`}</style>}
          <DRCEDocumentRenderer document={shown} dataCtx={p.dataCtx} renderCtx={renderCtx} className="drce-stage-page" />
          {(tool !== 'select' || nodesOf) && (
            <div style={{ position: 'absolute', inset: view.off }}>
              <ShapeCanvas
                shapes={nodesOf ? shapes.filter(s => s.id === nodesOf) : []}
                activeTool={tool}
                selectedShapeId={nodesOf}
                onAddShape={s => {
                  onMutate({ type: 'ADD_SHAPE', shape: s });
                  selection.select('shape', s.id);
                  p.onToolDone();
                  if (s.type === 'text') setEditing({ key: s.id, box: shapeBox(s), target: { value: s.content, lines: true, save: v => ({ type: 'UPDATE_SHAPE', id: s.id, updates: { content: v } as Partial<DRCEShape> }) } });
                }}
                onUpdateShape={(id, u) => onMutate({ type: 'UPDATE_SHAPE', id, updates: u })}
                onSelectShape={id => { if (!id) setNodesOf(null); }}
              />
            </div>
          )}
        </div>

        {/* On top, in screen pixels */}
        <div data-stage-overlay="1" style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 20 }}>
          {p.grid && <div style={{ position: 'absolute', inset: 0, backgroundImage: `linear-gradient(to right, rgba(79,70,229,0.13) 1px, transparent 1px), linear-gradient(to bottom, rgba(79,70,229,0.13) 1px, transparent 1px)`, backgroundSize: `${GRID * 2 * scale}px ${GRID * 2 * scale}px` }} />}
          {over && Array.from({ length: Math.floor((view.h - 2) / dims.minHeight) }, (_, i) => (
            <div key={i} style={{ position: 'absolute', left: -14, right: -14, top: (i + 1) * dims.minHeight * scale, borderTop: '1.5px dashed #dc2626' }}>
              <span style={{ position: 'absolute', right: 14, top: 2, background: '#dc2626', color: '#fff', fontSize: 10, padding: '1px 6px', borderRadius: 3 }}>Paper ends here. Anything below prints on another sheet.</span>
            </div>
          ))}
          {hover && !busy && !ids.includes(hover) && view.boxes[hover] && <div style={{ ...px(view.boxes[hover].b), transform: turnCss(view.boxes[hover].turn), outline: '1.5px solid rgba(79,70,229,0.45)', borderRadius: 2 }} />}
          {ids.map(id => view.boxes[id] && (
            <div key={id} data-stage-box={id} style={{ ...px(view.boxes[id].b), transform: turnCss(view.boxes[id].turn), outline: `1.5px ${locked ? 'dashed' : 'solid'} ${accent}`, borderRadius: 1 }} />
          ))}
          {all && ids.length > 1 && <div style={{ ...px(all), outline: '1px dashed rgba(79,70,229,0.6)', outlineOffset: 4 }} />}

          {/* Handles */}
          {oneBox && !locked && !live && !nodesOf && !editing && !fixedSlot && (isEnds
            ? ([1, 2] as const).map(n => {
              const s = oneShape as Extract<DRCEShape, { x1: number }>;
              return <Knob key={n} at={{ x: ((n === 1 ? s.x1 : s.x2) + view.off) * scale, y: ((n === 1 ? s.y1 : s.y2) + view.off) * scale }} cursor="crosshair" round onDown={e => startEnd(e, n)} name={`end-${n}`} />;
            })
            : (
              <div style={{ ...px(oneBox.b), transform: turnCss(oneBox.turn) }}>
                {HANDLES.filter(h => usable(h, oneSection, oneBox.b, scale)).map(h => {
                  const x = h.includes('e') ? 1 : h.includes('w') ? 0 : 0.5, y = h.includes('s') ? 1 : h.includes('n') ? 0 : 0.5;
                  return <Knob key={h} name={h} at={{ x: oneBox.b.w * scale * x, y: oneBox.b.h * scale * y }} cursor={CURSOR[h]} onDown={e => startResize(e, h)} />;
                })}
                {(one!.kind === 'shape' || (oneSection && isFree(oneSection))) && (
                  <>
                    <div style={{ position: 'absolute', left: '50%', bottom: -20, width: 1, height: 20, background: accent }} />
                    <Knob name="turn" round at={{ x: (oneBox.b.w * scale) / 2, y: oneBox.b.h * scale + 24 }} cursor="grab" onDown={startTurn} title="Turn" />
                  </>
                )}
              </div>
            ))}

          {/* The piece picked inside the section */}
          {view.piece && bitNow?.piece && oneSection && !locked && !editing && (
            <div data-stage-piece={bitNow.piece} style={{ ...px(view.piece), outline: '1.5px dashed #f59e0b', outlineOffset: 2 }}>
              {!live && !oneSection.frame?.rotate && <Knob name="piece" at={{ x: view.piece.w * scale + 3, y: view.piece.h * scale + 3 }} cursor="nwse-resize" title="Drag to change the size" onDown={e => startPieceSize(e, oneSection.id, bitNow.piece!)} />}
            </div>
          )}

          {/* Table column edges */}
          {oneSection?.type === 'results_table' && !live && !editing && view.cols.slice(0, -1).map((c, i) => (
            <div key={c.id} data-stage-ui data-stage-col={i} title="Drag to change the column width" onPointerDown={e => startColumn(e, i)}
              style={{ position: 'absolute', left: ((p.renderCtx.isRTL ? view.cols[i + 1].x : c.x) + view.off) * scale - 4, top: (c.y + view.off) * scale, width: 8, height: c.h * scale, cursor: 'col-resize', pointerEvents: 'auto', touchAction: 'none' }}>
              <div style={{ margin: '0 auto', width: 3, height: '100%', background: accent, opacity: 0.55, borderRadius: 2 }} />
            </div>
          ))}

          {/* What the drag would do */}
          {live?.guides?.v != null && <div style={{ position: 'absolute', left: (live.guides.v + view.off) * scale, top: -14, bottom: -14, borderLeft: '1px solid #db2777' }} />}
          {live?.guides?.h != null && <div style={{ position: 'absolute', top: (live.guides.h + view.off) * scale, left: -14, right: -14, borderTop: '1px solid #db2777' }} />}
          {live?.drop && <div data-stage-drop={live.drop.side} style={{ ...px(live.drop.line), ...(live.drop.side === 'inside' ? { outline: `2px solid ${accent}`, background: 'rgba(79,70,229,0.12)' } : { background: accent, borderRadius: 3, minWidth: 4, minHeight: 4 }) }} />}
          {live?.ghost && (
            <div style={{ ...px(live.ghost), background: 'rgba(79,70,229,0.10)', border: `1.5px solid ${accent}`, borderRadius: 4 }}>
              <span style={{ position: 'absolute', left: -1, top: -20, background: accent, color: '#fff', fontSize: 11, fontWeight: 600, padding: '1px 7px', borderRadius: 4, whiteSpace: 'nowrap' }}>{live.ghost.label}</span>
            </div>
          )}
          {live?.note && all && <div style={{ position: 'absolute', left: (all.x + view.off + all.w / 2) * scale, top: (all.y + view.off + all.h) * scale + 8, transform: 'translateX(-50%)', background: '#0f172a', color: '#fff', fontSize: 11, padding: '2px 7px', borderRadius: 4, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{live.note}</div>}
          {marquee && <div style={{ ...px(marquee), border: `1px solid ${accent}`, background: 'rgba(79,70,229,0.08)' }} />}

          {all && !busy && !editing && !nodesOf && tool === 'select' && (
            <StageToolbar
              doc={doc} sections={sections} ids={ids} box={{ x: (all.x + view.off) * scale, y: (all.y + view.off) * scale, w: all.w * scale, h: all.h * scale }}
              width={dims.width * scale} turnSpace={Boolean(one && !isEnds)} page={{ w: dims.width, h: dims.minHeight }} flow={flowBox} boxOf={boxOf}
              onMutate={onMutate} fixedSlot={fixedSlot}
              onGrip={e => { const pr = selection.snapshot().primary; if (pr) { e.preventDefault(); startMove(e, pr); } }}
              onEditWords={one ? () => editWords(one.kind, one.id) || p.onOpenLook() : undefined}
              onEditPoints={oneShape?.type === 'path' ? () => setNodesOf((oneShape as DRCEPathShape).id) : undefined}
            />
          )}
          {nodesOf && (
            <div data-stage-ui style={{ position: 'absolute', top: -6, left: '50%', transform: 'translate(-50%, -100%)', pointerEvents: 'auto' }}>
              <button type="button" onClick={() => setNodesOf(null)} className="px-3 py-1 rounded-md bg-indigo-600 text-white text-xs font-semibold shadow">Done moving points</button>
            </div>
          )}
          {editing && <WordsBox key={editing.key} box={px(editing.box)} target={editing.target} rtl={p.renderCtx.isRTL} onDone={v => { const t = editing.target; setEditing(null); if (v !== null && v !== t.value) onMutate(t.save(v)); }} />}
        </div>
      </div>
    </div>
  );
}

const turnCss = (t: number) => (t ? `rotate(${t}deg)` : undefined);
const CURSOR: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

/** On a low or narrow thing the middle handles would cover the corners. A section in normal order has no top to pull. */
function usable(h: Handle, s: DRCESection | null, b: Box, scale: number): boolean {
  if (h === 'n' || h === 's') { if (b.w * scale < 44) return false; }
  if (h === 'e' || h === 'w') { if (b.h * scale < 34 && !(s && !isFree(s))) return false; }
  if (s && !isFree(s)) return s.type === 'spacer' ? h === 's' : ['e', 'w', 's', 'se'].includes(h);
  return true;
}

function Knob({ at, cursor, onDown, round, name, title }: { at: Pt; cursor: string; onDown: (e: React.PointerEvent) => void; round?: boolean; name: string; title?: string }) {
  return (
    <div data-stage-ui data-stage-knob={name} title={title} onPointerDown={onDown}
      style={{ position: 'absolute', left: at.x - 11, top: at.y - 11, width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor, pointerEvents: 'auto', touchAction: 'none' }}>
      <div style={{ width: 9, height: 9, background: '#fff', border: '1.5px solid #4f46e5', borderRadius: round ? '50%' : 2, boxShadow: '0 1px 2px rgba(0,0,0,0.2)' }} />
    </div>
  );
}

function WordsBox({ box, target, onDone, rtl }: { box: React.CSSProperties; target: TextTarget; onDone: (v: string | null) => void; rtl?: boolean }) {
  const [v, setV] = useState(target.value);
  const ref = useRef<HTMLTextAreaElement>(null);
  const over = useRef(false);
  const finish = (x: string | null) => { if (!over.current) { over.current = true; onDone(x); } };
  useEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  return (
    <textarea
      ref={ref} data-stage-ui data-stage-words value={v} dir={rtl ? 'rtl' : 'auto'} rows={target.lines ? 3 : 1}
      onChange={e => setV(e.target.value)} onBlur={() => finish(v)}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') finish(null);
        else if (e.key === 'Enter' && (!target.lines || e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(v); }
      }}
      style={{ ...box, minWidth: 120, minHeight: target.lines ? 64 : 30, boxSizing: 'border-box', padding: '5px 8px', fontSize: 14, lineHeight: 1.35, color: '#0f172a', background: '#fff', border: '2px solid #4f46e5', borderRadius: 4, outline: 'none', resize: 'both', pointerEvents: 'auto', boxShadow: '0 4px 14px rgba(15,23,42,0.2)', userSelect: 'text', WebkitUserSelect: 'text' }}
    />
  );
}

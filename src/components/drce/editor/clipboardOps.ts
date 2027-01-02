/**
 * DRCE clipboard operations (Phase 2 — canvas controls).
 *
 * Single source of truth for duplicate / copy / paste of sections + shapes,
 * shared by the StageToolbar buttons AND the editor keyboard shortcuts
 * (Ctrl+D / Ctrl+C / Ctrl+V) so the two can never drift. Extracted verbatim
 * from the toolbar's original implementations (Phase 0 fix H4 id-rewrite).
 */
import { selection, type SelectionState } from './selectionStore';
import { newSectionId, newShapeId, newColumnId, newFieldId, newItemId, newId } from '@/lib/drce/ids';
import { allSections } from '@/lib/drce/kits';
import { findInTree, parentOf } from '@/lib/drce/layout';
import { fitShape, shapeBox } from '@/lib/drce/geometry';
import type { DRCEDocument, DRCEMutation, DRCESection, DRCEShape } from '@/lib/drce/schema';

type Emit = (m: DRCEMutation) => void;

export function findSectionDeep(arr: DRCESection[], id: string): DRCESection | null {
  for (const s of arr) {
    if (s.id === id) return s;
    if (s.type === 'container') {
      const hit = findSectionDeep((s as { children?: DRCESection[] }).children ?? [], id);
      if (hit) return hit;
    }
  }
  return null;
}

export function deepClone<T>(v: T): T { return JSON.parse(JSON.stringify(v)); }

/**
 * Rewrite every id in a cloned section subtree so a duplicate/paste never ships
 * duplicate keys (section, container children, table columns, fields, comment
 * items, inner shape id; table cell overrides are dropped as they'd be stale).
 */
export function rewriteIdsDeep(s: DRCESection): DRCESection {
  const out = { ...s, id: newSectionId(s.type) } as DRCESection & Record<string, unknown>;
  if (s.type === 'container') {
    const c = out as unknown as { children?: DRCESection[] };
    c.children = (c.children ?? []).map(rewriteIdsDeep);
  }
  if ('columns' in out && Array.isArray((out as { columns?: { id: string }[] }).columns)) {
    (out as { columns: { id: string }[] }).columns =
      (out as { columns: { id: string }[] }).columns.map(c => ({ ...c, id: newColumnId() }));
  }
  if ('fields' in out && Array.isArray((out as { fields?: { id: string }[] }).fields)) {
    (out as { fields: { id: string }[] }).fields =
      (out as { fields: { id: string }[] }).fields.map(f => ({ ...f, id: newFieldId() }));
  }
  if ('items' in out && Array.isArray((out as { items?: { id: string }[] }).items)) {
    (out as { items: { id: string }[] }).items =
      (out as { items: { id: string }[] }).items.map(it => ({ ...it, id: newItemId() }));
  }
  if (s.type === 'shape') {
    const shp = (out as unknown as { shape?: { id: string } }).shape;
    if (shp) shp.id = newShapeId();
  }
  if (s.type === 'table') (out as { cells?: Record<string, unknown> }).cells = {};
  return out as DRCESection;
}

/** Every drawing on every page. */
export function allShapes(doc: DRCEDocument): DRCEShape[] {
  return [...(doc.shapes ?? []), ...(doc.pages ?? []).flatMap(p => p.shapes ?? [])];
}
export const findShape = (doc: DRCEDocument, id: string) => allShapes(doc).find(s => s.id === id) ?? null;
export const findSection = (doc: DRCEDocument, id: string) => allSections(doc).find(s => s.id === id) ?? null;

/** The list of sections (a page, or the single page) holding `id`. */
export function listOf(doc: DRCEDocument, id: string): DRCESection[] | null {
  return [doc.sections ?? [], ...(doc.pages ?? []).map(p => p.sections ?? [])].find(l => findInTree(l, id)) ?? null;
}

export function cloneShape(sh: DRCEShape, offset = 16, group?: string): DRCEShape {
  const b = shapeBox(sh);
  return { ...deepClone(sh), ...fitShape(sh, { ...b, x: b.x + offset, y: b.y + offset }), id: newShapeId(), ...(sh.group ? { group: group ?? sh.group } : {}) } as DRCEShape;
}

/** A copy of a fixed section sits a little to the side; one in normal order follows the original. */
export function cloneSectionMutation(doc: DRCEDocument, s: DRCESection): { id: string; m: DRCEMutation } {
  const clone = rewriteIdsDeep(deepClone(s));
  if (clone.frame?.place === 'free') {
    clone.frame = { ...clone.frame, x: (clone.frame.x ?? 0) + 16, y: (clone.frame.y ?? 0) + 16 };
    return { id: clone.id, m: { type: 'INSERT_SECTION', section: clone, targetId: s.id, side: 'bottom' } };
  }
  const list = listOf(doc, s.id);
  const row = list && parentOf(list, s.id)?.parent?.style?.layout === 'row';
  return { id: clone.id, m: { type: 'INSERT_SECTION', section: clone, targetId: s.id, side: row ? 'right' : 'bottom' } };
}

/** Copy everything selected, in one undo step. */
export function duplicateSelection(doc: DRCEDocument, sel: SelectionState, emit: Emit): void {
  const ms: DRCEMutation[] = [], sections: string[] = [], shapes: string[] = [];
  for (const id of sel.sectionIds) {
    const s = findSection(doc, id); if (!s) continue;
    const c = cloneSectionMutation(doc, s); ms.push(c.m); sections.push(c.id);
  }
  const groups = new Map<string, string>();
  for (const id of sel.shapeIds) {
    const sh = findShape(doc, id); if (!sh) continue;
    if (sh.group && !groups.has(sh.group)) groups.set(sh.group, newId('grp'));
    const c = cloneShape(sh, 16, sh.group ? groups.get(sh.group) : undefined);
    ms.push({ type: 'ADD_SHAPE', shape: c }); shapes.push(c.id);
  }
  if (!ms.length) return;
  emit({ type: 'BATCH', mutations: ms });
  selection.set(sections, shapes);
}

/** Copy the current multi-selection (sections + shapes) into the clipboard. */
export function copySelection(doc: DRCEDocument, sel: SelectionState): boolean {
  const sections = [...sel.sectionIds].map(id => findSection(doc, id)).filter((x): x is DRCESection => !!x);
  const shapes = [...sel.shapeIds].map(id => findShape(doc, id)).filter((x): x is DRCEShape => !!x);
  if (!sections.length && !shapes.length) return false;
  selection.copy(sections, shapes);
  return true;
}

/** Paste whatever is in the clipboard onto the page being edited. */
export function pasteClipboard(emit: Emit): void {
  const cb = selection.getClipboard();
  if (!cb) return;
  const ms: DRCEMutation[] = [], sections: string[] = [], shapes: string[] = [], groups = new Map<string, string>();
  for (const s of cb.sections) {
    const c = rewriteIdsDeep(deepClone(s));
    if (c.frame?.grow != null) { const { grow: _g, ...f } = c.frame; c.frame = Object.keys(f).length ? f : undefined; }
    ms.push({ type: 'ADD_SECTION', section: c, afterId: null }); sections.push(c.id);
  }
  for (const sh of cb.shapes) {
    if (sh.group && !groups.has(sh.group)) groups.set(sh.group, newId('grp'));
    const c = cloneShape(sh, 16, sh.group ? groups.get(sh.group) : undefined);
    ms.push({ type: 'ADD_SHAPE', shape: c }); shapes.push(c.id);
  }
  if (!ms.length) return;
  emit({ type: 'BATCH', mutations: ms });
  selection.set(sections, shapes);
}

// ── Copy only the look ──────────────────────────────────────────────────────

const PLACE_KEYS = ['place', 'x', 'y', 'w', 'h', 'grow', 'side', 'rotate', 'z', 'locked'];
const SHAPE_LOOK = ['fill', 'fill2', 'fillAngle', 'stroke', 'strokeWidth', 'opacity', 'radius', 'dashed', 'shadow', 'color', 'background',
  'fontFamily', 'fontSize', 'bold', 'italic', 'underline', 'align', 'vAlign', 'letterSpacing', 'lineHeight', 'mask', 'borderColor', 'borderWidth', 'fg', 'bg', 'arrowSize', 'endArrow', 'startArrow'];
let look: { type: string; style?: Record<string, unknown>; frame?: Record<string, unknown>; shape?: Record<string, unknown> } | null = null;
export const hasLook = () => look !== null;

export function copyLook(doc: DRCEDocument, sel: SelectionState): boolean {
  const p = sel.primary;
  if (!p) return false;
  if (p.kind === 'section') {
    const s = findSection(doc, p.id); if (!s) return false;
    look = {
      type: s.type,
      style: deepClone((s as { style?: Record<string, unknown> }).style ?? {}),
      frame: Object.fromEntries(Object.entries(s.frame ?? {}).filter(([k]) => !PLACE_KEYS.includes(k))),
    };
  } else {
    const s = findShape(doc, p.id) as unknown as Record<string, unknown> | null; if (!s) return false;
    look = { type: 'shape', shape: Object.fromEntries(SHAPE_LOOK.filter(k => s[k] !== undefined).map(k => [k, s[k]])) };
  }
  return true;
}

export function pasteLook(doc: DRCEDocument, sel: SelectionState, emit: Emit): void {
  if (!look) return;
  const ms: DRCEMutation[] = [];
  for (const id of sel.sectionIds) {
    const s = findSection(doc, id); if (!s || !look.frame) continue;
    const clear = Object.fromEntries(Object.keys(s.frame ?? {}).filter(k => !PLACE_KEYS.includes(k)).map(k => [k, undefined]));
    ms.push({ type: 'SET_FRAME', sectionId: id, frame: { ...clear, ...look.frame } });
    // A section's own settings only make sense on the same kind of section. Where it stands stays.
    if (s.type === look.type) for (const [k, v] of Object.entries(look.style ?? {})) {
      if (!['position', 'left', 'top', 'width', 'height', 'layout'].includes(k)) ms.push({ type: 'SET_SECTION_STYLE', sectionId: id, path: k, value: v });
    }
  }
  for (const id of sel.shapeIds) {
    const s = findShape(doc, id) as unknown as Record<string, unknown> | null; if (!s || !look.shape) continue;
    const from = look.shape;
    const text = s.type === 'text';
    const u = Object.fromEntries(Object.entries(from).filter(([k]) => k in s || ['fill2', 'fillAngle', 'shadow', 'dashed'].includes(k) || (text && SHAPE_LOOK.indexOf(k) >= 9)));
    ms.push({ type: 'UPDATE_SHAPE', id, updates: u as Partial<DRCEShape> });
  }
  if (ms.length) emit({ type: 'BATCH', mutations: ms });
}

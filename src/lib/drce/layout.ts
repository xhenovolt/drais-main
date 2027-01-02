/**
 * Moving sections around by dropping them on a side of another section.
 * Pure functions over the section tree — see PLACE_SECTION in mutations.ts.
 */
import type { DRCEContainerSection, DRCEDocument, DRCESection } from './schema';
import { newSectionId } from './ids';

export type DropSide = 'top' | 'bottom' | 'left' | 'right' | 'inside';

const kids = (s: DRCESection): DRCESection[] => (s.type === 'container' ? (s as DRCEContainerSection).children ?? [] : []);
const byOrder = (a: DRCESection[]) => [...a].sort((x, y) => x.order - y.order);
const number = (a: DRCESection[]) => a.map((s, i) => (s.order === i ? s : { ...s, order: i }));

export function findInTree(arr: DRCESection[], id: string): DRCESection | null {
  for (const s of arr) {
    if (s.id === id) return s;
    const hit = findInTree(kids(s), id);
    if (hit) return hit;
  }
  return null;
}

/** The array holding `id` and the container it belongs to (null = the page). */
export function parentOf(arr: DRCESection[], id: string, parent: DRCEContainerSection | null = null): { parent: DRCEContainerSection | null } | null {
  for (const s of arr) {
    if (s.id === id) return { parent };
    if (s.type === 'container') {
      const hit = parentOf(kids(s), id, s as DRCEContainerSection);
      if (hit) return hit;
    }
  }
  return null;
}

/** Remove `id`. Rows that were made by dropping and now hold one section or none are undone. */
export function takeOut(arr: DRCESection[], id: string): DRCESection[] {
  const out: DRCESection[] = [];
  for (const s of byOrder(arr)) {
    if (s.id === id) continue;
    if (s.type !== 'container' || !findInTree(kids(s), id)) { out.push(s); continue; }
    const c = { ...(s as DRCEContainerSection), children: takeOut(kids(s), id) };
    if (c.auto && c.children.length === 0) continue;
    if (c.auto && c.children.length === 1) {
      const only = c.children[0];
      const { grow: _g, ...rest } = only.frame ?? {};
      // Keep a row share only if the row itself had one.
      const frame = c.frame?.grow != null ? { ...rest, grow: c.frame.grow } : rest;
      out.push({ ...only, frame: Object.keys(frame).length ? frame : undefined } as DRCESection);
      continue;
    }
    out.push(c);
  }
  return number(out);
}

/** In a row the share decides the width, so a width of its own goes. */
function widthless(f: DRCESection['frame']) { const { w: _w, ...rest } = f ?? {}; return rest; }

function wrap(layout: 'row' | 'stack', items: DRCESection[], outer: DRCESection): DRCEContainerSection {
  const grow = outer.frame?.grow;
  return {
    id: newSectionId('container'), type: 'container', visible: true, auto: true, order: outer.order,
    children: number(items.map(i => {
      const frame = { ...(i.frame ?? {}) };
      delete frame.grow;
      if (layout === 'row') { frame.grow = 1; delete frame.w; }
      return { ...i, frame: Object.keys(frame).length ? frame : undefined } as DRCESection;
    })),
    style: layout === 'row' ? { layout: 'row', gap: 12, align: 'stretch' } : { layout: 'stack', gap: 8 },
    ...(grow != null ? { frame: { grow } } : {}),
  } as DRCEContainerSection;
}

function putIn(arr: DRCESection[], moving: DRCESection, targetId: string, side: DropSide, parentLayout: string): DRCESection[] {
  const out: DRCESection[] = [];
  for (const s of byOrder(arr)) {
    if (s.id === targetId) {
      if (side === 'inside' && s.type === 'container') {
        const c = s as DRCEContainerSection;
        const row = (c.style?.layout ?? 'stack') === 'row';
        const m = row ? { ...moving, frame: { ...(moving.frame ?? {}), grow: 1 } } as DRCESection : moving;
        out.push({ ...c, children: number([...byOrder(kids(c)), m]) });
        continue;
      }
      const sideways = side === 'left' || side === 'right';
      const before = side === 'left' || side === 'top';
      const sameDirection = parentLayout === 'grid' || (sideways ? parentLayout === 'row' : parentLayout !== 'row');
      if (sameDirection) {
        const m = parentLayout === 'row'
          ? { ...moving, frame: { ...widthless(moving.frame), grow: s.frame?.grow ?? 1 } } as DRCESection
          : moving;
        // A row's older children may have no share yet; give the target one so both show side by side.
        const t = parentLayout === 'row' && s.frame?.grow == null ? { ...s, frame: { ...(s.frame ?? {}), grow: 1 } } as DRCESection : s;
        out.push(...(before ? [m, t] : [t, m]));
      } else {
        out.push(wrap(sideways ? 'row' : 'stack', before ? [moving, s] : [s, moving], s));
      }
      continue;
    }
    if (s.type === 'container') {
      const c = s as DRCEContainerSection;
      out.push(findInTree(kids(c), targetId)
        ? { ...c, children: putIn(kids(c), moving, targetId, side, c.style?.layout ?? 'stack') }
        : c);
    } else out.push(s);
  }
  return number(out);
}

/** The section arrays of a document, with a way to write them back. */
function trees(doc: DRCEDocument): Array<{ get: DRCESection[]; set: (d: DRCEDocument, a: DRCESection[]) => DRCEDocument }> {
  return [
    { get: doc.sections ?? [], set: (d, a) => ({ ...d, sections: a }) },
    ...(doc.pages ?? []).map(p => ({
      get: p.sections ?? [],
      set: (d: DRCEDocument, a: DRCESection[]) => ({ ...d, pages: d.pages!.map(x => (x.id === p.id ? { ...x, sections: a } : x)) }),
    })),
  ];
}

/** The section without a fixed place. Its look stays. Also undoes the older way of fixing a place (style.position). */
function inTurn(s: DRCESection): DRCESection {
  const { place, x: _x, y: _y, grow: _g, ...look } = s.frame ?? {};
  if (place === 'free') delete look.w;
  const out = { ...s, frame: Object.keys(look).length ? look : undefined } as DRCESection & { style?: Record<string, unknown> };
  if (out.style?.position === 'absolute') {
    const { position: _p, left: _l, top: _t, width: _w, height: _h, ...style } = out.style;
    out.style = style;
  }
  return out;
}

export function releaseSection(doc: DRCEDocument, id: string): DRCEDocument {
  const t = trees(doc).find(x => findInTree(x.get, id));
  if (!t) return doc;
  const walk = (a: DRCESection[]): DRCESection[] => a.map(s => s.id === id ? inTurn(s)
    : s.type === 'container' ? { ...s, children: walk(kids(s)) } as DRCESection : s);
  return t.set(doc, walk(t.get));
}

export function freeSection(doc: DRCEDocument, id: string, x: number, y: number, w: number): DRCEDocument {
  const t = trees(doc).find(a => findInTree(a.get, id));
  if (!t) return doc;
  const was = findInTree(t.get, id)!;
  const base = inTurn(was);
  const fixed = { ...base, frame: { ...(base.frame ?? {}), place: 'free', x, y, w } } as DRCESection;
  // Already at page level: keep its turn, so "put back in order" returns it to where it was.
  if (parentOf(t.get, id)?.parent === null) return t.set(doc, t.get.map(s => (s.id === id ? fixed : s)));
  const rest = takeOut(t.get, id);
  return t.set(doc, [...rest, { ...fixed, order: rest.length }]);
}

export function insertSection(doc: DRCEDocument, section: DRCESection, targetId: string, side: DropSide): DRCEDocument {
  const t = trees(doc).find(a => findInTree(a.get, targetId));
  return t ? t.set(doc, putIn(t.get, section, targetId, side, 'stack')) : doc;
}

export function placeSection(doc: DRCEDocument, sectionId: string, targetId: string, side: DropSide): DRCEDocument {
  if (sectionId === targetId) return doc;
  const from = trees(doc).find(t => findInTree(t.get, sectionId));
  if (!from) return doc;
  const found = findInTree(from.get, sectionId)!;
  if (findInTree([found], targetId)) return doc;                    // never into itself
  if (!trees(doc).some(t => findInTree(t.get, targetId))) return doc;

  const moving = inTurn(found);

  const without = from.set(doc, takeOut(from.get, sectionId));
  // Taking the section out may have undone the very row it was dropped on.
  const to = trees(without).find(t => findInTree(t.get, targetId));
  if (!to) return doc;
  return to.set(without, putIn(to.get, moving, targetId, side, 'stack'));
}

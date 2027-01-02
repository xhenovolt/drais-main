/** Box maths for moving, resizing, turning and lining up things on a page. Pure. */
import type { DRCEPathNode, DRCEPathShape, DRCEShape } from './schema';
import { refreshPathD } from './paths';

export interface Box { x: number; y: number; w: number; h: number }
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export const r1 = (n: number) => Math.round(n * 10) / 10;
const rad = (d: number) => (d * Math.PI) / 180;

const isLine = (s: DRCEShape): s is Extract<DRCEShape, { x1: number }> => s.type === 'line' || s.type === 'arrow';

function nodesBox(nodes: DRCEPathNode[]): Box {
  const xs: number[] = [], ys: number[] = [];
  for (const n of nodes) {
    xs.push(n.x); ys.push(n.y);
    if (n.cpInX != null && n.cpInY != null) { xs.push(n.cpInX); ys.push(n.cpInY); }
    if (n.cpOutX != null && n.cpOutY != null) { xs.push(n.cpOutX); ys.push(n.cpOutY); }
  }
  if (!xs.length) return { x: 0, y: 0, w: 1, h: 1 };
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) };
}

export function shapeBox(s: DRCEShape): Box {
  if (isLine(s)) return { x: Math.min(s.x1, s.x2), y: Math.min(s.y1, s.y2), w: Math.abs(s.x2 - s.x1), h: Math.abs(s.y2 - s.y1) };
  if (s.type === 'path') return nodesBox(s.nodes);
  return { x: s.x, y: s.y, w: s.w, h: s.h };
}

export const shapeTurn = (s: DRCEShape): number => (isLine(s) ? 0 : s.rotation || 0);

/** The change that puts a shape into `to` (moves, and stretches when the size differs). */
export function fitShape(s: DRCEShape, to: Box): Partial<DRCEShape> {
  const from = shapeBox(s);
  const sx = from.w ? to.w / from.w : 1, sy = from.h ? to.h / from.h : 1;
  const X = (v: number) => r1(to.x + (v - from.x) * sx), Y = (v: number) => r1(to.y + (v - from.y) * sy);
  if (isLine(s)) return { x1: X(s.x1), y1: Y(s.y1), x2: X(s.x2), y2: Y(s.y2) } as Partial<DRCEShape>;
  if (s.type === 'path') {
    const nodes = s.nodes.map(n => ({
      x: X(n.x), y: Y(n.y),
      ...(n.cpInX != null && n.cpInY != null ? { cpInX: X(n.cpInX), cpInY: Y(n.cpInY) } : {}),
      ...(n.cpOutX != null && n.cpOutY != null ? { cpOutX: X(n.cpOutX), cpOutY: Y(n.cpOutY) } : {}),
    }));
    const p = refreshPathD({ ...s, nodes } as DRCEPathShape);
    return { nodes: p.nodes, d: p.d } as Partial<DRCEShape>;
  }
  return { x: r1(to.x), y: r1(to.y), w: r1(to.w), h: r1(to.h) } as Partial<DRCEShape>;
}

/** Resize by a handle, for a box turned by `turn` degrees: the opposite side stays where it is on the page. */
export function resizeBox(b: Box, h: Handle, dx: number, dy: number, turn = 0, keepRatio = false, min = 8): Box {
  const c = Math.cos(rad(turn)), s = Math.sin(rad(turn));
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;               // pointer move in the box's own directions
  const gx = h.includes('e') ? 1 : h.includes('w') ? -1 : 0, gy = h.includes('s') ? 1 : h.includes('n') ? -1 : 0;
  let w = Math.max(min, b.w + lx * gx), hh = Math.max(min, b.h + ly * gy);
  if (keepRatio && b.w && b.h) {
    const k = gx && gy ? Math.max(w / b.w, hh / b.h) : gx ? w / b.w : hh / b.h;
    const k2 = Math.max(k, min / Math.min(b.w, b.h));
    w = b.w * k2; hh = b.h * k2;
  }
  // The centre moves half the growth, along the box's own directions.
  const mx = ((w - b.w) / 2) * gx, my = ((hh - b.h) / 2) * gy;
  const cx = b.x + b.w / 2 + mx * c - my * s, cy = b.y + b.h / 2 + mx * s + my * c;
  return { x: cx - w / 2, y: cy - hh / 2, w, h: hh };
}

/** The upright box around a turned one. */
export function outer(b: Box, turn = 0): Box {
  if (!turn) return b;
  const c = Math.abs(Math.cos(rad(turn))), s = Math.abs(Math.sin(rad(turn)));
  const w = b.w * c + b.h * s, h = b.w * s + b.h * c;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

export function union(bs: Box[]): Box | null {
  if (!bs.length) return null;
  const x = Math.min(...bs.map(b => b.x)), y = Math.min(...bs.map(b => b.y));
  return { x, y, w: Math.max(...bs.map(b => b.x + b.w)) - x, h: Math.max(...bs.map(b => b.y + b.h)) - y };
}

export const touches = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

export interface Snap { dx: number; dy: number; vx: number | null; hy: number | null }

/** How far to nudge `b` so an edge or its middle lines up with a neighbour's. */
export function snapBox(b: Box, xs: number[], ys: number[], reach: number): Snap {
  const best = (mine: number[], theirs: number[]) => {
    let d = 0, at: number | null = null, near = reach;
    for (const m of mine) for (const t of theirs) { const g = Math.abs(t - m); if (g <= near && (at === null || g < near)) { near = g; d = t - m; at = t; } }
    return { d, at };
  };
  const x = best([b.x, b.x + b.w / 2, b.x + b.w], xs), y = best([b.y, b.y + b.h / 2, b.y + b.h], ys);
  return { dx: x.d, dy: y.d, vx: x.at, hy: y.at };
}

export type Align = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'spread-x' | 'spread-y';

/** New places for several boxes: lined up inside `frame`, or spread with equal gaps. */
export function alignBoxes(boxes: Box[], how: Align, frame?: Box): Box[] {
  const f = frame ?? union(boxes)!;
  if (how === 'spread-x' || how === 'spread-y') {
    const k = how === 'spread-x' ? 'x' : 'y', z = how === 'spread-x' ? 'w' : 'h';
    const order = boxes.map((b, i) => i).sort((a, b) => boxes[a][k] - boxes[b][k]);
    const gap = boxes.length > 1 ? (f[z] - boxes.reduce((t, b) => t + b[z], 0)) / (boxes.length - 1) : 0;
    const out = boxes.slice();
    let at = f[k];
    for (const i of order) { out[i] = { ...boxes[i], [k]: at }; at += boxes[i][z] + gap; }
    return out;
  }
  return boxes.map(b => ({
    ...b,
    ...(how === 'left' ? { x: f.x } : how === 'center' ? { x: f.x + (f.w - b.w) / 2 } : how === 'right' ? { x: f.x + f.w - b.w } : {}),
    ...(how === 'top' ? { y: f.y } : how === 'middle' ? { y: f.y + (f.h - b.h) / 2 } : how === 'bottom' ? { y: f.y + f.h - b.h } : {}),
  }));
}

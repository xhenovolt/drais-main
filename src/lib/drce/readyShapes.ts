/** Ready-made drawings, built from the same path shape the pen tool makes, so every one stays editable. */
import type { DRCEPathNode, DRCEPathShape } from './schema';
import { refreshPathD } from './paths';
import { newShapeId } from './ids';

type N = [number, number, number?, number?, number?, number?]; // x y inX inY outX outY, all 0–1
const line = (...p: [number, number][]): N[] => p;
const burst = (n: number, inner: number): N[] => Array.from({ length: n * 2 }, (_, i) => {
  const a = -Math.PI / 2 + (Math.PI * i) / n, r = i % 2 ? inner : 1;
  return [0.5 + Math.cos(a) * r * 0.5, 0.5 + Math.sin(a) * r * 0.5] as N;
});

export interface ReadyShape { id: string; name: string; w: number; h: number; nodes: N[] }

export const READY_SHAPES: ReadyShape[] = [
  { id: 'arrow-block', name: 'Block arrow', w: 130, h: 60, nodes: line([0, .28], [.62, .28], [.62, 0], [1, .5], [.62, 1], [.62, .72], [0, .72]) },
  { id: 'chevron', name: 'Chevron', w: 120, h: 50, nodes: line([0, 0], [.8, 0], [1, .5], [.8, 1], [0, 1], [.2, .5]) },
  { id: 'tag', name: 'Tag', w: 120, h: 46, nodes: line([0, 0], [.84, 0], [1, .5], [.84, 1], [0, 1]) },
  { id: 'ribbon', name: 'Ribbon', w: 200, h: 46, nodes: line([0, 0], [1, 0], [.93, .5], [1, 1], [0, 1], [.07, .5]) },
  { id: 'bookmark', name: 'Bookmark', w: 46, h: 90, nodes: line([0, 0], [1, 0], [1, 1], [.5, .78], [0, 1]) },
  { id: 'slant', name: 'Slanted box', w: 140, h: 50, nodes: line([.14, 0], [1, 0], [.86, 1], [0, 1]) },
  { id: 'trapezoid', name: 'Trapezium', w: 130, h: 60, nodes: line([.18, 0], [.82, 0], [1, 1], [0, 1]) },
  { id: 'cut-box', name: 'Cut corners', w: 130, h: 70, nodes: line([.12, 0], [.88, 0], [1, .22], [1, .78], [.88, 1], [.12, 1], [0, .78], [0, .22]) },
  { id: 'plus', name: 'Cross', w: 70, h: 70, nodes: line([.34, 0], [.66, 0], [.66, .34], [1, .34], [1, .66], [.66, .66], [.66, 1], [.34, 1], [.34, .66], [0, .66], [0, .34], [.34, .34]) },
  { id: 'speech', name: 'Speech bubble', w: 150, h: 90, nodes: [[.1, 0, .04, 0], [.9, 0, , , .96, 0], [1, .14, 1, .06], [1, .6, , , 1, .68], [.9, .74, .96, .74], [.42, .74], [.2, 1], [.24, .74], [.1, .74, , , .04, .74], [0, .6, 0, .68], [0, .14, , , 0, .06]] },
  { id: 'shield', name: 'Shield', w: 80, h: 96, nodes: [[.5, 0], [1, .14], [1, .5, , , 1, .78], [.5, 1, .72, .93, .28, .93], [0, .5, 0, .78], [0, .14]] },
  { id: 'heart', name: 'Heart', w: 84, h: 78, nodes: [[.5, .24, .62, -.04, .38, -.04], [0, .32, 0, -.02, 0, .6], [.5, 1, .34, .82, .66, .82], [1, .32, 1, .6, 1, -.02]] },
  { id: 'drop', name: 'Drop', w: 60, h: 84, nodes: [[.5, 0, , , .6, .24], [1, .64, 1, .44, 1, .86], [.5, 1, .78, 1, .22, 1], [0, .64, 0, .86, 0, .44]] },
  { id: 'half-circle', name: 'Half circle', w: 120, h: 60, nodes: [[0, 1, , , 0, .45], [.5, 0, .22, 0, .78, 0], [1, 1, 1, .45]] },
  { id: 'wave', name: 'Wave band', w: 260, h: 50, nodes: [[0, .2, , , .2, -.2], [.5, .2, .34, -.05, .66, .45], [1, .2, .8, .6], [1, 1], [0, 1]] },
  { id: 'seal', name: 'Seal', w: 92, h: 92, nodes: burst(20, 0.88) },
  { id: 'burst', name: 'Burst', w: 92, h: 92, nodes: burst(12, 0.7) },
  { id: 'star4', name: 'Sparkle', w: 70, h: 70, nodes: burst(4, 0.34) },
];

/** SVG path of a ready shape inside a w×h box — used for the small pictures in the Add panel. */
export function readyNodes(r: ReadyShape, x: number, y: number, w: number, h: number): DRCEPathNode[] {
  return r.nodes.map(([a, b, c, d, e, f]) => ({
    x: x + a * w, y: y + b * h,
    ...(c != null && d != null ? { cpInX: x + c * w, cpInY: y + d * h } : {}),
    ...(e != null && f != null ? { cpOutX: x + e * w, cpOutY: y + f * h } : {}),
  }));
}

export function makeReadyShape(id: string, x: number, y: number, color = '#1e3a8a'): DRCEPathShape | null {
  const r = READY_SHAPES.find(s => s.id === id);
  if (!r) return null;
  return refreshPathD({
    id: newShapeId(), type: 'path', name: r.name, nodes: readyNodes(r, x, y, r.w, r.h), closed: true,
    fill: color, stroke: color, strokeWidth: 0, opacity: 1, rotation: 0,
  });
}

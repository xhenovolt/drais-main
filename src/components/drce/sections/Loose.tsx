/**
 * Pieces of a section put wherever the school wants them: the logo in the
 * middle, the contacts at the far end. `section.frame.loose` keeps the place of
 * each piece (across in % of the width, down in px). Without it a section
 * draws its usual layout.
 */
import React from 'react';
import type { DRCESection } from '@/lib/drce/schema';

export interface Piece { key: string; node: React.ReactNode }
/** Marks in the designer only: what can be grabbed, and the box it moves in. */
export const pieceMark = (key: string, editor?: boolean) => (editor ? { 'data-drce-piece': key } : {});
export const looseMark = (editor?: boolean) => (editor ? { 'data-drce-loose': '1' } : {});

export function Loose({ section, pieces, editor, style }: { section: Pick<DRCESection, 'frame'>; pieces: Piece[]; editor?: boolean; style?: React.CSSProperties }) {
  const at = section.frame?.loose ?? {};
  return (
    <div style={style}>
      <div {...looseMark(editor)} style={{ position: 'relative', height: section.frame?.looseH, breakInside: 'avoid' }}>
        {pieces.filter(p => at[p.key]).map(p => {
          const { x, y, w, fit } = at[p.key];
          // `fit`: as wide as its words, and a longer name may grow up to the edge before it wraps.
          const width: React.CSSProperties = fit ? { width: 'max-content', minWidth: w === undefined ? undefined : `${w}%`, maxWidth: `${100 - x}%` } : { width: w === undefined ? undefined : `${w}%` };
          return <div key={p.key} {...pieceMark(p.key, editor)} style={{ position: 'absolute', left: `${x}%`, top: y, ...width }}>{p.node}</div>;
        })}
      </div>
      {/* Switched on after the others were placed: waits below until it is given a place. */}
      {pieces.filter(p => !at[p.key]).map(p => <div key={p.key} {...pieceMark(p.key, editor)} style={{ width: 'fit-content' }}>{p.node}</div>)}
    </div>
  );
}

'use client';
/** Where the header starts from. After that, every piece is dragged on the page. */
import React from 'react';
import type { DRCEHeaderSection, DRCEMutation } from '@/lib/drce/schema';

const bar = (x: number, y: number, w: number, h = 3) => <rect x={x} y={y} width={w} height={h} rx={1} fill="currentColor" opacity={0.55} />;
const logo = (x: number, y: number) => <rect x={x} y={y} width={10} height={10} rx={2} fill="currentColor" />;
const STARTS: [string, string, React.ReactNode][] = [
  ['three-column', 'Logo first', <>{logo(3, 9)}{bar(20, 9, 24, 4)}{bar(24, 16, 16)}{bar(51, 9, 10)}{bar(53, 14, 8)}</>],
  ['centered', 'Logo in the middle', <>{logo(27, 2)}{bar(18, 15, 28, 4)}{bar(23, 22, 18)}</>],
  ['left-logo', 'Logo at the end', <>{bar(3, 6, 30, 4)}{bar(3, 13, 22)}{bar(3, 19, 16)}{logo(50, 8)}</>],
];

export function HeaderStart({ section, onMutate }: { section: DRCEHeaderSection; onMutate: (m: DRCEMutation) => void }) {
  const now = section.frame?.loose ? '' : section.style.layout;
  return (
    <div>
      <p className="text-xs text-gray-600 dark:text-gray-300 mb-2">Drag the logo, name, address or contacts on the page to any place. Or start from one of these:</p>
      <div className="grid grid-cols-3 gap-1.5">
        {STARTS.map(([v, name, pic]) => (
          <button key={v} type="button" aria-pressed={v === now} onClick={() => onMutate({ type: 'BATCH', mutations: [
            { type: 'SET_SECTION_STYLE', sectionId: section.id, path: 'layout', value: v }, { type: 'SET_FRAME', sectionId: section.id, frame: { loose: undefined, looseH: undefined } } ] })}
            className={`rounded-md border p-1 text-[11px] leading-tight text-gray-700 dark:text-gray-200 ${v === now ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-gray-200 dark:border-slate-600 hover:border-indigo-400'}`}>
            <svg viewBox="0 0 64 28" className="w-full text-slate-500 dark:text-slate-300">{pic}</svg>{name}
          </button>
        ))}
      </div>
    </div>
  );
}

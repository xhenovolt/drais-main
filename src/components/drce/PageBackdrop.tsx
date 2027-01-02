'use client';
/**
 * Everything drawn under the content of a page: second background colour,
 * background picture and the decorative frame. Renders nothing for themes
 * that set none of them, which is every document saved before they existed.
 */
import React from 'react';
import type { DRCETheme, DRCEPageDecor } from '@/lib/drce/schema';
import { paint } from '@/lib/drce/frame';
import { MediaImg } from '@/components/media/MediaImg';

const full: React.CSSProperties = { position: 'absolute', inset: 0, pointerEvents: 'none' };

export function PageBackdrop({ theme }: { theme: DRCETheme }) {
  const decor = theme.pageDecor && theme.pageDecor.kind !== 'none' ? theme.pageDecor : null;
  if (!theme.pageBackground2 && !theme.pageImage && !decor) return null;
  return (
    <div aria-hidden data-drce-backdrop="1" style={{ ...full, zIndex: 0, overflow: 'hidden' }}>
      {theme.pageBackground2 && (
        <div style={{ ...full, backgroundImage: paint(theme.pageBackground || '#ffffff', theme.pageBackground2, theme.pageBackgroundAngle ?? 180) }} />
      )}
      {theme.pageImage && (
        <MediaImg src={theme.pageImage} alt="" style={{ ...full, width: '100%', height: '100%', objectFit: 'cover', opacity: theme.pageImageOpacity ?? 0.15 }} />
      )}
      {decor && <Decor d={decor} />}
    </div>
  );
}

function Decor({ d }: { d: DRCEPageDecor }) {
  const c = d.color, c2 = d.color2 || d.color, inset = d.inset ?? 10;
  const box = (extra: number, border: string, radius?: number) =>
    <div key={`${extra}-${border}`} style={{ position: 'absolute', inset: inset + extra, border, borderRadius: radius }} />;

  switch (d.kind) {
    case 'line':       return box(0, `${d.size ?? 2}px solid ${c}`);
    case 'double':     return <>{box(0, `${d.size ?? 2}px solid ${c}`)}{box((d.size ?? 2) + 3, `1px solid ${c2}`)}</>;
    case 'thick-thin': return <>{box(0, `${d.size ?? 7}px solid ${c}`)}{box((d.size ?? 7) + 4, `1.5px solid ${c2}`)}</>;
    case 'dots':       return box(0, `${d.size ?? 4}px dotted ${c}`);
    case 'corners': {
      const z = d.size ?? 46;
      return <>{CORNERS.map(k => <Corner key={k.id} k={k} inset={inset} size={z}><path d={`M3 ${z} V3 H${z}`} fill="none" stroke={c} strokeWidth={5} /><path d={`M11 ${z - 8} V11 H${z - 8}`} fill="none" stroke={c2} strokeWidth={1.5} /></Corner>)}</>;
    }
    case 'ornate': {
      const z = d.size ?? 74;
      return (
        <>
          {box(7, `1px solid ${c}`)}
          {CORNERS.map(k => (
            <Corner key={k.id} k={k} inset={inset} size={z} view={74}>
              <path d="M2 74 V2 H74" fill="none" stroke={c} strokeWidth={3} />
              <path d="M8 66 C8 34 34 8 66 8 C46 12 30 18 24 24 C18 30 12 46 8 66 Z" fill={c2} opacity={0.9} />
              <path d="M10 44 C22 44 30 36 28 28 C36 30 44 22 44 10" fill="none" stroke={c} strokeWidth={2} />
              <circle cx={16} cy={16} r={4.5} fill={c} />
              <circle cx={56} cy={18} r={2.4} fill={c} /><circle cx={18} cy={56} r={2.4} fill={c} />
            </Corner>
          ))}
        </>
      );
    }
    case 'bands': {
      const h = d.size ?? 16;
      return (
        <>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: h, background: c }} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: h, height: 3, background: c2 }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h, background: c }} />
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: h, height: 3, background: c2 }} />
        </>
      );
    }
    case 'side': {
      const w = d.size ?? 14;
      return (
        <>
          <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: w, background: c }} />
          <div style={{ position: 'absolute', left: w, top: 0, bottom: 0, width: 3, background: c2 }} />
        </>
      );
    }
    case 'wave': {
      const h = d.size ?? 64;
      const wave = (flip: boolean) => (
        <svg viewBox="0 0 800 100" preserveAspectRatio="none" style={{ position: 'absolute', left: 0, width: '100%', height: h, ...(flip ? { bottom: 0, transform: 'rotate(180deg)' } : { top: 0 }) }}>
          <path d="M0 0 H800 V55 C640 110 470 10 300 50 C180 78 80 88 0 60 Z" fill={c2} opacity={0.45} />
          <path d="M0 0 H800 V34 C650 86 480 0 310 32 C190 54 90 66 0 40 Z" fill={c} />
        </svg>
      );
      return <>{wave(false)}{wave(true)}</>;
    }
    case 'triangles': {
      const z = d.size ?? 110;
      return (
        <>
          <svg width={z} height={z} viewBox="0 0 100 100" style={{ position: 'absolute', top: 0, left: 0 }}><path d="M0 0 H100 L0 100 Z" fill={c2} opacity={0.45} /><path d="M0 0 H72 L0 72 Z" fill={c} /></svg>
          <svg width={z} height={z} viewBox="0 0 100 100" style={{ position: 'absolute', bottom: 0, right: 0, transform: 'rotate(180deg)' }}><path d="M0 0 H100 L0 100 Z" fill={c2} opacity={0.45} /><path d="M0 0 H72 L0 72 Z" fill={c} /></svg>
        </>
      );
    }
    default: return null;
  }
}

const CORNERS = [
  { id: 'tl', top: true, left: true, turn: 0 }, { id: 'tr', top: true, left: false, turn: 90 },
  { id: 'br', top: false, left: false, turn: 180 }, { id: 'bl', top: false, left: true, turn: 270 },
];

function Corner({ k, inset, size, view, children }: { k: typeof CORNERS[number]; inset: number; size: number; view?: number; children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox={`0 0 ${view ?? size} ${view ?? size}`}
      style={{ position: 'absolute', [k.top ? 'top' : 'bottom']: inset, [k.left ? 'left' : 'right']: inset, transform: k.turn ? `rotate(${k.turn}deg)` : undefined }}>
      {children}
    </svg>
  );
}

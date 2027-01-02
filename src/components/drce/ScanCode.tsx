'use client';
/** A barcode or QR code that really scans, drawn as sharp lines so it stays clear on paper. */
import React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { code128Bars } from '@/lib/drce/code128';

export function Code128({ value, width, height, label = true, fontSize = 8, color = '#000' }: { value: string; width: number; height: number; label?: boolean; fontSize?: number; color?: string }) {
  const c = code128Bars(value);
  if (!c) return <Qr value={value} size={Math.min(width, height)} />;
  return (
    <div style={{ display: 'inline-block', textAlign: 'center', background: '#fff', lineHeight: 1.1 }}>
      <svg width={width} height={height} viewBox={`0 0 ${c.width} 10`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Barcode ${value}`} style={{ display: 'block' }}>
        {c.bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={10} fill={color} />)}
      </svg>
      {label && <div style={{ fontSize, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', color: '#111', letterSpacing: '0.04em', marginTop: 1, whiteSpace: 'nowrap' }}>{value}</div>}
    </div>
  );
}

export function Qr({ value, size, caption, fontSize = 7 }: { value: string; size: number; caption?: string; fontSize?: number }) {
  return (
    <div style={{ display: 'inline-block', textAlign: 'center', background: '#fff', lineHeight: 1.15 }}>
      <QRCodeSVG value={value} size={size} level="M" marginSize={2} />
      {caption && <div style={{ fontSize, color: '#374151', maxWidth: size + 8 }}>{caption}</div>}
    </div>
  );
}

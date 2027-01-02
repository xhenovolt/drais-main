'use client';
/** Applies a section's "size of everything inside". Without one it adds nothing to the page. */
import React from 'react';
import type { DRCEFrame } from '@/lib/drce/schema';

export function FrameBody({ frame, children }: { frame?: DRCEFrame; children: React.ReactNode }) {
  if (!frame?.scale || frame.scale === 1) return <>{children}</>;
  return <div style={{ zoom: frame.scale } as React.CSSProperties}>{children}</div>;
}

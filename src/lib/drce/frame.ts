/** Turns a section's optional `frame` into CSS. Pure — no React, no DOM. */
import type { DRCEFrame } from './schema';
import type React from 'react';

const SHADOWS: Record<string, string> = {
  soft:   '0 1px 4px rgba(15,23,42,0.14)',
  medium: '0 3px 10px rgba(15,23,42,0.18)',
  strong: '0 8px 22px rgba(15,23,42,0.26)',
};

/** A plain colour, or a gradient when a second colour is given. */
export function paint(a?: string, b?: string, angle?: number): string | undefined {
  if (!a) return undefined;
  return b ? `linear-gradient(${angle ?? 90}deg, ${a}, ${b})` : a;
}

const cssUrl = (u: string) => `url("${u.replace(/["\\\n]/g, c => encodeURIComponent(c))}")`;

/** `inRow` — the section is a child of a row, so `grow` decides its width. */
export function frameCss(f: DRCEFrame, inRow = false): React.CSSProperties {
  const css: React.CSSProperties = {};
  if (f.bg) {
    const p = paint(f.bg, f.bg2, f.bgAngle)!;
    if (f.bg2) { css.background = undefined; css.backgroundImage = p; }
    else css.background = p;
  }
  if (f.bgImage) {
    css.backgroundImage = f.bg2 ? `${cssUrl(f.bgImage)}, ${paint(f.bg, f.bg2, f.bgAngle)}` : cssUrl(f.bgImage);
    css.background = undefined;
    if (f.bg && !f.bg2) css.backgroundColor = f.bg;
    css.backgroundSize = f.bgFit === 'repeat' ? 'auto' : (f.bgFit ?? 'cover');
    css.backgroundRepeat = f.bgFit === 'repeat' ? 'repeat' : 'no-repeat';
    css.backgroundPosition = 'center';
  }
  if (f.borderWidth != null) {
    const line = `${f.borderWidth}px ${f.borderStyle ?? 'solid'} ${f.borderColor ?? '#111827'}`;
    const sides = f.borderSides?.length ? f.borderSides : ['top', 'right', 'bottom', 'left'];
    css.border = undefined; css.borderWidth = undefined; css.borderStyle = undefined; css.borderColor = undefined;
    css.borderTop    = sides.includes('top')    ? line : undefined;
    css.borderRight  = sides.includes('right')  ? line : undefined;
    css.borderBottom = sides.includes('bottom') ? line : undefined;
    css.borderLeft   = sides.includes('left')   ? line : undefined;
  }
  if (f.radius != null) { css.borderRadius = f.radius; css.overflow = 'hidden'; }
  if (f.shadow) css.boxShadow = SHADOWS[f.shadow];
  if (f.padX != null || f.padY != null) css.padding = `${f.padY ?? 0}px ${f.padX ?? 0}px`;
  if (f.spaceTop != null) css.marginTop = f.spaceTop;
  if (f.spaceBottom != null) css.marginBottom = f.spaceBottom;
  if (f.opacity != null) css.opacity = f.opacity;
  if (f.rotate != null) css.transform = f.rotate ? `rotate(${f.rotate}deg)` : undefined;
  if (f.z != null) css.zIndex = f.z;
  if (f.font) css.fontFamily = f.font;
  if (f.letterSpacing != null) css.letterSpacing = f.letterSpacing;
  if (f.lineHeight != null) css.lineHeight = f.lineHeight;
  if (f.h != null) css.minHeight = f.h;
  if (f.newSheet) { css.breakBefore = 'page'; css.pageBreakBefore = 'always'; }
  if (f.split) { css.breakInside = 'auto'; css.pageBreakInside = 'auto'; }

  if (f.place === 'free') {
    css.position = 'absolute';
    css.left = f.x ?? 0; css.top = f.y ?? 0;
    css.right = undefined; css.bottom = undefined;
    css.marginTop = 0; css.marginBottom = 0;
    if (f.w != null) css.width = f.w;
  } else if (inRow) {
    css.flex = `${f.grow ?? 1} 1 0`;
    css.minWidth = 0;
  } else if (f.w != null) {
    css.width = f.w;
    if (f.side === 'center' || f.side === 'right') css.marginLeft = 'auto';
    if (f.side === 'center') css.marginRight = 'auto';
  }
  return css;
}

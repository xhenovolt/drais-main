/** Optional looks for the results table. Every function returns nothing for tables that set none. */
import type { DRCEColorRule, DRCEColumn, DRCEResultsTableStyle } from './schema';
import type React from 'react';

export function extraCellCss(st: DRCEResultsTableStyle, part: 'head' | 'body' | 'total', at: { first: boolean; row: number }): React.CSSProperties {
  const css: React.CSSProperties = {};
  if (st.lines) {
    const line = `1px solid ${st.lineColor ?? '#cbd5e1'}`;
    css.border = undefined;
    css.borderTop    = st.lines === 'grid' ? line : 'none';
    css.borderBottom = st.lines === 'grid' || st.lines === 'rows' ? line : 'none';
    css.borderLeft   = st.lines === 'grid' || (st.lines === 'columns' && !at.first) ? line : 'none';
    css.borderRight  = st.lines === 'grid' ? line : 'none';
  }
  if (part === 'head') {
    if (st.headerColor) css.color = st.headerColor;
  } else if (part === 'body') {
    if (st.rowColor) css.color = st.rowColor;
    if (st.stripe && at.row % 2 === 1) css.background = st.stripe;
    if (st.firstColumnBold && at.first) css.fontWeight = 700;
  } else {
    if (st.totalsBackground) { css.background = undefined; css.backgroundColor = st.totalsBackground; }
    if (st.totalsColor) css.color = st.totalsColor;
  }
  if (st.rowPadding != null && part !== 'total') css.padding = `${st.rowPadding}px ${st.padding ?? 4}px`;
  return css;
}

/** The first rule that fits this cell. Only marks and grade columns are ever coloured. */
export function matchColorRule(rules: DRCEColorRule[], col: Pick<DRCEColumn, 'id' | 'binding'>, value: string): DRCEColorRule | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const isGrade = /grade|competencyLevel/i.test(col.binding);
  const isMark = /score|total|average|marks/i.test(col.binding) && !/totalMarks/.test(col.binding);
  for (const r of rules) {
    if (r.columnId !== '*' ? r.columnId !== col.id : !(r.grades ? isGrade : isMark)) continue;
    if (r.grades) {
      if (r.grades.split(',').some(g => g.trim().toLowerCase() === text.toLowerCase())) return r;
      continue;
    }
    const n = Number(text.replace('%', ''));
    if (!Number.isFinite(n)) continue;
    if ((r.from == null || n >= r.from) && (r.to == null || n <= r.to)) return r;
  }
  return null;
}

// src/components/drce/sections/AssessmentSection.tsx
'use client';

import { Loose, looseMark, pieceMark } from './Loose';
import React from 'react';
import type { DRCEAssessmentSection, DRCETheme, DRCEDataContext } from '@/lib/drce/schema';
import { resolveBinding } from '@/lib/drce/bindingResolver';
import { resolveLocalizedText, resolveLocalizedLabel } from '@/lib/drce/arabic';
import { partOf } from '@/lib/drce/parts';

interface Props {
  section: DRCEAssessmentSection;
  theme: DRCETheme;
  ctx: DRCEDataContext;
  editor?: boolean;
}

/** One label or value with its own words and look. */
function Bit({ as: Tag = 'span', part, style, colSpan }: { as?: 'span' | 'td'; part: ReturnType<typeof partOf>; style: React.CSSProperties; colSpan?: number }) {
  return <Tag {...part.attrs} {...(colSpan ? { colSpan } : {})} style={{ ...style, ...part.css }}>{part.text}</Tag>;
}

export function AssessmentSection({ section, theme, ctx, editor }: Props) {
  if (!section.visible) return null;

  const style = section.style as Record<string, unknown>;
  const isRTL = ctx.language === 'ar';
  const layout = String(style.layout ?? 'table');
  const labelColor = String(style.labelColor ?? '#444444');
  const valueColor = String(style.valueColor ?? theme.secondaryColor);
  const headerBackground = String(style.headerBackground ?? '#f2f2f2');
  const borderColor = String(style.borderColor ?? '#ccc');
  const headerFontSize = Number(style.headerFontSize ?? 11);
  const labelFontSize = Number(style.labelFontSize ?? 10);
  const valueFontSize = Number(style.valueFontSize ?? 12);
  const valueFontWeight = String(style.valueFontWeight ?? 'bold');
  const cellPadding = String(style.cellPadding ?? '2px 8px');
  const rowGap = Number(style.rowGap ?? 4);
  const columnGap = Number(style.columnGap ?? 16);
  const itemMinWidth = Number(style.itemMinWidth ?? 160);
  const tableLayout = String(style.tableLayout ?? 'fixed');
  const groupHeader = resolveLocalizedText(ctx.language, String(style.assessmentLabel ?? 'Grade Assessment'), String(style.assessmentLabelAr ?? ''));
  const positionLabel = resolveLocalizedText(ctx.language, String(style.positionLabel ?? 'Position'), String(style.positionLabelAr ?? ''));

  const visibleFields = [...(section.fields || [])]
    .filter(f => f.visible)
    .sort((a, b) => a.order - b.order);

  if (layout === 'flex' || visibleFields.length === 0) {
    const free = !!section.frame?.loose;
    const items = visibleFields.map(field => (
          <div
            key={field.id}
            {...(free ? {} : pieceMark(`field:${field.id}`, editor))}
            style={{
              flex: `1 1 ${itemMinWidth}px`,
              minWidth: itemMinWidth,
              display: 'flex',
              alignItems: 'baseline',
              gap: 4,
            }}
          >
            <Bit part={partOf(section, `label:${field.id}`, `${resolveLocalizedText(ctx.language, field.label, field.labelAr)}:`, editor)} style={{ color: labelColor, fontSize: labelFontSize }} />
            <Bit part={partOf(section, `value:${field.id}`, resolveBinding(field.binding, ctx), editor)} style={{ color: valueColor, fontWeight: valueFontWeight as never, fontSize: valueFontSize }} />
          </div>
        ));
    if (free) return <Loose section={section} editor={editor} style={{ fontFamily: theme.fontFamily }} pieces={visibleFields.map((f, i) => ({ key: `field:${f.id}`, node: items[i] }))} />;
    return (
      <div
        {...looseMark(editor)}
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: `${rowGap}px ${columnGap}px`,
          margin: 0,
          width: '100%',
          fontFamily: theme.fontFamily,
          boxSizing: 'border-box',
        }}
      >
        {items}
      </div>
    );
  }

  // Table layout: first `positionFields` columns = "Position", rest = "Grade Assessment"
  const positionCount = Math.min(Number(style.positionFields ?? 2), visibleFields.length);
  const posFields = visibleFields.slice(0, positionCount);
  const assFields = visibleFields.slice(positionCount);

  const cell: React.CSSProperties = {
    border: `1px solid ${borderColor}`,
    padding: cellPadding,
    fontSize: labelFontSize,
    fontFamily: theme.fontFamily,
    boxSizing: 'border-box',
  };
  const headerCell: React.CSSProperties = {
    ...cell,
    background: headerBackground,
    fontWeight: 'bold',
    textAlign: 'center',
    fontSize: headerFontSize,
  };
  const labelCell: React.CSSProperties = { ...cell, textAlign: 'center', fontSize: labelFontSize, color: labelColor };
  const valueCell: React.CSSProperties = {
    ...cell,
    color: valueColor,
    fontWeight: valueFontWeight,
    textAlign: 'center',
    fontSize: valueFontSize,
  };

  return (
    <table
      style={{
        width: '100%',
        borderCollapse: 'collapse',
        margin: 0,
        fontFamily: theme.fontFamily,
        tableLayout: tableLayout === 'auto' ? 'auto' : 'fixed',
        direction: isRTL ? 'rtl' : 'ltr',
      }}
    >
      <tbody>
        {/* Header row: Position | Grade Assessment */}
        <tr>
          {posFields.length > 0 && (
            <Bit as="td" part={partOf(section, 'group:position', positionLabel, editor, true)} style={headerCell} colSpan={posFields.length} />
          )}
          {assFields.length > 0 && (
            <Bit as="td" part={partOf(section, 'group:grade', groupHeader, editor, true)} style={headerCell} colSpan={assFields.length} />
          )}
        </tr>
        {/* Label row */}
        <tr>
          {visibleFields.map(f => (
            <Bit as="td" key={f.id} part={partOf(section, `label:${f.id}`, resolveLocalizedLabel(ctx.language, f.label, f.labelAr), editor, true)} style={labelCell} />
          ))}
        </tr>
        {/* Value row */}
        <tr>
          {visibleFields.map(f => (
            <Bit as="td" key={f.id} part={partOf(section, `value:${f.id}`, resolveBinding(f.binding, ctx) ?? '—', editor, true)} style={valueCell} />
          ))}
        </tr>
      </tbody>
    </table>
  );
}

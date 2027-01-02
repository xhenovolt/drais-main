'use client';
/** A line of small cards, each showing one figure from the learner's results. */
import React from 'react';
import type { DRCEStatCardsSection as Section, DRCETheme, DRCEDataContext, DRCESection } from '@/lib/drce/schema';
import { resolveExpression } from '@/lib/drce/computed/resolveExpression';
import { newItemId } from '@/lib/drce/ids';
import { partOf } from '@/lib/drce/parts';
import { Loose, looseMark, pieceMark } from './Loose';

export function StatCardsSection({ section, theme, ctx, editor }: { section: Section; theme: DRCETheme; ctx: DRCEDataContext; editor?: boolean }) {
  if (!section.visible) return null;
  const st = section.style ?? {};
  const accent = st.accent ?? theme.primaryColor;
  const look = st.look ?? 'line-top';
  const items = section.items ?? [];
  const free = !!section.frame?.loose;
  const cards = items.map(it => {
        const raw = resolveExpression(it.value, ctx);
        // A figure the learner does not have yet shows as a dash, never as a raw {token}.
        const value = !raw || /^\{[^{}]+\}$/.test(raw.trim()) ? '–' : raw;
        const fig = partOf(section, `value:${it.id}`, value, editor), lab = partOf(section, `label:${it.id}`, it.label ?? '', editor);
        return (
          <div key={it.id} {...(free ? {} : pieceMark(`card:${it.id}`, editor))} style={{
            background: look === 'filled' ? accent : st.background ?? '#ffffff',
            border: `1px solid ${look === 'filled' ? accent : st.borderColor ?? '#e2e8f0'}`,
            ...(look === 'line-top' ? { borderTop: `3px solid ${accent}` } : {}),
            ...(look === 'line-left' ? { borderLeft: `4px solid ${accent}` } : {}),
            borderRadius: st.radius ?? 6, padding: '7px 10px', textAlign: st.align ?? 'center', breakInside: 'avoid',
          }}>
            <div style={{ fontSize: st.valueFontSize ?? 17, fontWeight: 700, lineHeight: 1.2, color: look === 'filled' ? '#ffffff' : st.valueColor ?? '#0f172a', ...fig.css }} {...fig.attrs}>{fig.text}</div>
            <div style={{ fontSize: st.labelFontSize ?? 9.5, marginTop: 2, color: look === 'filled' ? 'rgba(255,255,255,0.88)' : st.labelColor ?? '#64748b', ...lab.css }} {...lab.attrs}>{lab.text}</div>
          </div>
        );
      });
  if (free) return <Loose section={section} editor={editor} style={{ margin: '6px 0', direction: ctx.language === 'ar' ? 'rtl' : 'ltr' }} pieces={items.map((it, i) => ({ key: `card:${it.id}`, node: cards[i] }))} />;
  return (
    <div {...looseMark(editor)} style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, st.perRow ?? (items.length || 1))}, minmax(0, 1fr))`, gap: st.gap ?? 8, margin: '6px 0', direction: ctx.language === 'ar' ? 'rtl' : 'ltr' }}>
      {cards}
    </div>
  );
}

export function defaultStatCards(): Omit<DRCESection, 'id' | 'order'> {
  return {
    type: 'stat_cards', visible: true,
    items: [
      { id: newItemId(), label: 'Position in class', value: '{assessment.classPosition}' },
      { id: newItemId(), label: 'Learners in class', value: '{assessment.totalStudents}' },
      { id: newItemId(), label: 'Aggregates', value: '{assessment.aggregates}' },
      { id: newItemId(), label: 'Division', value: '{assessment.division}' },
    ],
    style: { look: 'line-top', gap: 8 },
  } as Omit<DRCESection, 'id' | 'order'>;
}

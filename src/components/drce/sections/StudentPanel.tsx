'use client';
/**
 * The newer looks of the learner panel: cards, rows, wide and plain. Chosen
 * with `style.look`; a design without it keeps the classic panel untouched.
 */
import React from 'react';
import type { DRCEStudentInfoSection, DRCETheme, DRCEDataContext } from '@/lib/drce/schema';
import { resolveBinding } from '@/lib/drce/bindingResolver';
import { resolveLocalizedLabel } from '@/lib/drce/arabic';
import { partOf } from '@/lib/drce/parts';
import { MediaImg } from '@/components/media/MediaImg';
import { Code128, Qr } from '../ScanCode';
import { Loose, looseMark, pieceMark } from './Loose';

/** What the code holds: the checking link, or the admission number. Never marks, fees, phone numbers or a birth date. */
export function LearnerCode({ section, ctx, editor }: { section: DRCEStudentInfoSection; ctx: DRCEDataContext; editor?: boolean }) {
  const st = section.style, kind = st.code ?? 'bars';
  const number = String(ctx.student?.admissionNo ?? '').trim();
  const link = resolveBinding('student.verificationUrl', ctx) || resolveBinding('meta.verificationUrl', ctx);
  const size = st.codeSize ?? (kind === 'qr' || kind === 'qr_number' ? 76 : 150);
  if (kind === 'none') return null;
  if (kind === 'code128') return number ? <Code128 value={number} width={size} height={st.codeHeight ?? 40} label={st.codeText !== false} fontSize={st.barcodeLabelFontSize ?? 8} /> : null;
  if (kind === 'qr_number') return number ? <Qr value={number} size={size} caption={st.codeText === false ? undefined : number} /> : null;
  if (kind === 'qr') {
    if (link) return <Qr value={link} size={size} caption={st.codeText === false ? undefined : ctx.language === 'ar' ? 'امسح للتحقق' : 'Scan to check'} />;
    // A report without a checking link prints no code at all, rather than one that proves nothing.
    return !editor ? null : <div style={{ width: size, height: size, border: '1px dashed #9ca3af', color: '#6b7280', fontSize: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 4, boxSizing: 'border-box' }}>QR code appears on the real report</div>;
  }
  return null;
}

const fieldsOf = (section: DRCEStudentInfoSection, ctx: DRCEDataContext) => [...(section.fields ?? [])].filter(f => f.visible).sort((a, b) => a.order - b.order)
  .map(f => ({ f, value: f.text ?? resolveBinding(f.binding, ctx) }));

/** A panel set to leave out empty fields, with nothing else on it, has nothing to print. */
export function panelIsEmpty(section: DRCEStudentInfoSection, ctx: DRCEDataContext): boolean {
  const st = section.style;
  return !!st.look && st.look !== 'classic' && !!st.hideEmpty && st.showPhoto === false && st.code === 'none' && !fieldsOf(section, ctx).some(x => x.value.trim());
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

export function Photo({ section, ctx, editor }: { section: DRCEStudentInfoSection; ctx: DRCEDataContext; editor?: boolean }) {
  const st = section.style, w = st.photoWidth ?? 84, h = st.photoHeight ?? 96;
  const [bad, setBad] = React.useState(false);
  const part = partOf(section, 'photo', '', editor);
  if (!section.frame?.loose) Object.assign(part.attrs, pieceMark('photo', editor));
  const box: React.CSSProperties = { width: w, height: h, flex: 'none', objectFit: 'cover', display: 'block', border: `1px solid ${st.ruleColor ?? '#cbd5e1'}`, borderRadius: st.photoShape === 'circle' ? '50%' : st.photoShape === 'rounded' ? 8 : 0, ...part.css };
  const url = ctx.student?.photoUrl;
  if (url && !bad) return <MediaImg {...part.attrs} src={url} alt={ctx.student?.fullName || 'Learner'} style={box} onError={() => setBad(true)} />;
  // No photo on file: the learner's initials, so the space is not an empty frame.
  return <div {...part.attrs} style={{ ...box, ...(part.hidden ? {} : { display: 'flex' }), alignItems: 'center', justifyContent: 'center', background: '#f1f5f9', color: '#94a3b8', fontSize: Math.min(w, h) / 3, fontWeight: 700 }}>{initials(ctx.student?.fullName ?? '')}</div>;
}

export function StudentPanel({ section, theme, ctx, editor }: { section: DRCEStudentInfoSection; theme: DRCETheme; ctx: DRCEDataContext; editor?: boolean }) {
  const st = section.style, look = st.look ?? 'cards', rtl = ctx.language === 'ar';
  const cols = Math.max(1, st.fieldsPerRow ?? (look === 'rows' ? 2 : 3));
  const rule = st.ruleColor ?? '#e2e8f0', accent = st.accent ?? theme.primaryColor;
  const labelSize = st.labelFontSize ?? 9, valueSize = st.valueFontSize ?? 12;
  // The designer shows every field, so one that is empty for this learner can still be picked.
  const fields = fieldsOf(section, ctx).filter(x => editor || !(st.hideEmpty && !x.value.trim()));

  const free = !!section.frame?.loose, mark = (key: string) => (free ? {} : pieceMark(key, editor));
  const boxes = fields.map(({ f, value }, i) => {
    const l = partOf(section, `label:${f.id}`, resolveLocalizedLabel(ctx.language, f.label, f.labelAr).replace(/:\s*$/, ''), editor);
    const v = partOf(section, `value:${f.id}`, value, editor);
    const label = <span {...l.attrs} style={{ color: st.labelColor ?? '#64748b', fontSize: labelSize, ...l.css }}>{l.text}</span>;
    const val = <span {...v.attrs} style={{ color: st.valueColor ?? '#0f172a', fontSize: valueSize, fontWeight: st.valueFontWeight as never ?? 600, overflowWrap: 'anywhere', ...v.css }}>{v.text || '\u00a0'}</span>;
    // The first field is normally the name: it gets the full width so a long name never wraps awkwardly.
    const first = i === 0 && st.nameWide !== false && cols > 1 ? { gridColumn: '1 / -1' } : {};
    if (look === 'rows') return <div key={f.id} {...mark(`field:${f.id}`)} style={{ display: 'flex', gap: 8, alignItems: 'baseline', padding: '3px 0', borderBottom: `1px solid ${rule}`, ...first }}><span style={{ flex: '0 0 38%' }}>{label}</span>{val}</div>;
    if (look === 'cards') return <div key={f.id} {...mark(`field:${f.id}`)} style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '4px 8px', background: st.cellBackground ?? '#f8fafc', border: `1px solid ${rule}`, borderRadius: 5, ...first }}>{label}{val}</div>;
    return <div key={f.id} {...mark(`field:${f.id}`)} style={{ display: 'flex', flexDirection: 'column', gap: 1, ...first }}>{label}{val}</div>;
  });
  const grid = (
    <div style={{ flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gap: look === 'cards' ? 6 : look === 'rows' ? '0 16px' : '8px 16px', alignContent: 'center' }}>
      {boxes}
    </div>
  );
  const codePart = partOf(section, 'code', '', editor);
  const code = <div {...codePart.attrs} {...mark('code')} style={{ flex: 'none', alignSelf: 'center', ...codePart.css }}><LearnerCode section={section} ctx={ctx} editor={editor} /></div>;
  const photo = st.showPhoto !== false ? <Photo section={section} ctx={ctx} editor={editor} /> : null;
  const outer: React.CSSProperties = {
      direction: rtl ? 'rtl' : 'ltr', display: 'flex', gap: 12, alignItems: 'stretch', boxSizing: 'border-box',
      // Border, background and padding are drawn by the section's own box.
      ...(look === 'wide' ? { borderTop: `2px solid ${accent}`, borderBottom: `1px solid ${rule}`, padding: '10px 2px' } : {}),
      fontFamily: theme.fontFamily,
  };
  const showCode = (st.code ?? 'bars') !== 'none';
  if (free) return <Loose section={section} editor={editor} style={{ ...outer, display: 'block' }} pieces={[
    ...(photo ? [{ key: 'photo', node: photo }] : []), ...fields.map(({ f }, i) => ({ key: `field:${f.id}`, node: boxes[i] })), ...(showCode ? [{ key: 'code', node: code }] : []),
  ]} />;
  return (
    <div {...looseMark(editor)} style={outer}>
      {photo}{grid}{showCode && code}
    </div>
  );
}

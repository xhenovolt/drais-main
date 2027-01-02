'use client';
/**
 * The learner's marks as a picture. Plain SVG so it prints sharply and needs
 * no library. A subject without a mark is shown as "–", never as zero.
 */
import React from 'react';
import type { DRCEChartSection as Section, DRCETheme, DRCEDataContext, DRCESection } from '@/lib/drce/schema';

const METRIC: Record<string, string> = { total: 'Total', endTermScore: 'End of term', midTermScore: 'Mid-term' };
interface Row { name: string; a: number | null; b: number | null; max: number }

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const show = (v: number | null) => (v === null ? '–' : String(Math.round(v * 10) / 10));

export function ChartSection({ section, theme, ctx }: { section: Section; theme: DRCETheme; ctx: DRCEDataContext }) {
  if (!section.visible) return null;
  const st = section.style ?? {};
  const color = st.color ?? theme.primaryColor, soft = st.compareColor ?? '#94a3b8', track = st.trackColor ?? '#e8edf3';
  const ink = st.textColor ?? '#1f2937', fs = st.fontSize ?? 10, H = st.height ?? 170;
  const two = Boolean(section.compare) && section.compare !== section.metric && section.kind !== 'rings';
  const rows: Row[] = (ctx.results ?? []).map(r => {
    const rec = r as unknown as Record<string, unknown>;
    return {
      name: r.subjectName ?? '', a: num(rec[section.metric]), b: two ? num(rec[section.compare as string]) : null,
      max: st.max || num(r.subject?.totalMarks) || 100,
    };
  });
  // A total can add two papers and pass 100. Every bar then gets the same longer scale, so none is cut short.
  if (!st.max) {
    const over = Math.max(0, ...rows.map(r => Math.max(r.a ?? 0, r.b ?? 0) / r.max));
    if (over > 1) for (const r of rows) r.max *= Math.ceil(over);
  }
  const part = (v: number | null, max: number) => (v === null ? 0 : Math.max(0, Math.min(1, v / (max || 100))));
  const values = st.showValues !== false;

  return (
    <div style={{ margin: '6px 0', color: ink, fontSize: fs, direction: 'ltr', breakInside: 'avoid' }}>
      {(section.title || two) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 5 }}>
          <strong style={{ fontSize: fs + 2 }}>{section.title}</strong>
          {two && (
            <span style={{ display: 'flex', gap: 10 }}>
              <Key c={color} t={METRIC[section.metric]} /><Key c={soft} t={METRIC[section.compare as string]} />
            </span>
          )}
        </div>
      )}
      {rows.length === 0 ? <div style={{ color: '#64748b' }}>No marks yet.</div>
        : section.kind === 'bars' ? (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(70px, max-content) 1fr max-content', columnGap: 8, rowGap: 5, alignItems: 'center' }}>
            {rows.map((r, i) => (
              <React.Fragment key={i}>
                <span>{cut(r.name, 24)}</span>
                <span style={{ display: 'block' }}>
                  <Bar p={part(r.a, r.max)} c={color} t={track} h={two ? 6 : 9} />
                  {two && <span style={{ display: 'block', height: 2 }} />}
                  {two && <Bar p={part(r.b, r.max)} c={soft} t={track} h={4} />}
                </span>
                <span style={{ fontWeight: 700, textAlign: 'right' }}>{values ? show(r.a) : ''}</span>
              </React.Fragment>
            ))}
          </div>
        ) : section.kind === 'rings' ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-around' }}>
            {rows.map((r, i) => {
              const R = 21, L = 2 * Math.PI * R, p = part(r.a, r.max);
              return (
                <div key={i} style={{ width: 66, textAlign: 'center' }}>
                  <svg width={54} height={54} viewBox="0 0 54 54">
                    <circle cx={27} cy={27} r={R} fill="none" stroke={track} strokeWidth={6} />
                    {p > 0 && <circle cx={27} cy={27} r={R} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" strokeDasharray={`${L * p} ${L}`} transform="rotate(-90 27 27)" />}
                    <text x={27} y={27} textAnchor="middle" dominantBaseline="central" fontSize={12} fontWeight={700} fill={ink}>{show(r.a)}</text>
                  </svg>
                  <div style={{ lineHeight: 1.15 }}>{cut(r.name, 18)}</div>
                </div>
              );
            })}
          </div>
        ) : section.kind === 'web' && rows.length >= 3 ? <Web {...{ rows, two, color, soft, track, ink, fs, H, values, part }} />
          : <Plot {...{ rows, two, color, soft, track, ink, fs, H, values, part }} line={section.kind === 'line'} />}
    </div>
  );
}

const Key = ({ c, t }: { c: string; t: string }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><span style={{ width: 9, height: 9, borderRadius: 2, background: c, display: 'inline-block' }} />{t}</span>
);
const Bar = ({ p, c, t, h }: { p: number; c: string; t: string; h: number }) => (
  <span style={{ display: 'block', height: h, background: t, borderRadius: 3, overflow: 'hidden' }}><span style={{ display: 'block', height: '100%', width: `${p * 100}%`, background: c, borderRadius: 3 }} /></span>
);

interface PlotProps { rows: Row[]; two: boolean; color: string; soft: string; track: string; ink: string; fs: number; H: number; values: boolean; part: (v: number | null, m: number) => number }

function Plot({ rows, two, color, soft, track, ink, fs, H, values, part, line }: PlotProps & { line: boolean }) {
  const W = 720, top = 14, foot = fs + 10, left = 4, h = H - top - foot, step = (W - left * 2) / rows.length;
  const y = (p: number) => top + h - p * h;
  const mid = (i: number) => left + step * i + step / 2;
  const bw = Math.min(two ? 18 : 34, step * (two ? 0.3 : 0.5));
  const chars = Math.max(4, Math.floor(step / (fs * 0.56)));
  const trace = (k: 'a' | 'b') => {
    let d = '', pen = false;
    rows.forEach((r, i) => { const v = r[k]; if (v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${mid(i)} ${y(part(v, r.max))} `; pen = true; });
    return d;
  };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
      {[0, 0.5, 1].map(g => <line key={g} x1={left} x2={W - left} y1={y(g)} y2={y(g)} stroke={track} strokeWidth={1} />)}
      {line ? (
        <>
          {two && <path d={trace('b')} fill="none" stroke={soft} strokeWidth={2} />}
          <path d={trace('a')} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
          {rows.map((r, i) => r.a !== null && <circle key={i} cx={mid(i)} cy={y(part(r.a, r.max))} r={4.5} fill={color} stroke="#fff" strokeWidth={2} />)}
        </>
      ) : rows.map((r, i) => {
        const pa = part(r.a, r.max), pb = part(r.b, r.max), xa = two ? mid(i) - bw - 1 : mid(i) - bw / 2;
        return (
          <g key={i}>
            {pa > 0 && <rect x={xa} y={y(pa)} width={bw} height={pa * h} rx={3} fill={color} />}
            {two && pb > 0 && <rect x={mid(i) + 1} y={y(pb)} width={bw} height={pb * h} rx={3} fill={soft} />}
          </g>
        );
      })}
      {rows.map((r, i) => (
        <g key={i} fill={ink} fontSize={fs} textAnchor="middle">
          {values && <text x={two && !line ? mid(i) - bw / 2 : mid(i)} y={y(part(r.a, r.max)) - (line ? 9 : 4)} fontWeight={700}>{show(r.a)}</text>}
          <text x={mid(i)} y={H - 4}>{cut(r.name, chars)}</text>
        </g>
      ))}
    </svg>
  );
}

function Web({ rows, two, color, soft, track, ink, fs, H, values, part }: PlotProps) {
  const S = Math.max(H, 150), W = S * 1.9, cx = W / 2, cy = S / 2, R = S / 2 - fs * 2.2, n = rows.length;
  const at = (i: number, p: number) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; return [cx + Math.cos(a) * R * p, cy + Math.sin(a) * R * p] as const; };
  const poly = (f: (r: Row) => number) => rows.map((r, i) => at(i, f(r)).join(',')).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${S}`} style={{ width: '100%', height: S, display: 'block' }}>
      {[0.25, 0.5, 0.75, 1].map(g => <polygon key={g} points={poly(() => g)} fill="none" stroke={track} strokeWidth={1} />)}
      {rows.map((_, i) => { const [x, y] = at(i, 1); return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke={track} strokeWidth={1} />; })}
      {two && <polygon points={poly(r => part(r.b, r.max))} fill="none" stroke={soft} strokeWidth={1.5} />}
      <polygon points={poly(r => part(r.a, r.max))} fill={color} fillOpacity={0.18} stroke={color} strokeWidth={2} />
      {rows.map((r, i) => {
        const [x, y] = at(i, 1.1); const a = Math.abs(x - cx) < 6 ? 'middle' : x > cx ? 'start' : 'end';
        return <text key={i} x={x} y={y} textAnchor={a} dominantBaseline="middle" fontSize={fs} fill={ink}>{cut(r.name, 20)}{values ? ` ${show(r.a)}` : ''}</text>;
      })}
    </svg>
  );
}

export function defaultChart(): Omit<DRCESection, 'id' | 'order'> {
  return { type: 'chart', visible: true, title: 'Marks by subject', kind: 'bars', metric: 'total', compare: '', style: { height: 170, showValues: true } } as Omit<DRCESection, 'id' | 'order'>;
}

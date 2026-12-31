'use client';

/** Control dashboard — the DRAIS platform at a glance. */
import React, { useState } from 'react';
import useSWR from 'swr';
import Link from 'next/link';
import { useControlAccess } from '@/components/control/ControlAccess';
import { School, Users, Briefcase, HardDrive, MessageSquare, Activity, AlertTriangle, CheckCircle, UserCog, Ban, WifiOff, Archive, ChevronRight } from 'lucide-react';

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then(r => r.json());

interface Tile { value: number; demo: boolean; real?: number }

export default function ControlDashboard() {
  const { data, mutate } = useSWR<any>('/api/control-center/overview', fetcher, { refreshInterval: 60_000 });
  const { isSuperAdmin } = useControlAccess();

  const dv = data?.devices;
  const { badge = false, learners: ln, schools: sc } = (data?.tiles ?? {}) as { badge?: boolean; learners?: Tile; schools?: Tile };
  // Under a sample number: the real one for a super admin; for others a plain line, "sample number" while the badge is on.
  const sampleSub = (t: Tile | undefined, normal: string) => !t?.demo ? normal : t.real != null ? `Real total: ${t.real.toLocaleString()}` : badge ? 'sample number' : 'on the platform';
  // Every card opens the list behind its number, with the matching filter already applied.
  const tiles = [
    { label: 'Schools', value: sc?.value, sub: sampleSub(sc, `${data?.schools?.active ?? 0} active · ${data?.schools?.suspended ?? 0} suspended`), icon: School, href: '/control/schools', demo: badge && sc?.demo },
    { label: 'Active Learners', value: ln?.value, sub: sampleSub(ln, 'across all schools'), icon: Users, href: '/control/bi', demo: badge && ln?.demo },
    { label: 'Active Staff', value: data?.staff, sub: 'across all schools', icon: Briefcase, href: '/control/bi' },
    { label: 'Devices Online', value: dv ? `${dv.online ?? 0}/${dv.total ?? 0}` : undefined,
      sub: dv ? `${dv.total} active · ${dv.retired} retired` : 'biometric devices', icon: HardDrive, href: '/control/devices?status=online' },
    { label: 'Devices Offline', value: dv?.offline, sub: 'in service, not heard from in 2 min', icon: WifiOff, href: '/control/devices?status=offline',
      alert: (dv?.offline ?? 0) > 0 },
    { label: 'Retired Devices', value: dv?.retired, sub: 'kept for history · not in health figures', icon: Archive, href: '/control/devices?view=retired' },
    { label: 'SMS (24h)', value: data?.sms_24h?.sent, sub: `${data?.sms_24h?.failed ?? 0} failed`, icon: MessageSquare, href: '/control/sms' },
    { label: 'Clock Anomalies Today', value: data?.clock_anomalies_today, sub: 'device time drift', icon: Activity, href: '/control/system-health' },
  ];

  const healthy = data && data.problems?.length === 0;
  return (
    <div className="space-y-5">
      <ImpersonationsPanel />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map(({ label, value, sub, icon: Icon, href, alert, demo }) => (
          <Link key={label} href={href}
            className={`group block bg-slate-900 border rounded-xl p-4 transition-colors hover:border-indigo-500 hover:bg-slate-800/70 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${alert ? 'border-amber-700' : 'border-slate-800'}`}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-slate-400 group-hover:text-slate-200">{label}{demo && <span className="ms-1.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">Demo data</span>}</span>
              <Icon className={`w-4 h-4 ${alert ? 'text-amber-400' : 'text-indigo-400'}`} />
            </div>
            <div className="text-2xl font-bold text-slate-100 tabular-nums">{value == null ? '—' : typeof value === 'number' ? value.toLocaleString() : value}</div>
            <div className="text-[11px] text-slate-500 flex items-center justify-between gap-1">
              <span>{sub}</span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-indigo-300 flex-shrink-0" />
            </div>
          </Link>
        ))}
      </div>
      {isSuperAdmin && data?.success && (
        <div className="grid gap-3 lg:grid-cols-2">
          <DemoTotal kind="students" name="learner" tile="Active Learners" badge={badge} current={ln?.demo ? ln.value : null} onSaved={() => mutate()} />
          <DemoTotal kind="schools" name="school" tile="Schools" badge={badge} current={sc?.demo ? sc.value : null} onSaved={() => mutate()} />
        </div>
      )}

      <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
        <p className="text-sm font-semibold text-slate-200 mb-2 flex items-center gap-1.5">
          {healthy ? <CheckCircle className="w-4 h-4 text-emerald-400" /> : <AlertTriangle className="w-4 h-4 text-amber-400" />}
          {healthy ? 'System healthy — no problems detected' : `Recent problems (${data?.problems?.length ?? '…'})`}
        </p>
        {!healthy && (
          <ul className="space-y-1.5">
            {(data?.problems || []).map((p: any, i: number) => (
              <li key={i} className={`text-xs flex items-start gap-1.5 ${p.severity === 'critical' ? 'text-rose-300' : 'text-amber-200/90'}`}>
                <AlertTriangle className="w-3.5 h-3.5 mt-px flex-shrink-0" /> {p.text}
              </li>
            ))}
          </ul>
        )}
        {data?.app_version && <p className="text-[11px] text-slate-500 mt-3">Platform version: v{data.app_version}</p>}
      </div>
    </div>
  );
}

/** Super admin only: show a sample total on one tile to everyone in the Control Center. */
function DemoTotal({ kind, name, tile, badge, current, onSaved }: { kind: 'students' | 'schools'; name: string; tile: string; badge: boolean; current: number | null; onSaved: () => void }) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (total: number | null) => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/control-center/demo-students', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, total }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { setValue(''); onSaved(); } else setError(j.error || 'Could not save');
    } catch { setError('Could not save'); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(Number(value)); }} className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2">
      <p className="text-sm font-semibold text-slate-200">Demo {name} total: {current == null ? 'off' : current.toLocaleString()}</p>
      <p className="text-xs text-slate-400">Everyone in the Control Center sees this number under {tile}. Only super admins also see the real total. Schools never see it. The &quot;Demo data&quot; badge is {badge ? 'shown' : 'hidden'}: change it in <Link href="/control/settings" className="underline">Settings</Link>.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type="number" min={1} max={10000000} step={1} required value={value} onChange={(e) => setValue(e.target.value)} aria-label={`Demo ${name} total`} placeholder={kind === 'schools' ? 'e.g. 200' : 'e.g. 5000'} className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-indigo-500" />
        <button type="submit" disabled={busy || !value} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50">Show demo total</button>
        {current != null && <button type="button" disabled={busy} onClick={() => save(null)} className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800 disabled:opacity-50">Switch off</button>}
      </div>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </form>
  );
}

/** Live impersonations across the platform, with a per-session + all revoke. */
function ImpersonationsPanel() {
  const { data, mutate } = useSWR<any>('/api/control-center/impersonations', fetcher, { refreshInterval: 30_000 });
  const [busy, setBusy] = useState(false);
  const active = data?.active || [];
  if (active.length === 0) return null;

  const revoke = async (body: any) => {
    setBusy(true);
    try {
      const r = await fetch('/api/control-center/impersonations', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!j.success) alert(j.error || 'Revoke failed');
      await mutate();
    } finally { setBusy(false); }
  };
  const mins = (v: string) => Math.max(0, Math.round((new Date(v).getTime() - Date.now()) / 60000));

  return (
    <div className="rounded-xl border border-amber-700 bg-amber-500/10 p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-semibold text-amber-200 flex items-center gap-1.5">
          <UserCog className="w-4 h-4" /> {active.length} active impersonation{active.length === 1 ? '' : 's'}
        </p>
        <button onClick={() => confirm('End ALL active impersonations now?') && revoke({ all: true })} disabled={busy}
          className="flex items-center gap-1 text-[11px] px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-semibold disabled:opacity-50">
          <Ban className="w-3.5 h-3.5" /> Revoke all
        </button>
      </div>
      <div className="space-y-1.5">
        {active.map((s: any) => (
          <div key={s.id} className="flex items-center justify-between text-xs bg-slate-950/30 rounded-lg px-3 py-2">
            <span className="text-slate-200">
              <span className="font-medium">{s.operator || `#${s.operator_id}`}</span> → <span className="font-medium">{s.school || `school ${s.school_id}`}</span>
              <span className="text-slate-500"> as {s.operating_as} · {mins(s.expires_at)}m left{s.ip_address ? ` · ${s.ip_address}` : ''}</span>
            </span>
            <button onClick={() => revoke({ session_id: s.id })} disabled={busy}
              className="text-[11px] px-2 py-1 rounded bg-slate-800 hover:bg-rose-600/50 text-rose-300 disabled:opacity-50">Revoke</button>
          </div>
        ))}
      </div>
    </div>
  );
}

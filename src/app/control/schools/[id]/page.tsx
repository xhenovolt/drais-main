'use client';

/** School operations view — "is this school operating normally?" + feature flags. */
import React, { use, useCallback, useState } from 'react';
import useSWR from 'swr';
import { HardDrive, Clock, MessageSquare, Loader2, ToggleLeft, ToggleRight, Activity, Power, CalendarPlus, CreditCard, LogIn, Fingerprint, Archive } from 'lucide-react';

const fetcher = (u: string) => fetch(u, { cache: 'no-store' }).then(r => r.json());

export default function ControlSchoolDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, mutate, isLoading } = useSWR<any>(`/api/control-center/schools/${id}`, fetcher);

  const act = useCallback(async (body: any) => {
    const r = await fetch(`/api/control-center/schools/${id}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (r.ok) mutate();
    return r.ok;
  }, [id, mutate]);
  const toggleModule = useCallback((code: string, enabled: boolean) => act({ action: 'set_module', module_code: code, enabled }), [act]);

  if (isLoading || !data) return <div className="py-12 text-center"><Loader2 className="w-6 h-6 animate-spin text-indigo-400 inline" /></div>;
  if (!data.success) return <p className="text-rose-400 text-sm">{data.error}</p>;

  const s = data.school;
  // The API returns SchoolModuleRow — { code, isEnabled, enabledAt, expiresAt }.
  // This previously read `m.is_enabled` and `m.module_code`, the raw COLUMN
  // names, neither of which exists on the response. `Number(undefined) === 1`
  // is false for every row, so EVERY module rendered as off no matter what the
  // database said, and toggling one changed nothing the operator could see.
  // That single mismatch is what made feature management look unreliable.
  const moduleState = new Map<string, { isEnabled: boolean; enabledAt: string | null }>(
    (data.modules.enabled || []).map((m: any) => [m.code, { isEnabled: !!m.isEnabled, enabledAt: m.enabledAt ?? null }]),
  );
  // Opt-out policy: a module with no row at all is ENABLED. Mirrors
  // getEnabledModules on the server — the UI must not invent a stricter rule.
  const isOn = (code: string) => moduleState.get(code)?.isEnabled ?? true;
  const planOff = new Set<string>((data.entitlements?.access?.off || []).filter((o: any) => o.by === 'plan').map((o: any) => o.code));
  const att = data.attendance_today || [];
  const sum = (role: string, status: string) => att.filter((a: any) => a.role_type === role && a.status === status).reduce((x: number, a: any) => x + Number(a.n), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-100">{s.name}</h1>
          <p className="text-xs text-slate-500">{s.district || ''} {s.country || ''} · Sub: {s.subscription_plan || '—'} ({s.subscription_status || '—'}) · Joined {new Date(s.created_at).toLocaleDateString()}</p>
        </div>
        <div className="flex items-center gap-2">
          <OpenSchoolButton schoolId={s.id} />
          <span className={`text-[11px] px-2 py-1 rounded font-semibold uppercase ${
            s.deleted_at ? 'bg-rose-500/20 text-rose-300'
              : s.status === 'active' ? 'bg-emerald-500/20 text-emerald-300'
                : s.status === 'archived' ? 'bg-slate-600/40 text-slate-300'
                  : 'bg-amber-500/20 text-amber-300'}`}>{s.deleted_at ? 'deleted' : s.status}</span>
        </div>
      </div>

      {/* Subscription & lifecycle control — operate the school without its login */}
      <SubscriptionControl school={s} act={act} />

      {/* Plan & usage (P5) — catalog plan + limits vs current usage */}
      <PlanUsagePanel plan={data.plan} usage={data.plan_usage} ent={data.entitlements} act={act} />

      {/* Billing ledger (P11) — invoices + payments; payment extends access */}
      <BillingPanel schoolId={s.id} currency={data.plan?.currency || 'UGX'} />


      {data.confirmation && <ConfirmationPanel c={data.confirmation} schoolId={s.id} onDone={() => mutate()} />}

      {/* Lifecycle — archive / soft-delete / restore (data is never hard-deleted) */}
      <LifecycleControl school={s} act={act} />


      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Punches (24h)" value={data.punches_24h} />
        <Tile label="Staff today" value={`${sum('staff', 'present') + sum('staff', 'late')} in`} sub={`${sum('staff', 'late')} late · ${sum('staff', 'absent')} absent`} />
        <Tile label="Learners today" value={`${sum('student', 'present') + sum('student', 'late')} in`} sub={`${sum('student', 'late')} late`} />
        <Tile label="SMS (48h)" value={(data.sms_48h || []).reduce((x: number, r: any) => x + Number(r.n), 0)} sub={(data.sms_48h || []).map((r: any) => `${r.n} ${r.status}`).join(' · ') || 'none'} />
      </div>

      {/* Devices */}
      <Panel title="Devices" icon={<HardDrive className="w-4 h-4" />}>
        {data.devices.length === 0 ? <p className="text-xs text-slate-500">No devices registered.</p> : (
          <div className="space-y-1.5">
            {data.devices.map((d: any) => (
              <div key={d.sn} className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-mono">{d.device_name || d.sn} <span className="text-slate-600">({d.device_type || 'device'})</span></span>
                <span className={Number(d.is_online) ? 'text-emerald-400' : 'text-rose-400'}>
                  {Number(d.is_online) ? 'online' : `offline · last seen ${d.last_seen ? new Date(d.last_seen).toLocaleString() : 'never'}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Clock health */}
      {data.clock_health_today?.length > 0 && (
        <Panel title="Device time confidence (today)" icon={<Clock className="w-4 h-4" />}>
          {data.clock_health_today.map((c: any) => (
            <div key={c.device_sn} className="flex items-center justify-between text-xs">
              <span className="text-slate-300 font-mono">{c.device_sn}</span>
              <span className={c.status === 'trusted' ? 'text-emerald-400' : c.status === 'review' ? 'text-amber-300' : 'text-rose-400'}>
                {c.confidence}% · {c.likely_cause}
              </span>
            </div>
          ))}
        </Panel>
      )}

      {/* Sync events */}
      <Panel title="Sync activity (7 days)" icon={<Activity className="w-4 h-4" />}>
        {(data.sync_events_7d || []).length === 0 ? <p className="text-xs text-slate-500">No attendance data in 7 days — investigate.</p> : (
          (data.sync_events_7d || []).map((e: any) => (
            <div key={e.source} className="flex items-center justify-between text-xs">
              <span className="text-slate-300">{e.source}</span>
              <span className="text-slate-400">{Number(e.n).toLocaleString()} events · latest {new Date(e.latest).toLocaleString()}</span>
            </div>
          ))
        )}
      </Panel>

      {/* Recent activity — see the school operating live, WITHOUT impersonation (P3). */}
      <Panel title="Recent activity (live)" icon={<Fingerprint className="w-4 h-4" />}>
        {(data.recent_punches || []).length === 0 ? <p className="text-xs text-slate-500">No punches recorded yet.</p> : (
          <div className="space-y-1">
            {(data.recent_punches || []).map((p: any, i: number) => (
              <div key={i} className="flex items-center justify-between text-xs">
                <span className="text-slate-300 truncate">
                  {p.who || <span className="text-amber-300">#{p.device_user_id || '—'} (unmatched)</span>}
                  <span className="text-slate-600 ml-1.5">{p.role_type || ''}</span>
                </span>
                <span className="text-slate-500 flex items-center gap-1.5">
                  <span className="font-mono text-[10px]">{p.device_sn}</span>
                  {new Date(p.punch_at).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="text-[10px] text-slate-500 mt-2">Read-only platform view of the last punches — confirm attendance is flowing without logging into the school.</p>
      </Panel>

      {/* Feature management */}
      <Panel title="Features" icon={<MessageSquare className="w-4 h-4" />}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
          {data.modules.catalog.map((m: any) => {
            const on = isOn(m.code);
            const since = moduleState.get(m.code)?.enabledAt;
            return (
              <button
                key={m.code}
                onClick={() => {
                  // Confirm only on the destructive direction. Disabling takes a
                  // working area away from every user at the school at once, and
                  // the operator doing it is rarely the person who will field the
                  // call. Enabling needs no ceremony.
                  if (on && !window.confirm(
                    `Disable ${m.label} for this school?\n\n` +
                    `Everyone at the school immediately loses access to it — the pages and the APIs behind them.\n\n` +
                    `No data is deleted. Existing ${m.label.toLowerCase()} records stay exactly as they are and return if you re-enable it.`,
                  )) return;
                  toggleModule(m.code, !on);
                }}
                className="flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-left"
              >
                <span className="min-w-0">
                  <span className="block text-xs text-slate-200">{m.label}</span>
                  <span className="block text-[10px] text-slate-500 leading-snug">{m.description}</span>
                  {on && planOff.has(m.code) && <span className="block text-[10px] font-semibold text-rose-300">Closed: not in this school&apos;s plan</span>}
                  {on && since && (
                    <span className="block text-[10px] text-slate-600 mt-0.5">
                      enabled {new Date(since).toLocaleDateString()}
                    </span>
                  )}
                </span>
                {on
                  ? <ToggleRight className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  : <ToggleLeft className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />}
              </button>
            );
          })}
        </div>
        <p className="text-[10px] text-slate-500 mt-2">
          A feature switched off here closes its pages and its APIs for everyone at the school, including the
          school&apos;s own super admin, within about 20 seconds. Disabling never deletes data. Every change is audited with the operator and origin IP.
        </p>
        {data.entitlements?.access?.routes?.length > 0 && (
          <div className="mt-2 text-[11px] text-slate-300">Routes blocked by the plan:
            <ul>{data.entitlements.access.routes.map((r: string) => <li key={r}><code className="text-rose-300">{r}</code></li>)}</ul></div>
        )}
        {data.plan && <p className="text-[11px] mt-2"><a href={`/control/plans/${encodeURIComponent(data.plan.code)}/routes`} className="text-indigo-300 underline">See every page and API behind each feature</a></p>}
        <p className="text-[10px] text-slate-600 mt-1">
          Who changed what is in the <a href="/control/audit" className="underline hover:text-slate-400">audit log</a>.
        </p>
      </Panel>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: any; sub?: string }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5">
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className="text-xl font-bold text-slate-100 tabular-nums">{value ?? '—'}</div>
      {sub && <div className="text-[10px] text-slate-500">{sub}</div>}
    </div>
  );
}

function Panel({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
      <p className="text-sm font-semibold text-slate-200 mb-2 flex items-center gap-1.5">{icon} {title}</p>
      {children}
    </div>
  );
}

/** The SMS that confirms the subscription: sent once, and a failed one can be tried again. */
function ConfirmationPanel({ c, schoolId, onDone }: { c: any; schoolId: number; onDone: () => void }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const send = async () => {
    setBusy(true); setError('');
    const r = await fetch(`/api/control-center/schools/${schoolId}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'send_confirmation' }) }).catch(() => null);
    if (!r?.ok) setError((await r?.json().catch(() => null))?.error ?? 'No answer. Refresh before trying again.');
    setBusy(false); onDone();
  };
  const text = c.state === 'sent' ? `Sent to ${c.sentTo} on ${new Date(c.at).toLocaleString()}.` : c.state === 'sending' ? 'Being sent now.'
    : c.state === 'unknown' ? 'Sending was interrupted, so the school may already have it.' : c.state === 'failed' ? `Not sent: ${c.error}` : c.why ?? 'Not sent for this subscription.';
  return (
    <Panel title="Confirmation SMS" icon={<MessageSquare className="w-4 h-4" />}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300"><span>{text}</span>
        {c.canSend && <button onClick={send} disabled={busy} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50">{busy ? 'Sending…' : c.state === 'none' ? 'Send' : 'Send again'}</button>}</div>
      {error && error !== c.error && <p role="alert" className="mt-1 text-xs text-rose-400">{error}</p>}
    </Panel>
  );
}

function BillingPanel({ schoolId, currency }: { schoolId: number; currency: string }) {
  const { data, mutate } = useSWR<any>(`/api/control-center/schools/${schoolId}/billing`, fetcher);
  const [busy, setBusy] = useState(false);
  const [payTarget, setPayTarget] = useState<any>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const invoices = data?.invoices || [];
  const outstanding = Number(data?.totalOutstanding || 0);
  const money = (n: any) => `${currency} ${Number(n || 0).toLocaleString()}`;

  const post = (body: any) => fetch(`/api/control-center/schools/${schoolId}/billing`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json());

  const act = async (body: any) => { setBusy(true); try { const j = await post(body); if (!j.success) setFlash(j.error || 'Failed'); await mutate(); return j; } finally { setBusy(false); } };
  const STATUS: Record<string, string> = { paid: 'bg-emerald-500/20 text-emerald-300', issued: 'bg-sky-500/20 text-sky-300', overdue: 'bg-rose-500/20 text-rose-300', void: 'bg-slate-600/40 text-slate-400' };

  return (
    <Panel title="Billing" icon={<CreditCard className="w-4 h-4" />}>
      {flash && (
        <div className="mb-2 flex items-start gap-2 text-[11px] rounded-lg bg-slate-800/70 border border-slate-700 px-2.5 py-1.5 text-slate-200">
          <span className="flex-1">{flash}</span>
          <button onClick={() => setFlash(null)} className="text-slate-500 hover:text-slate-300">✕</button>
        </div>
      )}
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs text-slate-400">Outstanding: <span className={outstanding > 0 ? 'text-rose-300 font-semibold' : 'text-emerald-300 font-semibold'}>{money(outstanding)}</span></span>
        <button onClick={() => act({ action: 'generate_invoice' })} disabled={busy}
          className="text-[11px] px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium disabled:opacity-50">Generate invoice</button>
      </div>
      {invoices.length === 0 ? <p className="text-xs text-slate-500">No invoices yet.</p> : (
        <div className="space-y-1.5">
          {invoices.map((i: any) => (
            <div key={i.id} className="flex items-center justify-between text-xs bg-slate-950/30 rounded-lg px-3 py-2">
              <span className="text-slate-300">
                <span className="font-mono">#{i.id}</span> · {money(i.amount)}
                {Number(i.installation_amount) > 0 && <span className="text-amber-300/90"> (incl. {money(i.installation_amount)} install)</span>}
                <span className="text-slate-500"> · {i.period_start ? String(i.period_start).slice(0, 10) : '—'} → {i.period_end ? String(i.period_end).slice(0, 10) : 'one-time'}</span>
                {i.outstanding > 0 && i.status !== 'void' && <span className="text-rose-400"> · owes {money(i.outstanding)}</span>}
              </span>
              <span className="flex items-center gap-1.5">
                <span className={`text-[10px] px-1.5 py-0.5 rounded uppercase font-semibold ${STATUS[i.status] || ''}`}>{i.status}</span>
                {i.status !== 'paid' && i.status !== 'void' && <button onClick={() => setPayTarget(i)} disabled={busy} className="text-[11px] px-2 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white disabled:opacity-50">Pay</button>}
                {i.status !== 'paid' && i.status !== 'void' && <button onClick={() => confirm(`Void invoice #${i.id}?`) && act({ action: 'void_invoice', invoice_id: i.id })} disabled={busy} className="text-[11px] px-1.5 py-1 rounded bg-slate-800 hover:bg-rose-600/40 text-rose-300 disabled:opacity-50">Void</button>}
              </span>
            </div>
          ))}
        </div>
      )}
      <p className="text-[10px] text-slate-500 mt-2">Recording a full payment marks the invoice paid and extends the school's access to the invoice period end (which drives auto-suspend). Audited.</p>

      {payTarget && (
        <PaymentModal
          invoice={payTarget}
          currency={currency}
          schoolId={schoolId}
          onClose={() => setPayTarget(null)}
          onDone={(msg) => { setPayTarget(null); setFlash(msg); mutate(); }}
        />
      )}
    </Panel>
  );
}

/** One modal that collects the whole payment (amount + method + reference) and
 *  finalises in a single confirm — no more three stacked browser prompts. */
function PaymentModal({ invoice, currency, schoolId, onClose, onDone }: {
  invoice: any; currency: string; schoolId: number;
  onClose: () => void; onDone: (msg: string) => void;
}) {
  const outstanding = Number(invoice.outstanding || 0);
  const money = (n: any) => `${currency} ${Number(n || 0).toLocaleString()}`;
  const [amount, setAmount] = useState<string>(String(outstanding));
  const [method, setMethod] = useState('mobile money');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amt = Number(amount);
  const valid = Number.isFinite(amt) && amt > 0;

  const submit = async () => {
    if (!valid) { setError('Enter a valid amount greater than 0.'); return; }
    setBusy(true); setError(null);
    try {
      const r = await fetch(`/api/control-center/schools/${schoolId}/billing`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'record_payment', invoice_id: invoice.id, amount: amt, method, reference }),
      });
      const j = await r.json();
      if (!j.success) { setError(j.error || 'Payment failed'); return; }
      onDone(j.paid_in_full
        ? `Invoice #${invoice.id} paid in full — access extended to ${j.new_end || 'the period end'}.`
        : `Recorded ${money(amt)} on invoice #${invoice.id}. ${money(Math.max(0, outstanding - amt))} still outstanding.`);
    } catch (e: any) {
      setError(e?.message || 'Payment failed');
    } finally { setBusy(false); }
  };

  return (
    <div className="modal-overlay fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      <div className="modal-panel bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800">
          <h3 className="text-sm font-semibold text-slate-100">Record payment · invoice #{invoice.id}</h3>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-300 text-lg leading-none">✕</button>
        </div>
        <div className="p-4 space-y-3">
          <p className="text-xs text-slate-400">Outstanding <span className="text-rose-300 font-semibold">{money(outstanding)}</span></p>
          <label className="block text-[11px] text-slate-400">Amount ({currency})
            <input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus
              className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sm text-slate-100" />
          </label>
          <div className="flex gap-2">
            <button type="button" onClick={() => setAmount(String(outstanding))}
              className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700">Full ({money(outstanding)})</button>
            <button type="button" onClick={() => setAmount(String(Math.round(outstanding / 2)))}
              className="text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700">Half</button>
          </div>
          <label className="block text-[11px] text-slate-400">Method
            <select value={method} onChange={(e) => setMethod(e.target.value)}
              className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sm text-slate-100">
              {['mobile money', 'bank', 'cash', 'cheque', 'other'].map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="block text-[11px] text-slate-400">Reference / transaction id (optional)
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. MPESA QA1B2C3"
              className="mt-0.5 w-full px-2.5 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-sm text-slate-100" />
          </label>
          {error && <p className="text-xs text-rose-400">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-800">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs">Cancel</button>
          <button onClick={submit} disabled={busy || !valid}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium disabled:opacity-50">
            {busy ? 'Recording…' : `Record ${money(valid ? amt : 0)}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function LifecycleControl({ school, act }: { school: any; act: (b: any) => Promise<boolean> }) {
  const deleted = !!school.deleted_at;
  const archived = school.status === 'archived';
  const ask = (msg: string, action: string, reason = false) => async () => {
    if (!confirm(msg)) return;
    const body: any = { action };
    if (reason) { const r = prompt('Reason (optional):') || undefined; if (r) body.reason = r; }
    await act(body);
  };
  const post = (body: any) => fetch(`/api/control-center/schools/${school.id}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(r => r.json());

  const hardDelete = async () => {
    const fp = await post({ action: 'footprint' });
    const f = fp?.footprint || { learners: 0, staff: 0, events: 0, devices: 0 };
    const typed = prompt(
      `⚠ PERMANENT DELETE — this ERASES ALL DATA for "${school.name}" (records of its online payments are kept) ` +
      `(${f.learners} learners, ${f.staff} staff, ${f.events} attendance events, ${f.devices} devices) ` +
      `across every table. This CANNOT be undone.\n\nType the school name exactly to confirm:`);
    if (typed == null) return;
    const real = f.learners >= 20 || f.staff >= 20 || f.events >= 500;
    let force = false;
    if (real) {
      if (!confirm(`This school holds real data. Are you ABSOLUTELY sure you want to force-permanently-delete it?`)) return;
      force = true;
    }
    const j = await post({ action: 'hard_delete', confirm_name: typed, force });
    if (j?.success) { alert(`Permanently deleted — ${j.totalRows} rows across ${j.tables} tables.`); window.location.href = '/control/schools'; }
    else alert(j?.error || 'Delete failed');
  };

  return (
    <Panel title="Lifecycle" icon={<Archive className="w-4 h-4" />}>
      {/* Per-tenant data export (Phase 22) — operator-controlled backup / DR extract */}
      <div className="flex items-center justify-between gap-2 mb-3 pb-3 border-b border-slate-800">
        <span className="text-[11px] text-slate-500">Download this school's full dataset (every table) as a JSON backup. Audited.</span>
        <a href={`/api/control-center/schools/${school.id}/export`}
          className="text-xs px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap">Export data</a>
      </div>
      {deleted ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-rose-300">Soft-deleted — hidden from the platform. All data is preserved and can be restored.</span>
            <button onClick={ask('Restore this school to active?', 'restore')} className="text-xs px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium">Restore</button>
          </div>
          <div className="border-t border-slate-800 pt-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">Danger zone — permanently erase this school and all its data. Irreversible; type the name to confirm.</span>
            <button onClick={hardDelete} className="text-xs px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-semibold whitespace-nowrap">Permanently delete</button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 flex-wrap">
          {archived
            ? <button onClick={ask('Un-archive (reactivate) this school?', 'restore')} className="text-xs px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium">Un-archive</button>
            : <button onClick={ask('Archive this school? It stays recoverable and its data is untouched, but it is marked inactive.', 'archive', true)} className="text-xs px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-600 text-white font-medium">Archive</button>}
          <button onClick={ask('Soft-delete this school? It disappears from the platform but ALL data is preserved and can be restored later.', 'soft_delete', true)} className="text-xs px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-500 text-white font-medium">Delete</button>
          <span className="text-[10px] text-slate-500">Archive = pause · Delete = hide (recoverable). Nothing is ever hard-deleted; every action is audited.</span>
        </div>
      )}
    </Panel>
  );
}

function PlanUsagePanel({ plan, usage, ent, act }: { plan: any; usage: any[] | null; ent: any; act: (b: any) => Promise<boolean> }) {
  const { data } = useSWR<any>('/api/control-center/plans', fetcher);
  const plans = data?.plans || [];
  const shown = (usage || []).filter((u: any) => ['learners', 'staff', 'devices'].includes(u.key));
  // key → severity, from the entitlement engine (one threshold set for the
  // whole system rather than a number invented per component).
  const sevByKey = new Map<string, string>((ent?.limits || []).map((l: any) => [String(l.key), l.severity]));
  const fmt = (v: any) => (v == null ? '∞' : Number(v).toLocaleString());
  return (
    <Panel title="Plan & usage" icon={<CreditCard className="w-4 h-4" />}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs text-slate-300">
          Current plan: {plan ? <span className="font-semibold text-slate-100">{plan.name}</span> : <span className="text-amber-300">none / legacy</span>}
        </span>
        <div className="flex items-center gap-1.5">
          {plan && <button onClick={() => confirm(`Renew ${plan.name} for another ${plan.billing_cycle}?`) && act({ action: 'renew' })}
            className="text-[11px] px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-medium">Renew</button>}
          <select defaultValue="" onChange={(e) => { if (e.target.value) act({ action: 'assign_plan', plan_code: e.target.value }); }}
            className="text-xs px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200">
            <option value="">Assign plan…</option>
            {plans.map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </div>
      </div>
      {plan && (
        <p className="text-[11px] text-slate-400 mb-3">
          {Number(plan.price) > 0 ? `${plan.currency} ${Number(plan.price).toLocaleString()}` : 'Custom / free'} / {plan.billing_cycle}
          {plan.installments > 1 && Number(plan.price) > 0 ? ` · ${plan.installments}× ${plan.currency} ${Math.ceil(plan.price / plan.installments).toLocaleString()}` : ''}
          {' · '}Assigning keeps paid time that is left. Renewing adds a cycle to the end date.
        </p>
      )}
      {ent?.subscription?.endDate && (
        <p className="text-[11px] mb-2">
          <span className="text-slate-400">Expires </span>
          <span className={ent.subscription.expired ? 'text-rose-400 font-semibold'
            : (ent.subscription.daysLeft ?? 999) <= 30 ? 'text-amber-300 font-semibold' : 'text-slate-300'}>
            {new Date(ent.subscription.endDate).toLocaleDateString()}
            {ent.subscription.daysLeft != null && (
              ent.subscription.expired
                ? ` · EXPIRED ${Math.abs(ent.subscription.daysLeft)} day${Math.abs(ent.subscription.daysLeft) === 1 ? '' : 's'} ago`
                : ` · ${ent.subscription.daysLeft} day${ent.subscription.daysLeft === 1 ? '' : 's'} left`)}
          </span>
          {ent.subscription.status && <span className="text-slate-500"> · status {ent.subscription.status}</span>}
        </p>
      )}

      {!plan ? <p className="text-xs text-slate-500">Assign a catalog plan to enforce limits.</p> : shown.length === 0 ? <p className="text-xs text-slate-500">No usage data.</p> : (
        <div className="space-y-2">
          {shown.map((u: any) => {
            // Severity comes from the entitlement engine (90% warn / 95% critical)
            // so this bar, any school-facing banner and the refusal at the API
            // all agree. The old hardcoded 80% here agreed with nothing.
            const sev = sevByKey.get(u.key) ?? (u.over ? 'exceeded' : 'ok');
            const bar =
              sev === 'exceeded' ? 'bg-rose-500'
              : sev === 'critical' ? 'bg-rose-400'
              : sev === 'warn'     ? 'bg-amber-500'
              : 'bg-emerald-500';
            const text =
              sev === 'exceeded' || sev === 'critical' ? 'text-rose-400 font-semibold'
              : sev === 'warn' ? 'text-amber-300 font-semibold'
              : 'text-slate-300';
            return (
              <div key={u.key}>
                <div className="flex items-center justify-between text-[11px] mb-0.5">
                  <span className="text-slate-400 capitalize">{u.key}</span>
                  <span className={text}>
                    {u.used.toLocaleString()} / {fmt(u.limit)}
                    {!u.unlimited && ` · ${u.pct}%`}
                    {sev === 'exceeded' ? ' · OVER' : sev === 'critical' ? ' · CRITICAL' : sev === 'warn' ? ' · NEAR LIMIT' : ''}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div className={`h-full rounded-full ${bar}`} style={{ width: `${u.unlimited ? 0 : u.pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {ent?.featureGap?.length > 0 && (
        <div className="mt-3 px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/25">
          <p className="text-[11px] text-amber-200 font-semibold">Enabled beyond the plan</p>
          <p className="text-[10px] text-amber-200/80 leading-snug mt-0.5">
            {ent.featureGap.join(', ')}: open to this school but not included in {plan?.name ?? 'this plan'}, because
            the plan does not enforce its features. Close them for every school on the plan under{' '}
            {plan ? <a href={`/control/plans/${encodeURIComponent(plan.code)}/routes`} className="underline font-semibold">Routes</a> : 'Plans'}, or only here under Features below.
          </p>
        </div>
      )}
      {ent?.unmappedPlanFeatures?.length > 0 && (
        <p className="text-[10px] text-slate-500 mt-2">
          Plan promises <strong>{ent.unmappedPlanFeatures.join(', ')}</strong>, which the system has no module for
          — nothing gates it either way.
        </p>
      )}

      <p className="text-[10px] text-slate-500 mt-2">
        Assigning a plan is audited. Usage is the same count the API enforces on; ∞ = unlimited. A school with no
        resolvable plan is unlimited, never zero.
      </p>
    </Panel>
  );
}

function SubscriptionControl({ school, act }: { school: any; act: (b: any) => Promise<boolean> }) {
  const plans = useSWR<any>('/api/control-center/plans', fetcher).data?.plans || [];
  const [plan, setPlan] = useState(school.subscription_plan || '');
  const [subStatus, setSubStatus] = useState(school.subscription_status || '');
  const [endDate, setEndDate] = useState(school.subscription_end_date ? String(school.subscription_end_date).slice(0, 10) : '');
  const [busy, setBusy] = useState('');
  const run = async (label: string, body: any) => { setBusy(label); try { await act(body); } finally { setBusy(''); } };
  const suspended = school.status === 'suspended';

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
      <p className="text-sm font-semibold text-slate-200 flex items-center gap-1.5"><CreditCard className="w-4 h-4 text-indigo-400" /> Subscription &amp; lifecycle</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="text-[11px] text-slate-400">Plan
          <select value={plan} onChange={(e) => setPlan(e.target.value)} className="mt-0.5 w-full px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-sm">
            <option value="">No change</option>
            {school.subscription_plan && !plans.some((p: any) => p.code === school.subscription_plan) && <option value={school.subscription_plan}>{school.subscription_plan}</option>}
            {plans.map((p: any) => <option key={p.code} value={p.code}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-slate-400">Status
          <select value={subStatus} onChange={(e) => setSubStatus(e.target.value)} className="mt-0.5 w-full px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-sm">
            {[['', 'No change'], ['trial', 'Free trial'], ['active', 'Active'], ['expired', 'Expired']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="text-[11px] text-slate-400">Ends
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-0.5 w-full px-2 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-sm" />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => run('save', { action: 'set_subscription', plan: plan === (school.subscription_plan || '') ? null : plan, subscription_status: subStatus === (school.subscription_status || '') ? null : subStatus, subscription_end_date: endDate || null })}
          disabled={busy === 'save'} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50">
          {busy === 'save' ? 'Saving…' : 'Save subscription'}
        </button>
        {[30, 90, 365].map(d => (
          <button key={d} onClick={() => run(`ext${d}`, { action: 'extend_days', days: d })} disabled={busy === `ext${d}`}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs disabled:opacity-50">
            <CalendarPlus className="w-3 h-3" /> +{d}d
          </button>
        ))}
        <div className="flex-1" />
        <button onClick={() => run('status', { action: 'set_status', status: suspended ? 'active' : 'suspended' })} disabled={busy === 'status'}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${suspended ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-rose-600 hover:bg-rose-500 text-white'}`}>
          <Power className="w-3.5 h-3.5" /> {suspended ? 'Reactivate school' : 'Suspend school'}
        </button>
      </div>
      <p className="text-[10px] text-slate-500">Every change here is recorded in the Control Center audit log (who / when / old → new). Suspending blocks the school from operating without touching its data.</p>
    </div>
  );
}

function OpenSchoolButton({ schoolId }: { schoolId: number }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const r = await fetch('/api/control-center/impersonate', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ school_id: schoolId }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) window.location.href = j.redirect || '/dashboard';
      else { alert(j.error || 'Could not open school'); setBusy(false); }
    } catch { setBusy(false); }
  };
  return (
    <button onClick={open} disabled={busy}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50">
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />} Open school
    </button>
  );
}

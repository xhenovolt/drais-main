'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import useSWR from 'swr';
import { CheckCircle2, CircleAlert, Loader2, Plus, RefreshCw, Send, ShieldCheck, Trash2, Zap } from 'lucide-react';

const fetcher = async (url: string) => {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Provider API returned HTTP ${response.status}`);
    return body;
  } finally {
    window.clearTimeout(timeout);
  }
};
const inputClass = 'w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-sm';
type FieldKey = 'apiKey' | 'username' | 'password' | 'senderId' | 'baseUrl' | 'clientId' | 'clientSecret' | 'webhookSecret' | 'rateLimitPerMinute' | 'environment' | 'lowBalanceAt';
type ProviderForm = { provider_type: string; display_name: string } & Partial<Record<FieldKey, string>>;
const emptyForm = (provider_type = 'egosms'): ProviderForm => ({ provider_type, display_name: '' });

interface Field { key: FieldKey; label: string; secret?: boolean; number?: boolean; hint?: string; max?: number; options?: Array<[string, string]> }
const API_KEY: Field = { key: 'apiKey', label: 'API key', secret: true };
const BASE_URL: Field = { key: 'baseUrl', label: 'Base URL', hint: 'Provider default' };
const sender = (max?: number): Field => ({ key: 'senderId', label: 'Sender ID', max, hint: 'Used when a school has none' });
const RATE: Field = { key: 'rateLimitPerMinute', label: 'Max sends per minute', number: true, hint: 'Provider default' };
const LOW: Field = { key: 'lowBalanceAt', label: 'Warn when the balance is below', number: true, hint: 'No warning' };
/** What each provider asks for. */
const FIELDS: Record<string, Field[]> = {
  egosms: [
    { key: 'username', label: 'API username' }, { key: 'password', label: 'API password', secret: true },
    { key: 'environment', label: 'Mode', options: [['live', 'Live'], ['sandbox', 'Sandbox (messages do not reach phones)']] },
    sender(11), { ...LOW, hint: '10000' }, RATE,
  ],
  yoola: [API_KEY, sender(11), BASE_URL, RATE],
  africas_talking: [{ key: 'username', label: 'Username' }, API_KEY, sender(11), LOW, RATE],
  ugatext: [
    API_KEY, { key: 'clientId', label: 'Client ID' }, { key: 'clientSecret', label: 'Client secret', secret: true },
    { key: 'webhookSecret', label: 'Webhook signing secret', secret: true, hint: 'whsec_... (turns on delivery reports; separate several with commas)' },
    sender(11), BASE_URL, LOW, { ...RATE, hint: '50 (UgaText allows 60)' },
  ],
};

/** The settings of one provider. When editing, `saved` holds what the server shows: secrets only say that they are saved. */
function ProviderFields({ form, setForm, saved }: { form: ProviderForm; setForm: (f: ProviderForm) => void; saved?: Record<string, string> }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <label className="text-xs text-slate-400">Display name<input className={`${inputClass} mt-1`} value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} /></label>
      {(FIELDS[form.provider_type] ?? []).map((f) => (
        <label key={f.key} className="text-xs text-slate-400">{f.label}
          {f.options
            ? <select className={`${inputClass} mt-1`} value={form[f.key] ?? saved?.[f.key] ?? f.options[0][0]} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>{f.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>
            : <input className={`${inputClass} mt-1`} type={f.secret ? 'password' : f.number ? 'number' : 'text'} min={f.number ? 1 : undefined} maxLength={f.max} autoComplete={f.secret ? 'new-password' : 'off'} value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
              placeholder={saved?.[f.key] ? (saved[f.key] === 'saved' ? 'Saved. Leave blank to keep' : `${saved[f.key]} (leave blank to keep)`) : f.hint} />}
        </label>
      ))}
    </div>
  );
}

const amountText = (b: { currency: string | null; amount: number }) => `${b.currency ? `${b.currency} ` : ''}${Number(b.amount).toLocaleString('en-US')}${b.currency ? '' : ' credits'}`;
const isSandbox = (p: any) => p.config?.environment === 'sandbox';

export default function SmsProvidersPage() {
  const { data, error, isLoading, mutate } = useSWR<any>('/api/control-center/sms/providers', fetcher, { refreshInterval: 30_000, shouldRetryOnError: false });
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [logKey, setLogKey] = useState(0);
  const [form, setForm] = useState<ProviderForm>(emptyForm());
  const [tests, setTests] = useState<Record<number, { phone: string; message: string }>>({});
  const [results, setResults] = useState<Record<number, { ok: boolean; text: string }>>({});
  const providers: any[] = data?.providers || []; const main = providers.find((p) => p.active); const fallback = providers.find((p) => p.id === data?.fallback_id);

  const call = async (key: string, url: string, options?: RequestInit) => {
    setBusy(key);
    try {
      const response = await fetch(url, options);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Operation failed');
      await mutate();
      return body;
    } catch (error: any) {
      window.alert(error.message || 'Operation failed');
      return null;
    } finally {
      setBusy(null);
    }
  };

  const configFromForm = () => Object.fromEntries((FIELDS[form.provider_type] ?? []).map((f) => [f.key, form[f.key]?.trim()]).filter(([, v]) => v));
  const patch = (key: string, id: number, action: string) => call(`${key}-${id}`, `/api/control-center/sms/providers/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
  const testConnection = async (id: number) => {
    const r = await patch('connection', id, 'test_connection');
    if (r) setResults((current) => ({ ...current, [id]: { ok: r.ok, text: r.ok ? `The login works.${r.balance ? ` Balance: ${amountText(r.balance)}.` : ''}${r.message ? ` ${r.message}.` : ''}` : r.error } }));
  };

  const saveNew = async () => {
    const result = await call('add', '/api/control-center/sms/providers', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider_type: form.provider_type, display_name: form.display_name || undefined, config: configFromForm() }),
    });
    if (result?.ok) { setShowAdd(false); setForm(emptyForm()); }
  };

  const saveEdit = async () => {
    if (!editingId) return;
    const result = await call(`edit-${editingId}`, `/api/control-center/sms/providers/${editingId}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ display_name: form.display_name || undefined, config: configFromForm() }),
    });
    if (result?.ok) { setEditingId(null); setForm(emptyForm()); }
  };

  const sendTest = async (id: number) => {
    const values = tests[id] || { phone: '', message: 'DRAIS Control Center SMS provider test' };
    setBusy(`test-${id}`);
    try {
      const response = await fetch(`/api/control-center/sms/providers/${id}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(values),
      });
      const result = await response.json();
      setResults((current) => ({ ...current, [id]: result.accepted_by_provider
        ? { ok: true, text: `Accepted by the provider.${result.cost ? ` Cost: ${result.cost}.` : ''} ID: ${result.provider_message_id || 'none'}` }
        : { ok: false, text: result.error || 'The provider refused the message' } }));
      void mutate(); setLogKey((n) => n + 1);
    } catch {
      setResults((current) => ({ ...current, [id]: { ok: false, text: 'DRAIS could not be reached. The message may have been sent.' } }));
    } finally {
      setBusy(null);
    }
  };

  const updateTest = (id: number, patch: Partial<{ phone: string; message: string }>) => {
    setTests((current) => ({ ...current, [id]: { phone: '', message: 'DRAIS Control Center SMS provider test', ...current[id], ...patch } }));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">SMS Infrastructure</h1>
          <p className="text-sm text-slate-400 mt-1">Central providers serve every DRAIS school.</p>
        </div>
        <div className="flex gap-2">
          <Link href="/control/sms" className="px-3 py-2 rounded-lg bg-slate-800 text-sm text-slate-300">Economics</Link>
          <button onClick={() => { setShowAdd((value) => !value); setEditingId(null); }} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 text-sm text-white"><Plus className="w-4 h-4" /> Add provider</button>
        </div>
      </div>

      <section className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><ShieldCheck className="w-4 h-4 text-indigo-300" /> Supported SMS providers</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          {(data?.supported || []).map((item: any) => (
            <button key={item.type} onClick={() => { setForm(emptyForm(item.type)); setShowAdd(true); setEditingId(null); }} className="text-left p-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700">
              <div className="text-sm text-slate-100">{item.name}</div>
              <div className="text-[11px] text-slate-400 mt-1">Requires: {item.required_fields.join(', ')}</div>
              <div className="text-[11px] text-indigo-300 mt-2">Configure provider</div>
            </button>
          ))}
        </div>
      </section>

      {main && (
        <section className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
          <div><div className="text-xs text-slate-400">Main provider</div><div className="text-slate-100 mt-1 py-2">{main.display_name}</div></div>
          <label className="text-xs text-slate-400">Fallback provider
            <select className={`${inputClass} mt-1 block`} disabled={!!busy} value={fallback?.id ?? ''} onChange={(e) => (e.target.value ? patch('fallback', Number(e.target.value), 'set_fallback') : patch('fallback', fallback!.id, 'clear_fallback'))}>
              <option value="">None</option>
              {providers.filter((p) => !p.active && p.enabled).map((p) => <option key={p.id} value={p.id} disabled={!p.last_success_at}>{p.display_name}{p.last_success_at ? '' : ' (send a test SMS first)'}</option>)}
            </select>
          </label>
          <p className="text-xs text-slate-500 flex-1 min-w-56">When the main provider refuses a message, the fallback sends it. A message that may already have gone out is never sent twice.</p>
        </section>
      )}

      {error && <section className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-4"><div className="text-sm font-semibold text-rose-200">Provider list could not load</div><p className="text-xs text-rose-300 mt-1">{error.name === 'AbortError' ? 'The provider API timed out after 15 seconds.' : error.message}. Check that you are signed in to the Control Center, then reload.</p><button onClick={() => mutate()} className="mt-3 px-3 py-2 rounded-lg bg-rose-900 text-xs text-rose-100">Retry</button></section>}

      {showAdd && (
        <section className="bg-slate-900 border border-indigo-700/50 rounded-xl p-4 space-y-3">
          <h2 className="font-semibold text-slate-100">Add centralized provider</h2>
          <p className="text-xs text-slate-400">Secrets are encrypted before storage and never returned to the browser.</p>
          <label className="block text-xs text-slate-400">Provider<select className={`${inputClass} mt-1`} value={form.provider_type} onChange={(event) => setForm({ ...emptyForm(event.target.value), display_name: form.display_name })}>{(data?.supported || []).map((s: any) => <option key={s.type} value={s.type}>{s.name}</option>)}</select></label>
          <ProviderFields form={form} setForm={setForm} />
          <button onClick={saveNew} disabled={busy === 'add'} className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-sm text-white disabled:opacity-50">{busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />} Validate and save</button>
        </section>
      )}

      {editingId && (
        <section className="bg-slate-900 border border-amber-700/50 rounded-xl p-4 space-y-3">
          <h2 className="font-semibold text-slate-100">Update provider configuration</h2>
          <p className="text-xs text-slate-400">Leave secret fields blank to keep the existing encrypted value.</p>
          <ProviderFields form={form} setForm={setForm} saved={providers.find((p) => p.id === editingId)?.config} />
          <div className="flex gap-2"><button onClick={saveEdit} disabled={!!busy} className="px-3 py-2 rounded-lg bg-amber-600 text-sm text-white">Save changes</button><button onClick={() => setEditingId(null)} className="px-3 py-2 rounded-lg bg-slate-800 text-sm text-slate-300">Cancel</button></div>
        </section>
      )}

      {isLoading && <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />}
      {!isLoading && !(data?.providers || []).length && <div className="bg-slate-900 border border-slate-800 rounded-xl p-8 text-center text-slate-400">No centralized providers configured.</div>}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {(data?.providers || []).map((provider: any) => {
          const test = tests[provider.id] || { phone: '', message: 'DRAIS Control Center SMS provider test' };
          const result = results[provider.id];
          return (
            <section key={provider.id} className={`bg-slate-900 border rounded-xl p-4 space-y-4 ${provider.active ? 'border-emerald-600/70' : 'border-slate-800'}`}>
              <div className="flex items-start justify-between gap-3"><div><div className="flex items-center gap-2"><h2 className="font-semibold text-slate-100">{provider.display_name}</h2>{provider.active && <span className="text-[10px] uppercase px-2 py-1 rounded bg-emerald-500/15 text-emerald-300">Main</span>}{provider.id === fallback?.id && <span className="text-[10px] uppercase px-2 py-1 rounded bg-sky-500/15 text-sky-300">Fallback</span>}{isSandbox(provider) && <span className="text-[10px] uppercase px-2 py-1 rounded bg-amber-500/15 text-amber-300">Sandbox</span>}</div><p className="text-xs text-slate-400 mt-1">{provider.provider_type}</p></div><div className={`inline-flex items-center gap-1 text-xs ${provider.status === 'connected' || provider.status === 'configured' ? 'text-emerald-300' : 'text-amber-300'}`}>{provider.status === 'connected' ? <CheckCircle2 className="w-4 h-4" /> : <CircleAlert className="w-4 h-4" />} {String(provider.status).replaceAll('_', ' ')}</div></div>
              <div className="grid grid-cols-2 gap-3 text-xs"><div><div className="text-slate-500">Balance</div>{(() => { const low = provider.balance && provider.low_balance_at != null && provider.balance.amount < provider.low_balance_at; return <div className={`mt-1 ${low ? 'text-amber-300 font-semibold' : 'text-slate-200'}`}>{provider.balance ? `${amountText(provider.balance)}${low ? ' · low' : ''}` : 'Unavailable / not checked'}</div>; })()}</div><div><div className="text-slate-500">Last successful SMS</div><div className="text-slate-200 mt-1">{provider.last_success_at || 'None recorded'}</div></div><div><div className="text-slate-500">Configured fields</div><div className="text-slate-300 mt-1">{Object.keys(provider.config || {}).map((key) => `${key}: ${provider.config[key]}`).join(' · ') || 'None'}</div></div><div><div className="text-slate-500">Last provider ID</div><div className="text-slate-300 mt-1">{provider.last_provider_message_id || 'None'}</div></div>{provider.webhook_path && <div className="col-span-2"><div className="text-slate-500">Delivery reports</div><div className="text-slate-300 mt-1 font-mono break-all select-all">{typeof window !== 'undefined' ? window.location.origin : ''}{provider.webhook_path}</div><div className="text-slate-500 mt-1">Paste this address in EgoSMS under Settings → API Settings. Keep it private.</div></div>}{provider.provider_type === 'ugatext' && <div className="col-span-2"><div className="text-slate-500">Delivery webhook {provider.configured_fields?.includes('webhookSecret') ? <span className="text-emerald-400">· signing secret saved</span> : <span className="text-amber-400">· no signing secret yet (Edit to add)</span>}</div><div className="text-slate-300 mt-1 font-mono break-all select-all">{typeof window !== 'undefined' ? window.location.origin : ''}/api/comm/webhooks/ugatext</div><div className="text-slate-500 mt-1">Paste this as the Webhook Destination URL in UgaText → Developer Settings → Webhooks.</div></div>}</div>
              <div className="flex flex-wrap gap-2"><button onClick={() => { setEditingId(provider.id); setShowAdd(false); setForm({ ...emptyForm(provider.provider_type), display_name: provider.display_name }); }} className="px-2 py-1.5 rounded bg-slate-800 text-xs text-slate-200">Edit</button><button onClick={() => call(`enabled-${provider.id}`, `/api/control-center/sms/providers/${provider.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: provider.enabled ? 'disable' : 'enable' }) })} disabled={!!busy || provider.active} className="px-2 py-1.5 rounded bg-slate-800 text-xs text-slate-200 disabled:opacity-40">{provider.enabled ? 'Disable' : 'Enable'}</button><button onClick={() => call(`balance-${provider.id}`, `/api/control-center/sms/providers/${provider.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'check_balance' }) })} disabled={!!busy} className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-slate-800 text-xs text-slate-200"><RefreshCw className="w-3 h-3" /> Check balance</button><button onClick={() => testConnection(provider.id)} disabled={!!busy} className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-slate-800 text-xs text-slate-200"><ShieldCheck className="w-3 h-3" /> Test connection</button>{!provider.active && <button onClick={() => window.confirm(isSandbox(provider) ? `${provider.display_name} is in sandbox mode: messages will NOT reach real phones. Use it for all DRAIS schools anyway?` : `Activate ${provider.display_name} for all DRAIS schools?`) && call(`activate-${provider.id}`, `/api/control-center/sms/providers/${provider.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'activate' }) })} disabled={!!busy} className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-indigo-600 text-xs text-white"><Zap className="w-3 h-3" /> Activate</button>}<button onClick={() => window.confirm(`Delete ${provider.display_name}?`) && call(`delete-${provider.id}`, `/api/control-center/sms/providers/${provider.id}`, { method: 'DELETE' })} disabled={!!busy || provider.active} className="inline-flex items-center gap-1 px-2 py-1.5 rounded bg-rose-950 text-xs text-rose-200 disabled:opacity-40"><Trash2 className="w-3 h-3" /> Delete</button></div>
              <div className="border-t border-slate-800 pt-3 space-y-2"><div className="text-xs font-semibold text-slate-300">Send test SMS</div><div className="grid grid-cols-1 md:grid-cols-[10rem_1fr_auto] gap-2"><input className={inputClass} placeholder="07XXXXXXXX" aria-label="Test phone number" value={test.phone} onChange={(event) => updateTest(provider.id, { phone: event.target.value })} /><input className={inputClass} aria-label="Test message" value={test.message} onChange={(event) => updateTest(provider.id, { message: event.target.value })} /><button onClick={() => sendTest(provider.id)} disabled={!!busy || !test.phone || !test.message} className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded bg-amber-600 text-xs text-white disabled:opacity-40">{busy === `test-${provider.id}` ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} Send test</button></div>{result && <div role="status" className={`text-xs p-2 rounded ${result.ok ? 'bg-emerald-950/50 text-emerald-200' : 'bg-rose-950/50 text-rose-200'}`}>{result.text}</div>}</div>
            </section>
          );
        })}
      </div>
      <SendLog key={logKey} />
    </div>
  );
}

const RESULT: Record<string, [string, string]> = {
  accepted: ['Accepted', 'text-sky-300'], delivered: ['Delivered', 'text-emerald-300'], not_delivered: ['Not delivered', 'text-rose-300'], refused: ['Refused', 'text-rose-300'], unclear: ['Unclear, not resent', 'text-amber-300'],
};
function SendLog() {
  const { data, error } = useSWR<any>('/api/control-center/sms/providers?log=1', fetcher, { refreshInterval: 60_000, shouldRetryOnError: false });
  const rows: any[] = data?.log || [];
  return (
    <section className="bg-slate-900 border border-slate-800 rounded-xl">
      <div className="px-4 py-3 border-b border-slate-800"><h2 className="text-sm font-semibold text-slate-100">Latest messages</h2><p className="text-xs text-slate-500 mt-0.5">Every message handed to a provider, with its cost and result.</p></div>
      {error && <p className="p-4 text-sm text-rose-300">{error.message}</p>}
      {data && !rows.length && <p className="p-4 text-sm text-slate-500">No messages yet.</p>}
      <ul className="divide-y divide-slate-800 max-h-[28rem] overflow-y-auto">
        {rows.map((m) => (
          <li key={m.id} className="px-4 py-2.5 text-xs flex flex-wrap justify-between gap-x-4 gap-y-1">
            <div className="min-w-0"><div className="text-slate-200 tabular-nums">{m.phone}{m.school && <span className="text-slate-400"> · {m.school}</span>}</div>
              <div className="text-slate-500">{new Date(m.at).toLocaleString()} · {m.provider}{m.fallback && ' (fallback)'}{m.parts > 1 && ` · ${m.parts} parts`}</div>
              {m.error && <div className="text-slate-400 break-words">{m.error}</div>}</div>
            <div className="ml-auto text-right"><div className={RESULT[m.result]?.[1]}>{RESULT[m.result]?.[0]}</div>{m.cost && <div className="text-slate-400">{m.cost}{m.batchOf > 1 && ` for ${m.batchOf} numbers`}</div>}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}

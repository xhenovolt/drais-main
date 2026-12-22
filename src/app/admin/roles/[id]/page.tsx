'use client';

/** Roles → one role → every page and action, each one allowed or blocked. The server decides with src/lib/rbac/role-access.ts. */
import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import useSWR from 'swr';
import { AlertTriangle, ArrowLeft, ChevronRight, Loader2, Search } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { apiFetch } from '@/lib/apiClient';
import { roleLabel } from '@/lib/i18n/roles';
import { roleKey, roleMay, type Rules } from '@/lib/rbac/role-access';

interface Action { key: string; path: string; method: string; feature: string | null; only: string[] | null; module?: string; codes: string[] | null; usedBy: string[]; elsewhere: boolean }
interface Data {
  role: { id: number; name: string; isSuper: boolean; keys: string[]; codes: string[] };
  canEdit: boolean; actions: Action[]; rules: Rules; about: Record<string, string>; off: string[]; others: Array<{ name: string; roles: string }>;
}
type State = 'open' | 'blocked' | 'kept' | 'needs';

/** Everything that is not one of the subscription features, grouped by where it sits. */
const AREAS: Array<[string, RegExp]> = [
  ['learners', /^\/(api\/)?(students|learners|enrollments|admissions|id-card|admin\/(parents|parent-links|admission-mode|custom-fields)|passouts|visitation|requirements|promotions|study-modes)/],
  ['staff', /^\/(api\/)?(staff|teachers|departments|admin\/(staff|departments|positions))/],
  ['roles', /^\/(api\/)?(roles|admin\/(roles|permissions|users|user-sessions|sessions|audit-logs|trash))/],
  ['messages', /^\/(api\/)?(sms|comm|notifications|reminders|admin\/(comm|notif|sms))/],
  ['settings', /^\/(api\/)?(settings|school|media|backup|nexus|sync|upload|admin)/],
];
const areaOf = (a: Action) => a.feature ?? AREAS.find(([, re]) => re.test(a.path))?.[0] ?? 'other';
const words = (path: string) => {
  const s = path.replace(/^\/(api\/)?/, '').split('/').filter((x) => x && x[0] !== '[').map((x) => x.replace(/[-_]/g, ' '));
  const text = s.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const expand = (code: string) => { const p = code.split('.'); return [code, ...p.map((_, i) => p.slice(0, i).join('.')).filter(Boolean).map((x) => x + '.*'), '*']; };

export default function RoleAccessPage() {
  const { t, rich, lang, digits } = useI18n();
  const { id } = useParams<{ id: string }>();
  const url = `/api/admin/roles/${id}/access`;
  const { data, error, mutate } = useSWR<Data>(url, (u: string) => apiFetch<Data>(u, { silent: true }), { revalidateOnFocus: false });
  const [draft, setDraft] = useState<Rules | null>(null);
  const [grant, setGrant] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [kind, setKind] = useState('');
  const [show, setShow] = useState('');
  const [page, setPage] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const rules = draft ?? data?.rules ?? {};
  const role = data?.role;

  const { states, natural, byKey } = useMemo(() => {
    const states = new Map<string, State>(), natural = new Map<string, boolean>(), byKey = new Map<string, Action>();
    if (!data) return { states, natural, byKey };
    const codes = new Set([...data.role.codes, ...grant]), keys = data.role.keys;
    for (const a of data.actions) {
      byKey.set(a.key, a);
      const usual = roleMay(a.key, a, { keys, codes, rules: {} });
      natural.set(a.key, usual);
      const has = !a.codes?.length || a.codes.some((c) => (c[0] === '@' ? keys.includes(roleKey(c)) : expand(c).some((x) => codes.has(x))));
      const may = roleMay(a.key, a, { keys, codes, rules });
      states.set(a.key, data.role.isSuper ? 'open' : may ? (has ? 'open' : 'needs') : rules[a.key] === 'block' ? 'blocked' : 'kept');
    }
    return { states, natural, byKey };
  }, [data, grant, rules]);

  const visible = useMemo(() => {
    const q = find.trim().toLowerCase();
    const uses = page ? new Set([page, ...(data?.actions ?? []).filter((a) => a.usedBy.includes(page.slice(5))).map((a) => a.key)]) : null;
    return (data?.actions ?? []).filter((a) => {
      const s = states.get(a.key);
      if (uses && !uses.has(a.key)) return false;
      if (q && !a.path.toLowerCase().includes(q) && !words(a.path).toLowerCase().includes(q)) return false;
      if (kind && (kind === 'CHANGE' ? !['POST', 'PUT', 'PATCH'].includes(a.method) : a.method !== kind)) return false;
      if (show === 'open') return s === 'open';
      if (show === 'closed') return s !== 'open';
      if (show === 'unchecked') return s === 'open' && a.method !== 'PAGE' && !a.codes && !a.only;
      return true;
    });
  }, [data, states, find, kind, show, page]);

  const groups = useMemo(() => {
    const m = new Map<string, Action[]>();
    for (const a of visible) { const k = areaOf(a); m.set(k, [...(m.get(k) ?? []), a]); }
    const last = (k: string) => (k === 'other' ? 2 : k === 'learners' ? 0 : 1);
    return [...m].sort(([a], [b]) => last(a) - last(b)).map(([k, list]) => [k, list.sort((a, b) => Number(b.method === 'PAGE') - Number(a.method === 'PAGE') || a.path.localeCompare(b.path))] as const);
  }, [visible]);

  if (error) return <Box><p className="text-sm text-red-600">{error?.message || t('roleAccess.loadFailed')}</p></Box>;
  if (!data || !role) return <Box><Loader2 className="h-6 w-6 animate-spin text-indigo-500" /></Box>;

  const changes = [...new Set([...Object.keys(rules), ...Object.keys(data.rules)])].filter((k) => rules[k] !== data.rules[k]).length + grant.length;

  /** Sets actions on or off, keeping a rule only where it differs from what the role would get anyway. */
  function set(list: Action[], on: boolean, from: Rules = rules): Rules {
    const next = { ...from };
    for (const a of list) {
      delete next[a.key];
      if (natural.get(a.key) !== on) next[a.key] = on ? 'allow' : 'block';
    }
    return next;
  }
  function toggle(list: Action[], on: boolean) {
    let next = set(list, on);
    // A page takes along the actions that no page still open to this role needs.
    const pages = list.filter((a) => a.method === 'PAGE').map((a) => a.path);
    if (pages.length) {
      const facts = { keys: role!.keys, codes: new Set([...role!.codes, ...grant]), rules: next };
      const isOpen = (p: string) => { const a = byKey.get('PAGE ' + p); return !a || roleMay(a.key, a, facts); };
      // Blocked on purpose while its page was open: allowing the page again must not bring it back.
      const keptBlock = (a: Action) => data!.rules[a.key] === 'block' && a.usedBy.some((p) => pages.includes(p) && data!.rules['PAGE ' + p] !== 'block');
      const theirs = data!.actions.filter((a) => a.usedBy.some((p) => pages.includes(p)) && (on ? !keptBlock(a) : !a.elsewhere && !a.usedBy.some(isOpen)));
      next = set(theirs, on, next);
    }
    setDraft(next);
  }
  async function save() {
    setSaving(true); setFailed(null);
    try {
      await apiFetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules, grant }), successMessage: t('roleAccess.saved') });
      await mutate(); setDraft(null); setGrant([]);
    } catch (e: any) { setFailed(e?.message || t('roleAccess.saveFailed')); }
    finally { setSaving(false); }
  }

  const area = (k: string) => (['learners', 'staff', 'roles', 'messages', 'settings', 'other'].includes(k) ? t(`roleAccess.area.${k}`) : t(`staffPages.modules.m.${k}.label`));
  const verb = (m: string) => m === 'PAGE' ? t('roleAccess.kind.page') : m === 'GET' ? t('roleAccess.kind.view') : m === 'POST' ? t('roleAccess.kind.add') : m === 'DELETE' ? t('roleAccess.kind.delete') : t('roleAccess.kind.change');
  const why = (a: Action, s: State) =>
    s === 'kept' ? (a.only!.length ? t('roleAccess.why.kept', { roles: a.only!.map((r) => roleLabel(t, lang, r)).join(', ') }) : t('roleAccess.why.superOnly'))
      : s === 'open' && a.codes && !a.codes.length ? t('roleAccess.why.own')
        : s === 'open' && a.method !== 'PAGE' && !a.codes && !a.only ? t('roleAccess.why.everyone') : null;
  const field = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-white';
  const expanded = (k: string) => open.has(k) || !!find.trim() || !!page;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 pb-28 md:p-6 md:pb-28">
      <div>
        <Link href="/admin/roles" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:underline"><ArrowLeft className="h-4 w-4 rtl:-scale-x-100" />{t('roleAccess.back')}</Link>
        <h1 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">{t('roleAccess.title', { role: roleLabel(t, lang, role.name) })}</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{role.isSuper ? t('roleAccess.super') : data.canEdit ? t('roleAccess.intro') : t('roleAccess.readOnly')}</p>
      </div>

      {!role.isSuper && data.others.length > 0 && (
        <div className="flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            <p>{t('roleAccess.others')}</p>
            <ul className="mt-1 text-xs">{data.others.slice(0, 8).map((o, i) => <li key={i}>{o.name}: {o.roles.split(',').map((r) => roleLabel(t, lang, r)).join(', ')}</li>)}</ul>
            {data.others.length > 8 && <p className="text-xs">{t('roleAccess.more', { n: data.others.length - 8 })}</p>}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
          <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={t('roleAccess.find')} aria-label={t('roleAccess.find')} className={`${field} w-full ps-9`} />
        </label>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('roleAccess.kindLabel')} className={field}>
          <option value="">{t('roleAccess.kind.all')}</option><option value="PAGE">{t('roleAccess.kind.pages')}</option><option value="GET">{t('roleAccess.kind.views')}</option>
          <option value="CHANGE">{t('roleAccess.kind.changes')}</option><option value="DELETE">{t('roleAccess.kind.deletes')}</option>
        </select>
        <select value={show} onChange={(e) => setShow(e.target.value)} aria-label={t('roleAccess.showLabel')} className={field}>
          <option value="">{t('roleAccess.show.all')}</option><option value="open">{t('roleAccess.show.open')}</option><option value="closed">{t('roleAccess.show.closed')}</option>
          <option value="unchecked">{t('roleAccess.show.unchecked')}</option>
        </select>
      </div>

      {page && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-900 dark:bg-indigo-900/30 dark:text-indigo-200">
          <span>{rich('roleAccess.onPage', { page: <code dir="ltr">{page.slice(5)}</code> })}</span>
          <button onClick={() => setPage(null)} className="font-semibold underline">{t('roleAccess.showAll')}</button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
        <span>{t('roleAccess.count', { open: visible.filter((a) => states.get(a.key) === 'open').length, total: visible.length })}</span>
        {data.canEdit && visible.length > 0 && (find.trim() || kind || show || page) && <>
          <button onClick={() => setDraft(set(visible, false))} className="font-semibold text-red-600 hover:underline dark:text-red-400">{t('roleAccess.blockShown')}</button>
          <button onClick={() => setDraft(set(visible, true))} className="font-semibold text-indigo-600 hover:underline dark:text-indigo-400">{t('roleAccess.allowShown')}</button>
        </>}
      </div>

      {!groups.length && <p className="py-10 text-center text-sm text-slate-500">{t('roleAccess.none')}</p>}
      {groups.map(([k, list]) => {
        const on = list.filter((a) => states.get(a.key) === 'open').length, isOpen = expanded(k);
        return (
          <section key={k} className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <button aria-expanded={isOpen} onClick={() => setOpen((p) => { const n = new Set(p); if (!n.delete(k)) n.add(k); return n; })} className="flex items-center gap-2 text-start">
                <ChevronRight className={`h-4 w-4 text-slate-400 transition-transform ${isOpen ? 'rotate-90' : 'rtl:-scale-x-100'}`} />
                <span className="font-semibold text-slate-900 dark:text-white">{area(k)}</span>
                <span className="text-xs text-slate-500">{t('roleAccess.count', { open: on, total: list.length })}</span>
                {data.off.includes(k) && <span className="text-xs text-red-600 dark:text-red-400">{t('roleAccess.offSchool')}</span>}
              </button>
              {data.canEdit && <span className="flex gap-3 text-xs">
                <button onClick={() => toggle(list, false)} className="text-red-600 hover:underline dark:text-red-400">{t('roleAccess.blockAll')}</button>
                <button onClick={() => toggle(list, true)} className="text-indigo-600 hover:underline dark:text-indigo-400">{t('roleAccess.allowAll')}</button>
              </span>}
            </div>
            {isOpen && <ul className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {list.map((a) => {
                const s = states.get(a.key)!, note = why(a, s), uses = a.method === 'PAGE' ? data.actions.filter((x) => x.usedBy.includes(a.path)).length : 0;
                return (
                  <li key={a.key} className="flex items-start justify-between gap-3 px-4 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm text-slate-900 dark:text-white"><span className={`me-2 text-xs font-semibold ${a.method === 'DELETE' ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>{verb(a.method)}</span>{lang === 'ar' ? null : words(a.path)}</p>
                      <code dir="ltr" className="block break-all text-start text-xs text-slate-500 dark:text-slate-400">{a.method === 'PAGE' ? '' : a.method + ' '}{a.path}</code>
                      {note && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{note}</p>}
                      {s === 'needs' && <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        {t('roleAccess.why.needs')}
                        <ul>{a.codes!.filter((c) => c[0] !== '@').map((c) => {
                          const also = data.actions.filter((x) => x.key !== a.key && x.codes?.includes(c) && states.get(x.key) === 'needs').length;
                          return <li key={c} className="mt-0.5 flex flex-wrap items-center gap-x-2">
                            <span>{lang === 'ar' ? <code dir="ltr">{c}</code> : data.about[c] ?? c}</span>
                            {data.canEdit && <button onClick={() => setGrant((g) => [...g, c])} className="font-semibold text-indigo-600 underline dark:text-indigo-400">{t('roleAccess.give')}</button>}
                            {also > 0 && <span className="text-slate-500">{t('roleAccess.alsoOpens', { n: also })}</span>}
                          </li>;
                        })}</ul>
                      </div>}
                      {uses > 0 && page !== a.key && <button onClick={() => { setPage(a.key); setFind(''); setKind(''); setShow(''); }} className="mt-0.5 text-xs text-indigo-600 hover:underline dark:text-indigo-400">{t('roleAccess.itsActions', { n: uses })}</button>}
                    </div>
                    <button role="switch" aria-checked={s === 'open'} aria-label={`${verb(a.method)} ${a.path}`} disabled={!data.canEdit || s === 'needs'} onClick={() => toggle([a], s !== 'open')}
                      className="flex flex-shrink-0 items-center gap-2 text-xs font-semibold disabled:cursor-default disabled:opacity-60">
                      <span className={s === 'open' ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'}>{s === 'open' ? t('roleAccess.allowed') : t('roleAccess.blocked')}</span>
                      <span className={`flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ${s === 'open' ? 'justify-end bg-emerald-600' : 'justify-start bg-slate-300 dark:bg-slate-600'}`}><span className="h-4 w-4 rounded-full bg-white shadow" /></span>
                    </button>
                  </li>
                );
              })}
            </ul>}
          </section>
        );
      })}

      {(changes > 0 || failed) && (
        <div className="fixed inset-x-0 bottom-16 z-40 lg:bottom-0 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-end gap-3">
            {failed && <span className="me-auto text-sm text-red-600">{failed}</span>}
            <span className="text-sm text-slate-600 dark:text-slate-300">{t('roleAccess.unsaved', { n: changes })}</span>
            <button onClick={() => { setDraft(null); setGrant([]); setFailed(null); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm dark:border-slate-600 dark:text-white">{t('roleAccess.undo')}</button>
            <button onClick={save} disabled={saving || !changes} className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">{saving ? t('roleAccess.saving') : t('roleAccess.save')}</button>
          </div>
        </div>
      )}
    </div>
  );
}

const Box = ({ children }: { children: React.ReactNode }) => <div className="flex min-h-[40vh] items-center justify-center p-6">{children}</div>;

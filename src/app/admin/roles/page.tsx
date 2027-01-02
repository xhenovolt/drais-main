'use client';
/**
 * /admin/roles — Roles list + Permission matrix + Staff assignment
 */
import Link from 'next/link';
import React, { useEffect, useState, useCallback } from 'react';
import {
  Shield, Plus, RefreshCw, ChevronRight, Users as UsersIcon,
  Key, X, CheckSquare, Square, Loader2, Pencil, Trash2,
  ArrowLeft,
} from 'lucide-react';

import { showToast, confirmAction, uiIsArabic, isEnglishText } from '@/lib/toast';
import { roleLabel } from '@/lib/i18n/roles';
import { apiFetch } from '@/lib/apiClient';
import { useI18n } from '@/components/i18n/I18nProvider';
import { useAuth } from '@/contexts/AuthContext';

interface Role {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  is_system_role: boolean | number;
  is_super_admin?: boolean | number;
  is_active?: boolean | number;
  user_count: number;
  permission_count: number;
}

function isSuperAdminRole(r: { slug?: string; is_super_admin?: boolean | number } | null | undefined): boolean {
  if (!r) return false;
  if (r.is_super_admin === true || r.is_super_admin === 1) return true;
  const slug = (r.slug ?? '').toLowerCase();
  return slug === 'super_admin' || slug === 'superadmin';
}

const isOff = (r: { is_active?: boolean | number }) => r.is_active != null && Number(r.is_active) !== 1;

interface Permission {
  id: number;
  code: string;
  name: string;
  description?: string;
  module: string;
  resource: string;
  action: string;
}

interface RoleDetail extends Role {
  permissions: Permission[];
  staff: { user_id: number; staff_name: string; email?: string }[];
  users?: { id: number; name: string; email?: string }[];
}

const MODULE_COLORS: Record<string, string> = {
  staff:       'bg-blue-50   text-blue-700   dark:bg-blue-900/30   dark:text-blue-300',
  departments: 'bg-violet-50 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300',
  roles:       'bg-indigo-50 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300',
  audit:       'bg-orange-50 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  sessions:    'bg-teal-50   text-teal-700   dark:bg-teal-900/30   dark:text-teal-300',
  students:    'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  academics:   'bg-amber-50  text-amber-700  dark:bg-amber-900/30  dark:text-amber-300',
  finance:     'bg-pink-50   text-pink-700   dark:bg-pink-900/30   dark:text-pink-300',
};

export default function AdminRolesPage() {
  const { t, rich, lang, digits } = useI18n();
  const canEdit = !!useAuth()?.user?.isSuperAdmin; // the server refuses everyone else too
  const modName = (m: string) => t(`staffPages.roles.mod.${m}`, m);
  const [roles,    setRoles]    = useState<Role[]>([]);
  const [allPerms, setAllPerms] = useState<Record<string, Permission[]>>({});
  /** Module → Resource → Permission[] grouping from the new catalog API. */
  const [groupedPerms, setGroupedPerms] = useState<Record<string, Record<string, Permission[]>>>({});
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState<string | null>(null);
  const [selected, setSelected] = useState<RoleDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState(false);
  const [savingPerms, setSavingPerms] = useState(false);
  const [pendingPerms, setPendingPerms] = useState<Set<number>>(new Set());
  const [permsDirty, setPermsDirty] = useState(false);
  /** Free-text filter applied to permission code / name / description. */
  const [permFilter, setPermFilter] = useState('');
  /** Collapsed module ids so admins can focus on one area. */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [syncing, setSyncing] = useState(false);

  const loadRoles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [rData, pData] = await Promise.all([
        apiFetch<{ data: Role[] }>('/api/admin/roles', { silent: true }),
        apiFetch<{ data: Record<string, Permission[]>; grouped: Record<string, Record<string, Permission[]>> }>(
          '/api/admin/permissions',
          { silent: true },
        ),
      ]);
      setRoles(rData.data ?? []);
      setAllPerms(pData.data ?? {});
      setGroupedPerms(pData.grouped ?? {});
    } catch (e: any) { setError((e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : t('staffPages.roles.loadFailed', "Could not load roles."))); }
    finally { setLoading(false); }
  }, []);

  /** Trigger the RBAC catalog sync engine (super-admin or roles.permission.sync). */
  const runSync = useCallback(async () => {
    setSyncing(true);
    try {
      const r = await apiFetch<{ summary: { inserted: number; updated: number; orphaned: number; activated: number } }>(
        '/api/admin/permissions/sync',
        { method: 'POST', silent: true },
      );
      showToast('success', t('staffPages.roles.syncDone', { inserted: r.summary.inserted, updated: r.summary.updated, orphaned: r.summary.orphaned }));
      await loadRoles();
    } catch (e: any) {
      showToast('error', (e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : t('staffPages.roles.syncFailed', "Sync failed")));
    } finally {
      setSyncing(false);
    }
  }, [loadRoles, t]);

  useEffect(() => { loadRoles(); }, [loadRoles]);

  async function selectRole(role: Role) {
    setLoadingDetail(true);
    setPermsDirty(false);
    try {
      const data = await apiFetch<{ data: RoleDetail }>(`/api/admin/roles/${role.id}`, { silent: true });
      setSelected(data.data);
      // For super-admin, surface every catalog permission as "granted"
      // even when role_permissions is empty — the auth layer bypasses
      // explicit grants, so the UI shows the effective state.
      if (isSuperAdminRole(data.data)) {
        const everyId = new Set<number>();
        for (const list of Object.values(allPerms)) {
          for (const p of list) everyId.add(p.id);
        }
        setPendingPerms(everyId);
      } else {
        setPendingPerms(new Set((data.data.permissions ?? []).map((p: Permission) => p.id)));
      }
    } catch (e: any) { setError((e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : t('staffPages.roles.errorLoading', "Error loading role"))); }
    finally { setLoadingDetail(false); }
  }

  // Editable means: not the super-admin role. Other system roles
  // (admin, staff, etc.) are now editable — the previous blanket
  // is_system_role lock made every checkbox a no-op.
  function isReadOnly(role: typeof selected): boolean {
    return !canEdit || isSuperAdminRole(role);
  }

  function togglePerm(permId: number) {
    if (isReadOnly(selected)) return;
    setPendingPerms(prev => {
      const next = new Set(prev);
      if (next.has(permId)) { next.delete(permId); } else { next.add(permId); }
      return next;
    });
    setPermsDirty(true);
  }

  async function savePermissions() {
    if (!selected) return;
    setSavingPerms(true);
    try {
      await apiFetch(`/api/admin/roles/${selected.id}?action=set_permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permission_ids: Array.from(pendingPerms) }),
        successMessage: t('staffPages.roles.permsSaved', "Permissions saved"),
      });
      setPermsDirty(false);
      loadRoles();
    } catch (e: any) { setError((e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : t('staffPages.roles.saveFailed', "Could not save permissions."))); }
    finally { setSavingPerms(false); }
  }

  async function deleteRole(role: Role) {
    if (!await confirmAction(t('staffPages.roles.confirmDelete', { name: roleLabel(t, lang, role.name) }), t('staffPages.roles.cannotUndo', "This cannot be undone."), t('staffPages.roles.delete', "Delete"))) return;
    try {
      await apiFetch(`/api/admin/roles/${role.id}`, {
        method: 'DELETE',
        successMessage: t('staffPages.roles.deleted', "Role deleted"),
      });
      if (selected?.id === role.id) setSelected(null);
      loadRoles();
    } catch (e: any) { showToast('error', (e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : t('staffPages.roles.deleteFailed', "Delete failed"))); }
  }

  const modules = Object.keys(allPerms);

  return (
    <div className="flex h-full min-h-screen gap-0">
      {/* Left: Role list — full-width on mobile, sidebar on md+ */}
      <div className={`w-full md:w-72 flex-shrink-0 border-e border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 flex flex-col ${selected ? 'hidden md:flex' : 'flex'}`}>
        <div className="px-4 py-4 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-indigo-500" />
            <span className="font-semibold text-sm text-slate-800 dark:text-white">{t('staffPages.roles.roles', "Roles")}</span>
          </div>
          <div className="flex items-center gap-1">
            <button onClick={loadRoles} title={t('staffPages.roles.refresh', "Refresh")} aria-label={t('staffPages.roles.refresh', "Refresh")}
              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-colors">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {canEdit && <button onClick={() => setShowCreate(true)} title={t('staffPages.roles.newRole', "New role")} aria-label={t('staffPages.roles.newRole', "New role")}
              className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-colors">
              <Plus className="w-3.5 h-3.5" />
            </button>}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {loading ? (
            Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="mx-3 my-1 h-12 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
            ))
          ) : roles.map(role => (
            <button key={role.id}
              onClick={() => selectRole(role)}
              className={`w-full text-start px-4 py-3 hover:bg-white dark:hover:bg-slate-800 transition-colors group ${selected?.id === role.id ? 'bg-white dark:bg-slate-800 border-e-2 border-indigo-500' : ''}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-slate-800 dark:text-white">{roleLabel(t, lang, role.name)}{isOff(role) && <span className="ms-2 text-xs font-normal text-red-600 dark:text-red-400">{t('roleAccess.off')}</span>}</span>
                {role.is_system_role ? (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400">{t('staffPages.roles.system', "system")}</span>
                ) : canEdit && !isSuperAdminRole(role) && (
                  <button aria-label={t('staffPages.roles.delete', "Delete")} onClick={e => { e.stopPropagation(); deleteRole(role); }}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-red-50 dark:hover:bg-red-900/20 text-red-400 transition-all">
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 mt-0.5 text-xs text-slate-400">
                <span className="flex items-center gap-1" title={t('staffPages.roles.permsGranted', "Permissions granted")}>
                  <Key className="w-3 h-3" />
                  {isSuperAdminRole(role) ? t('staffPages.roles.all', "all") : digits(role.permission_count)}
                </span>
                <span className="flex items-center gap-1"><UsersIcon className="w-3 h-3" />{digits(role.user_count)}</span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Right: Permission matrix — full-width on mobile, flex-1 on md+ */}
      <div className={`flex-1 overflow-y-auto p-4 md:p-6 ${selected ? 'block' : 'hidden md:block'}`}>
        {!selected ? (
          <div className="flex items-center justify-center h-full text-slate-400">
            <div className="text-center">
              <Shield className="w-12 h-12 mx-auto mb-3 opacity-30" />
              <p>{t('staffPages.roles.selectRole', "Select a role to manage permissions")}</p>
            </div>
          </div>
        ) : loadingDetail ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Role header */}
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setSelected(null)} aria-label={t('staffPages.roles.back', "Back")}
                    className="md:hidden p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-500 transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4 rtl:-scale-x-100" />
                  </button>
                  <h2 className="text-xl font-bold text-slate-800 dark:text-white">{roleLabel(t, lang, selected.name)}</h2>
                  {isSuperAdminRole(selected) ? (
                    <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">{t('staffPages.roles.superFull', "Super Admin · Full Access")}</span>
                  ) : selected.is_system_role ? (
                    <span className="px-2 py-0.5 rounded-full text-xs bg-indigo-100 text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400">{t('staffPages.roles.systemRole', "System Role")}</span>
                  ) : null}
                </div>
                {selected.description && !(lang === 'ar' && isEnglishText(selected.description)) && <p className="text-sm text-slate-500 mt-0.5">{selected.description}</p>}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
              {!isReadOnly(selected) && (
                <button onClick={() => setEditing(true)} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"><Pencil className="h-4 w-4" />{t('roleAccess.edit')}</button>
              )}
              {!isReadOnly(selected) && (
                <Link href={`/admin/roles/${selected.id}`} className="rounded-lg border border-indigo-300 px-4 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-900/20">{t('roleAccess.manage')}</Link>
              )}
              {!isReadOnly(selected) && permsDirty && (
                <button onClick={savePermissions} disabled={savingPerms}
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-50">
                  {savingPerms ? <Loader2 className="w-4 h-4 animate-spin" /> : <Key className="w-4 h-4" />}
                  {t('staffPages.roles.savePerms', "Save Permissions")}
                </button>
              )}
              </div>
            </div>

            {isSuperAdminRole(selected) && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-4 text-sm">
                <p className="font-semibold text-amber-700 dark:text-amber-300">{t('staffPages.roles.superImplicit', "Super Admin has implicit full access.")}</p>
                <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                  {rich('staffPages.roles.superHelp', { flag: <code className="font-mono">is_super_admin</code> })}
                </p>
              </div>
            )}

            {error && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 text-sm">{error}</div>}

            <RolePeople role={selected} canEdit={canEdit} onChanged={() => { selectRole(selected); loadRoles(); }} />

            {/* Permission toolbar — search + sync (admin/super-admin only) */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={permFilter}
                onChange={e => setPermFilter(e.target.value)}
                placeholder={t('staffPages.roles.searchPh', "Search permissions (code, name, description)…")}
                className="flex-1 min-w-[16rem] px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {canEdit && <button
                onClick={runSync}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs rounded-lg border border-indigo-300 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 disabled:opacity-50"
                title={t('staffPages.roles.syncTitle', "Reconcile the permissions table with the code catalog")}
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {t('staffPages.roles.syncCatalog', "Sync catalog")}
              </button>}
              <span className="text-xs text-slate-400">
                {t('staffPages.roles.grantedTotal', { granted: pendingPerms.size, total: Object.values(allPerms).reduce((n, arr) => n + arr.length, 0) })}
              </span>
            </div>

            {/* Permission tree: module → resource → action grid */}
            {modules.length === 0 ? (
              <p className="text-slate-400">{t('staffPages.roles.noPerms', "No permissions defined.")}</p>
            ) : modules.map(mod => {
              const resources = groupedPerms[mod] ?? {};
              const allModPerms = allPerms[mod] ?? [];
              const filterLower = permFilter.trim().toLowerCase();
              const matches = (p: Permission) => !filterLower ||
                p.code.includes(filterLower) ||
                (p.name?.toLowerCase().includes(filterLower)) ||
                (p.description?.toLowerCase().includes(filterLower));
              const filteredModPerms = allModPerms.filter(matches);
              if (filterLower && filteredModPerms.length === 0) return null;

              const allChecked = allModPerms.every(p => pendingPerms.has(p.id));
              const isCollapsed = collapsed.has(mod);

              return (
                <div key={mod} className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className={`px-4 py-3 flex items-center justify-between ${MODULE_COLORS[mod] ?? 'bg-slate-50 dark:bg-slate-800'}`}>
                    <button
                      onClick={() => setCollapsed(prev => {
                        const next = new Set(prev);
                        if (next.has(mod)) next.delete(mod); else next.add(mod);
                        return next;
                      })}
                      className="flex items-center gap-2"
                    >
                      <ChevronRight className={`w-3.5 h-3.5 transition-transform ${isCollapsed ? 'rtl:-scale-x-100' : 'rotate-90'}`} />
                      <span className="font-medium text-sm capitalize">{modName(mod)}</span>
                      <span className="text-xs opacity-60">
                        <span dir="ltr">({digits(allModPerms.filter(p => pendingPerms.has(p.id)).length)}/{digits(allModPerms.length)})</span>
                      </span>
                    </button>
                    {!isReadOnly(selected) && (
                      <button
                        onClick={() => {
                          setPendingPerms(prev => {
                            const next = new Set(prev);
                            if (allChecked) allModPerms.forEach(p => next.delete(p.id));
                            else allModPerms.forEach(p => next.add(p.id));
                            return next;
                          });
                          setPermsDirty(true);
                        }}
                        className="text-xs underline-offset-1 hover:underline opacity-70"
                      >
                        {allChecked ? t('staffPages.roles.revokeAll', "Revoke all") : t('staffPages.roles.grantAll', "Grant all")}
                      </button>
                    )}
                  </div>

                  {!isCollapsed && Object.entries(resources).map(([resource, perms]) => {
                    const visiblePerms = perms.filter(matches);
                    if (filterLower && visiblePerms.length === 0) return null;
                    const resAllChecked = perms.every(p => pendingPerms.has(p.id));
                    return (
                      <div key={resource} className="border-t border-slate-100 dark:border-slate-700/40">
                        <div className="px-4 py-1.5 bg-slate-50/50 dark:bg-slate-800/30 flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-300 capitalize">
                            {resource ? (lang === 'ar' ? t(`staffPages.roles.mod.${resource}`, resource) : resource) : modName(mod)}
                          </span>
                          {!isReadOnly(selected) && perms.length > 1 && (
                            <button
                              onClick={() => {
                                setPendingPerms(prev => {
                                  const next = new Set(prev);
                                  if (resAllChecked) perms.forEach(p => next.delete(p.id));
                                  else perms.forEach(p => next.add(p.id));
                                  return next;
                                });
                                setPermsDirty(true);
                              }}
                              className="text-[10px] underline-offset-1 hover:underline opacity-60"
                            >
                              {resAllChecked ? t('staffPages.roles.clear', "clear") : t('staffPages.roles.grantAllLower', "grant all")}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-px bg-slate-100 dark:bg-slate-700/30">
                          {visiblePerms.map(p => {
                            const checked = pendingPerms.has(p.id);
                            return (
                              <button
                                key={p.id}
                                onClick={() => togglePerm(p.id)}
                                disabled={isReadOnly(selected)}
                                title={`${p.code}\n${p.description || ''}`}
                                className={`flex items-start gap-2 px-3 py-2 bg-white dark:bg-slate-800 text-start transition-colors
                                  ${checked ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400'}
                                  ${!isReadOnly(selected) ? 'hover:bg-indigo-50 dark:hover:bg-indigo-900/20 cursor-pointer' : 'cursor-default'}
                                `}
                              >
                                {checked
                                  ? <CheckSquare className="w-3.5 h-3.5 text-indigo-500 flex-shrink-0 mt-0.5" />
                                  : <Square className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                                }
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-mono font-medium truncate">{p.action}</div>
                                  {p.description && !(lang === 'ar' && isEnglishText(p.description)) && (
                                    <div className="text-[10px] opacity-60 truncate" title={p.description}>
                                      {p.description}
                                    </div>
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })}

          </div>
        )}
      </div>

      {/* Create Role Modal */}
      {showCreate && (
        <RoleModal
          onClose={() => setShowCreate(false)}
          onSaved={() => { setShowCreate(false); loadRoles(); }}
        />
      )}
      {editing && selected && (
        <RoleModal role={selected} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); selectRole(selected); loadRoles(); }} />
      )}
    </div>
  );
}

/** Who holds the role: add or remove anyone who has an account at the school. */
function RolePeople({ role, canEdit, onChanged }: { role: RoleDetail; canEdit: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const has = new Set((role.staff ?? []).map((s) => Number(s.user_id)));
  async function change(action: 'assign_staff' | 'remove_staff', userId: number) {
    setBusy(true); setErr(null);
    try {
      await apiFetch(`/api/admin/roles/${role.id}?action=${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user_id: userId }), silent: true,
      });
      showToast('success', action === 'assign_staff' ? t('roleAccess.given') : t('roleAccess.taken'));
      setPick(''); onChanged();
    } catch (e: any) { setErr(e?.message || t('roleAccess.saveFailed')); }
    finally { setBusy(false); }
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700">
      <div className="px-4 py-3 bg-slate-50 dark:bg-slate-800/60 flex items-center gap-2 rounded-t-xl">
        <UsersIcon className="w-4 h-4 text-slate-500" />
        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{t('staffPages.roles.assigned', { n: has.size })}</span>
      </div>
      <div className="p-3 space-y-3">
        {has.size > 0 ? (
          <div className="flex flex-wrap gap-2">
            {role.staff.map(su => (
              <span key={su.user_id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                {su.staff_name || su.email}
                {canEdit && (
                  <button disabled={busy} aria-label={t('roleAccess.remove', { name: su.staff_name || su.email || '' })} className="text-slate-500 hover:text-red-600 disabled:opacity-50"
                    onClick={async () => { if (await confirmAction(t('roleAccess.removeAsk', { name: su.staff_name || su.email || '' }), t('roleAccess.removeText'), t('roleAccess.removeYes'))) change('remove_staff', su.user_id); }}>
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}
          </div>
        ) : <p className="text-sm text-slate-500">{t('roleAccess.nobody')}</p>}
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <select value={pick} onChange={e => setPick(e.target.value)} aria-label={t('roleAccess.pick')} className="min-w-0 flex-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-white">
              <option value="">{t('roleAccess.pick')}</option>
              {(role.users ?? []).filter(u => !has.has(Number(u.id))).map(u => <option key={u.id} value={u.id}>{[u.name, u.email && `(${u.email})`].filter(Boolean).join(' ')}</option>)}
            </select>
            <button disabled={!pick || busy} onClick={() => change('assign_staff', Number(pick))} className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50">{t('roleAccess.giveRole')}</button>
          </div>
        )}
        {err && <p className="text-sm text-red-600">{err}</p>}
      </div>
    </div>
  );
}

/** Creates a role, or edits the one given. */
function RoleModal({ role, onClose, onSaved }: { role?: Role; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const P = 'staffPages.roles';
  const [name,  setName]  = useState(role?.name ?? '');
  const [desc,  setDesc]  = useState(role?.description ?? '');
  const [active, setActive] = useState(!role || !isOff(role));
  const [careful, setCareful] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err,   setErr]   = useState<string | null>(null);

  async function submit() {
    setSaving(true);
    setErr(null);
    try {
      await apiFetch(role ? `/api/admin/roles/${role.id}` : '/api/admin/roles', {
        method: role ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(role ? { name: name.trim(), description: desc, is_active: active ? 1 : 0 } : { name, description: desc || null, start: careful ? 'careful' : 'open' }),
        successMessage: role ? t('roleAccess.saved') : t('staffPages.roles.created', "Role created"),
      });
      onSaved();
    } catch (e: any) { setErr((e?.message && !(uiIsArabic() && isEnglishText(e.message)) ? e.message : role ? t('roleAccess.saveFailed') : t('staffPages.roles.createFailed', "Could not create the role."))); }
    finally { setSaving(false); }
  }

  return (
    <div className="modal-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="modal-panel w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 shadow-2xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-slate-800 dark:text-white">{role ? t('roleAccess.edit') : `${t('actions.create')} — ${t('identity.role')}`}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"><X className="w-4 h-4" /></button>
        </div>
        {err && <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 text-sm">{err}</div>}
        <div className="space-y-3">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('staffPages.roles.roleName', "Role Name")} <span className="text-red-500">*</span></label>
            <input value={name} onChange={e => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">{t('staffPages.roles.description', "Description")}</label>
            <textarea rows={2} value={desc} onChange={e => setDesc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none" />
          </div>
          {!role && (
            <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={careful} onChange={e => setCareful(e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
              <span>{t('roleAccess.careful')}<span className="block text-xs text-slate-500 dark:text-slate-400">{t('roleAccess.carefulHelp')}</span></span>
            </label>
          )}
          {role && (
            <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="mt-0.5 h-4 w-4 accent-indigo-600" />
              <span>{t('roleAccess.active')}<span className="block text-xs text-slate-500 dark:text-slate-400">{t('roleAccess.activeHelp')}</span></span>
            </label>
          )}
        </div>
        <div className="flex gap-3 pt-2">
          <button onClick={onClose} className="flex-1 px-4 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">{t('staffPages.roles.cancel', "Cancel")}</button>
          <button onClick={submit} disabled={saving || !name.trim()}
            className="flex-1 px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-50">
            {role ? (saving ? t('roleAccess.saving') : t('roleAccess.save')) : saving ? t('staffPages.roles.creating', "Creating…") : t('staffPages.roles.createRole', "Create Role")}
          </button>
        </div>
      </div>
    </div>
  );
}

'use client';
import React from 'react';
import useSWR from 'swr';
import { Boxes, Loader2, BookOpen, Coins, Wrench, BarChart3, Star, Lock, AlertCircle } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

const fetcher = (u: string) => fetch(u).then(r => r.json());

type Category = 'core' | 'academics' | 'finance' | 'operations' | 'analytics' | 'spiritual';

interface ModuleDescriptor {
  code:        string;
  label:       string;
  description: string;
  category:    Category;
}
interface ModuleRow {
  code:       string;
  isEnabled:  boolean;
  enabledAt:  string | null;
  expiresAt:  string | null;
}
interface ApiResponse {
  success: boolean;
  schoolId: number;
  catalog:  ModuleDescriptor[];
  modules:  ModuleRow[];
}

const CATEGORY_META: Record<Category, { label: string; icon: React.ElementType; color: string }> = {
  core:       { label: 'Core',       icon: Lock,       color: 'slate'   },
  academics:  { label: 'Academics',  icon: BookOpen,   color: 'indigo'  },
  finance:    { label: 'Finance',    icon: Coins,      color: 'emerald' },
  operations: { label: 'Operations', icon: Wrench,     color: 'sky'     },
  analytics:  { label: 'Analytics',  icon: BarChart3,  color: 'violet'  },
  spiritual:  { label: 'Spiritual',  icon: Star,       color: 'amber'   },
};

export default function ModulesAdminPage() {
  const { t, formatDate } = useI18n();
  const modLabel = (d: ModuleDescriptor) => t(`staffPages.modules.m.${d.code}.label`, d.label);
  const { data, isLoading } = useSWR<ApiResponse>('/api/admin/school-modules', fetcher);

  const catalog = Array.isArray(data?.catalog) ? data!.catalog : [];
  const modules = Array.isArray(data?.modules) ? data!.modules : [];
  const byCode = new Map(modules.map(m => [m.code, m]));

  // Group by category
  const grouped = catalog.reduce((acc, d) => {
    if (!acc[d.category]) acc[d.category] = [];
    acc[d.category].push(d);
    return acc;
  }, {} as Record<Category, ModuleDescriptor[]>);

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div className="flex items-center gap-3">
        <Boxes className="w-6 h-6 text-indigo-500" />
        <div>
          <h1 className="text-xl font-bold text-slate-800 dark:text-white">{t('nav.admin.schoolModules')}</h1>
          <p className="text-xs text-slate-400">{t('staffPages.modules.subtitle')}</p>
        </div>
      </div>

      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 flex items-start gap-2">
        <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
        <p className="text-xs text-amber-700 dark:text-amber-300">
          {t('staffPages.modules.warning')}
        </p>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-indigo-500" /></div>
      ) : (
        Object.entries(grouped).map(([cat, mods]) => {
          const meta = CATEGORY_META[cat as Category];
          const Icon = meta.icon;
          return (
            <section key={cat} className="space-y-3">
              <div className="flex items-center gap-2">
                <Icon className="w-4 h-4 text-slate-500" />
                <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t(`staffPages.modules.cat.${cat}`, meta.label)}</h2>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {mods.map(d => {
                  const row = byCode.get(d.code);
                  const enabled = row?.isEnabled ?? false;
                  return (
                    <div key={d.code}
                      className={`p-4 rounded-2xl border transition ${
                        enabled
                          ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-900/10'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                      }`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-slate-800 dark:text-white">{modLabel(d)}</p>
                          <p className="text-xs text-slate-500 mt-1 line-clamp-2">{t(`staffPages.modules.m.${d.code}.desc`, d.description)}</p>
                          <p dir="ltr" className="text-[10px] font-mono text-slate-400 mt-2 text-start rtl:text-end">{d.code}</p>
                        </div>
                        <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${enabled ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'}`}>
                          {enabled ? t('staffPages.modules.on') : t('staffPages.modules.off')}
                        </span>
                      </div>
                      {row?.expiresAt && (
                        <p className="text-[10px] text-slate-400 mt-2">
                          {t('staffPages.modules.expires', { date: formatDate(row.expiresAt, 'medium') })}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

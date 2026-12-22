'use client';

/** Where the middleware sends someone who opens a page their school's subscription, or their own role, does not include. */
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Lock } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { isModuleCode } from '@/lib/school-modules-codes';

export default function FeatureBlockedPage() {
  const { t } = useI18n();
  const [feature, setFeature] = useState<string | null>(null);
  const [byRole, setByRole] = useState(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), f = q.get('feature');
    setFeature(isModuleCode(f) ? f : null);
    setByRole(q.get('why') === 'role');
  }, []);
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <Lock className="mx-auto mb-4 h-10 w-10 text-slate-400" />
      <h1 className="text-xl font-bold text-slate-900 dark:text-white">{byRole ? t('featureBlocked.titleRole') : feature ? t('featureBlocked.titleFeature', { feature: t(`staffPages.modules.m.${feature}.label`) }) : t('featureBlocked.title')}</h1>
      <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{t(byRole ? 'featureBlocked.textRole' : 'featureBlocked.text')}</p>
      <Link href="/dashboard" className="mt-6 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">{t('featureBlocked.back')}</Link>
    </div>
  );
}

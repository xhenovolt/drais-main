'use client';

import { CreditCard } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { SubscriptionPanel } from '@/components/subscription/SubscriptionPanel';

export default function SubscriptionPage() {
  const { t } = useI18n();
  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <h1 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2"><CreditCard className="w-6 h-6 text-indigo-600 dark:text-indigo-400" /> {t('subscriptionPage.title')}</h1>
      <SubscriptionPanel />
    </div>
  );
}

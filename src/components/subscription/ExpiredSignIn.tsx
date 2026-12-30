'use client';

/** On the login screen, after an expired school signed in: renew here, or go in to look at the records. */
import { useState } from 'react';
import { useI18n } from '@/components/i18n/I18nProvider';
import { SubscriptionPanel } from './SubscriptionPanel';

export function ExpiredSignIn() {
  const { t } = useI18n();
  const [renewed, setRenewed] = useState(false);
  // A full load, so the whole app starts with the session that login just created.
  const enter = () => window.location.assign('/dashboard');
  const signOut = async () => { await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined); window.location.assign('/login'); };
  return (
    <div className="space-y-5 text-start">
      <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t(renewed ? 'subscriptionPage.welcomeBack' : 'subscriptionPage.renewToContinue')}</h1>
      <SubscriptionPanel compact onRenewed={() => setRenewed(true)} />
      <div className="flex flex-wrap gap-3">
        <button onClick={enter} className={`px-4 py-2 rounded-lg text-sm font-medium ${renewed ? 'bg-indigo-600 hover:bg-indigo-700 text-white' : 'border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100'}`}>{t(renewed ? 'subscriptionPage.open' : 'subscriptionPage.lookOnly')}</button>
        <button onClick={signOut} className="px-4 py-2 text-sm text-gray-600 dark:text-gray-300 underline">{t('subscriptionPage.signOut')}</button>
      </div>
    </div>
  );
}

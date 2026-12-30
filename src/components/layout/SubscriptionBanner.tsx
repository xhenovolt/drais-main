'use client';

/**
 * Subscription warning across the app: ending within 14 days (can be closed), in the grace period, or expired (both stay).
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertTriangle, X } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

interface Info { state?: 'active' | 'grace' | 'expired'; graceDaysLeft?: number | null; expiringSoon?: boolean; daysUntilExpiry?: number | null }

export function SubscriptionBanner() {
  const { t, lang, formatNumber } = useI18n();
  const pathname = usePathname();
  const [info, setInfo] = useState<Info | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const load = () => fetch('/api/auth/me', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setInfo(d?.user?.subscription ?? null))
      .catch(() => {});
    void load();
    window.addEventListener('drais-subscription', load);
    return () => window.removeEventListener('drais-subscription', load);
  }, []);

  const soon = info?.state === 'active' && info.expiringSoon;
  if (!info || (!soon && info.state !== 'grace' && info.state !== 'expired') || (soon && dismissed)) return null;
  const n = (v: number) => (lang === 'ar' ? formatNumber(v) : String(v));
  const text = info.state === 'expired' ? t('subscriptionPage.banner.expired')
    : info.state === 'grace' ? t('subscriptionPage.banner.grace', { n: n(info.graceDaysLeft ?? 0) })
    : info.daysUntilExpiry === 0 ? t('subscriptionPage.banner.today') : t('subscriptionPage.banner.soon', { n: n(info.daysUntilExpiry ?? 0) });

  return (
    <div role="status" className={`${info.state === 'expired' ? 'bg-red-700' : 'bg-amber-700'} text-white px-4 py-2 flex items-center gap-3 text-sm print:hidden`}>
      <AlertTriangle className="w-4 h-4 flex-shrink-0" />
      <span className="flex-1">{text}</span>
      {pathname !== '/subscription' && <Link href="/subscription" className="shrink-0 rounded-lg bg-white text-gray-900 px-3 py-1 font-medium">{t('subscriptionPage.banner.renew')}</Link>}
      {soon && <button onClick={() => setDismissed(true)} className="p-1 hover:bg-black/20 rounded" aria-label={t('subscriptionPage.banner.close')}><X className="w-4 h-4" /></button>}
    </div>
  );
}

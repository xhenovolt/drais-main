'use client';

/** Mobile money or card. Shown only where cards are switched on; without it, everything is mobile money. */
import React from 'react';
import { CreditCard, Smartphone } from 'lucide-react';
import { useI18n } from '@/components/i18n/I18nProvider';

export type Method = 'mobile_money' | 'card';

export function PayMethod({ value, onChange, disabled }: { value: Method; onChange: (m: Method) => void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <fieldset disabled={disabled} className="text-sm">
      <legend className="font-medium mb-1">{t('payMethod.how')}</legend>
      <div className="grid grid-cols-2 gap-2">
        {([['mobile_money', Smartphone], ['card', CreditCard]] as const).map(([m, Icon]) => (
          <label key={m} className={`flex items-center justify-center gap-2 rounded-lg border p-2.5 cursor-pointer focus-within:ring-2 focus-within:ring-indigo-500 ${m === value ? 'border-indigo-600 ring-1 ring-indigo-600' : 'border-gray-300 dark:border-gray-600'}`}>
            <input type="radio" className="sr-only" checked={m === value} onChange={() => onChange(m)} /><Icon className="w-4 h-4" /> {t(`payMethod.${m}`)}
          </label>
        ))}
      </div>
      {value === 'card' && <p className="text-xs text-gray-600 dark:text-gray-300 mt-2">{t('payMethod.cardHelp')}</p>}
    </fieldset>
  );
}

/** Leave for the card page. Only an address the server got from MarzPay is ever passed here. */
export const goToCardPage = (payUrl: string) => window.location.assign(payUrl);

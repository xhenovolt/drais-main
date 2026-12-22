'use client';
import { useI18n } from '@/components/i18n/I18nProvider';
import type { PublicHolidayKey } from '@/lib/attendance/insights/public-holidays';

/** A built-in public holiday's name in the user's language; the school's own wording for anything else. */
export function usePublicHolidayName() {
  const { t } = useI18n();
  const names: Record<PublicHolidayKey, string> = {
    newYear: t('publicHolidays.newYear'),
    liberation: t('publicHolidays.liberation'),
    luwum: t('publicHolidays.luwum'),
    women: t('publicHolidays.women'),
    goodFriday: t('publicHolidays.goodFriday'),
    easterMonday: t('publicHolidays.easterMonday'),
    labour: t('publicHolidays.labour'),
    martyrs: t('publicHolidays.martyrs'),
    heroes: t('publicHolidays.heroes'),
    independence: t('publicHolidays.independence'),
    christmas: t('publicHolidays.christmas'),
    boxing: t('publicHolidays.boxing'),
    eidFitr: t('publicHolidays.eidFitr'),
    eidAdha: t('publicHolidays.eidAdha'),
  };
  return (key: PublicHolidayKey | null | undefined, name: string | null): string => (key ? names[key] : name ?? '');
}

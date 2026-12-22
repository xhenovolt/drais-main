import { useI18n } from '@/components/i18n/I18nProvider';
import type { ListName, OpeningForecast, Reason } from '@/lib/attendance/insights/predictions';

/** Turns prediction reasons into plain sentences in the reader's language. */
export function usePredictionText() {
  const { t, formatDate, formatNumber, formatPercent } = useI18n();
  const n = (x: number | undefined | null) => formatNumber(x ?? 0), pct = (x: number | undefined) => formatPercent(x ?? 0, false, 1);
  const one = (kind: ListName, r: Reason, target: string): string => {
    switch (r.code) {
      case 'weekday': return t(`predictions.why_${kind}_weekday`, { a: n(r.a), b: n(r.b), day: formatDate(new Date(`${target}T12:00:00`), { weekday: 'long' }) });
      case 'recent': return t(`predictions.why_${kind}_recent`, { a: n(r.a), b: n(r.b) });
      case 'streak': return t('predictions.why_streak', { a: n(r.a) });
      case 'trendUp': return t('predictions.why_up', { a: pct(r.a), b: pct(r.b) });
      case 'trendDown': return t('predictions.why_down', { a: pct(r.a), b: pct(r.b) });
      default: return t('predictions.why_low', { a: pct(r.a), b: n(r.b) });
    }
  };
  return {
    /** target: the day the estimate is for, YYYY-MM-DD */
    reasons: (kind: ListName, list: Reason[], target: string) => list.map((r) => one(kind, r, target)).join(' '),
    opening: (o: OpeningForecast) => (o.when === 'notEnough' ? t('predictions.openingFew', { n: n(o.of) })
      : [t('predictions.openingCame', { a: n(o.onTime), b: n(o.of) }), o.delay ? t('predictions.openingDelay', { n: n(o.delay) }) : ''].filter(Boolean).join(' ')),
  };
}

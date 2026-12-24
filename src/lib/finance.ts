import type { PayoutSource, PayoutTotals } from '@/lib/api';
import type { FinanceStrings } from '@/lib/i18n/finance-strings';
import { dateLocale } from '@/lib/calendar-visuals';
import { colors } from '@/theme';

type Lang = 'EN' | 'FR' | 'AR';

/** Whole dirhams, in the app's language ("12,840"). */
export function amountText(n: number, lang: Lang) {
  return Math.round(n).toLocaleString(dateLocale(lang), { maximumFractionDigits: 0 });
}

/** "December" / "December 2026"; month is 1–12. */
export function monthName(year: number, month: number, lang: Lang, withYear = false) {
  const text = new Date(Date.UTC(year, month - 1, 15)).toLocaleDateString(dateLocale(lang), {
    month: 'long',
    year: withYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function payoutSourceName(source: PayoutSource, channelName: string | null, s: FinanceStrings) {
  if (source === 'AIRBNB') return 'Airbnb';
  if (source === 'BOOKING_COM') return 'Booking.com';
  if (source === 'EXPEDIA') return 'Expedia';
  if (source === 'DIRECT') return s.direct;
  return channelName || s.otherChannel;
}

export function payoutSourceColor(source: PayoutSource) {
  if (source === 'AIRBNB') return colors.channel.airbnb;
  if (source === 'BOOKING_COM') return colors.channel.booking;
  if (source === 'EXPEDIA') return colors.channel.expedia;
  return source === 'DIRECT' ? colors.green500 : colors.inkFaint;
}

/** What the total leaves out or had to guess, said plainly. */
export function payoutCaveats(p: PayoutTotals, s: FinanceStrings): string[] {
  return [
    p.estimated ? s.someEstimated(p.estimated) : null,
    p.commissionMissing ? s.someNoCommission(p.commissionMissing) : null,
    p.noPrice ? s.someNoPrice(p.noPrice) : null,
    p.notConverted ? s.someNotConverted(p.notConverted) : null,
  ].filter((x): x is string => !!x);
}

import type { BookingPrice } from '@/lib/api';
import { formatMad } from '@/lib/i18n/desk-strings';

type Price = Pick<BookingPrice, 'mad' | 'original'>;

// Kept left to right inside Arabic text, and never cut between a number and its currency.
const keep = (text: string) => `\u2066${text.replace(/ /g, '\u00a0')}\u2069`;

function amountIn(n: number, currency: string, lang: string) {
  const v = n.toLocaleString(lang === 'FR' ? 'fr-FR' : lang === 'AR' ? 'ar-MA' : 'en-GB', { maximumFractionDigits: 2 });
  return `${v} ${currency}`;
}

/** MAD for 1 unit of the booking's currency, at the rate kept on the booking. */
function rateOf(price: Price | null | undefined) {
  return price?.original && price.original.amount > 0 && price.mad ? price.mad / price.original.amount : null;
}

/**
 * An amount in MAD of a booking made in another currency: that currency first,
 * as the guest knows it, the MAD beside it. Bookings in MAD stay as they are.
 */
export function bookingMoney(mad: number, price: Price | null | undefined, lang: string) {
  const own = ownMoney(mad, price, lang);
  // One block, which may still break between the two amounts.
  return own ? `\u2066${own} ${keep(`(≈ ${formatMad(mad, lang)})`)}\u2069` : formatMad(mad, lang);
}

/** The same amount in the booking's currency only; null when it's in MAD or has no rate. */
export function ownMoney(mad: number, price: Price | null | undefined, lang: string) {
  const rate = rateOf(price);
  return rate && mad ? keep(amountIn(Math.round((mad / rate) * 100) / 100, price!.original!.currency, lang)) : null;
}

/** "Booking total: 120 EUR", with the space French puts before a colon. */
export const labelled = (label: string, value: string, lang: string) => `${label}${lang === 'FR' ? '\u00a0' : ''}: ${value}`;

/** The whole booking: "120 EUR (≈ 1,290 MAD)", or "120 EUR" when there is no rate. Null: no price. */
export function bookingTotal(price: Price | null | undefined, lang: string) {
  if (!price) return null;
  if (price.mad != null) return bookingMoney(price.mad, price, lang);
  return price.original ? keep(amountIn(price.original.amount, price.original.currency, lang)) : null;
}

/** "1 EUR = 10.75 MAD", or null. */
export function bookingRate(price: Price | null | undefined, lang: string) {
  const rate = rateOf(price);
  return rate ? keep(`1 ${price!.original!.currency} = ${formatMad(rate, lang)}`) : null;
}

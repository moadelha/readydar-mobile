import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { TextField, ErrorBanner } from '@/components/ui';
import { Stepper } from '@/components/desk-ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, CalendarEvent } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useDeskStrings } from '@/lib/i18n/desk-strings';
import { useExtendStrings } from '@/lib/i18n/extend-strings';
import { addDaysIso, dateLocale, sourceShortLabel } from '@/lib/calendar-visuals';
import { isChannelStay, leavesOn } from '@/lib/extend-stay';
import { stayRef } from '@/lib/hostel';
import { useToast } from '@/lib/toast';
import { spacing, typography } from '@/theme';

const MAX_NIGHTS = 60;
const nightsBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * "Stay longer", inside a booking's sheet: how many nights, until when, and for
 * a guest of Airbnb, Booking.com… the price they pay the host for them.
 */
export function ExtendPanel({ event, onBack, onDone }: { event: CalendarEvent; onBack: () => void; onDone: () => void }) {
  const { session } = useAuth();
  const { t, lang } = useLanguage();
  const ds = useDeskStrings();
  const s = useExtendStrings();
  const toast = useToast();
  const token = session?.accessToken;
  const from = leavesOn(event);
  // A first extension of a channel stay is a booking of its own, so it needs a price; after that it just gets longer.
  const priced = isChannelStay(event) && !event.extendedTo;
  const rooms = event.groupSize ?? 1;
  const [nights, setNights] = useState(1);
  const [price, setPrice] = useState('');
  const priceTouched = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** An apartment: the day someone else has it from (null = free as far as we look). */
  const [takenFrom, setTakenFrom] = useState<string | null>(null);

  const locale = dateLocale(lang);
  const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  // Rooms and beds are checked by the server: other guests share the property.
  const wholePlace = !event.roomTypeId;
  useEffect(() => {
    if (!token || !wholePlace) return;
    let live = true;
    api.properties
      .getCalendar(from, addDaysIso(from, MAX_NIGHTS), token)
      .then((list) => {
        const starts = list
          .filter((e) => e.kind === 'GUEST_STAY' && e.propertyId === event.propertyId && e.id !== event.id && !e.roomTypeId && (e.endDate || e.date).slice(0, 10) > from)
          .filter((e) => !event.extendedBy || e.reservationId !== event.extendedBy)
          .map((e) => (e.date.slice(0, 10) > from ? e.date.slice(0, 10) : from))
          .sort();
        if (live) setTakenFrom(starts[0] ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [token, wholePlace, from, event.id, event.propertyId, event.extendedBy]);

  const free = takenFrom ? Math.max(0, nightsBetween(from, takenFrom)) : MAX_NIGHTS;
  const max = Math.min(MAX_NIGHTS, free);
  useEffect(() => {
    if (max >= 1 && nights > max) setNights(max);
  }, [max, nights]);

  // The calendar's own price for those nights, until the host types theirs.
  useEffect(() => {
    if (!token || !priced) return;
    let live = true;
    const fallback = event.nightlyRate != null && Number(event.nightlyRate) > 0 ? String(Math.round(Number(event.nightlyRate))) : '';
    const fill = (v: string) => live && !priceTouched.current && setPrice(v);
    api.rates
      .get(event.propertyId, from, nights, token, event.roomTypeId ?? undefined)
      .then((rc) => {
        const rates = rc.days.slice(0, nights).map((d) => d.rate).filter((x): x is number => x != null && x > 0);
        fill(rc.currency === 'MAD' && rates.length ? String(Math.round(rates.reduce((a, b) => a + b, 0) / rates.length)) : fallback);
      })
      .catch(() => fill(fallback));
    return () => {
      live = false;
    };
  }, [token, priced, from, nights, event.propertyId, event.roomTypeId, event.nightlyRate]);

  const rate = price.trim() ? Number(price.trim().replace(',', '.')) : NaN;
  const rateOk = Number.isFinite(rate) && rate >= 0;

  async function save() {
    if (!token) return;
    if (priced && !rateOk) return setError(s.priceMissing);
    setBusy(true);
    setError(null);
    try {
      const res = await api.frontDesk.extend(stayRef(event), nights, token, priced ? rate : undefined);
      const until = day(res.checkOut);
      if (res.cleanerAlreadyNotified) toast.show(s.tellCleaner(until), 'info');
      else toast.show(ds.extended(until), 'success');
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : ds.extendError);
    } finally {
      setBusy(false);
    }
  }

  if (max < 1) {
    return (
      <View style={{ gap: spacing.md }}>
        <Text style={typography.h3}>{ds.extendTitle}</Text>
        <Text style={typography.bodyMuted}>{s.taken(day(takenFrom!))}</Text>
        <Button label={ds.back} variant="outline" onPress={onBack} />
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <Text style={typography.h3}>{ds.extendTitle}</Text>
      {priced ? <Text style={typography.bodyMuted}>{s.channelNote(event.channelName || sourceShortLabel(event, t))}</Text> : null}
      <View style={{ flexDirection: 'row' }}>
        <Stepper label={ds.extendNights} value={nights} onChange={setNights} max={max} fewerLabel={ds.fewer} moreLabel={ds.more} />
      </View>
      <Text style={typography.body}>{ds.extendTo(day(addDaysIso(from, nights)))}</Text>
      {takenFrom && free <= 7 ? <Text style={typography.caption}>{s.upTo(free, day(takenFrom))}</Text> : null}
      {priced ? (
        <>
          <TextField
            label={rooms > 1 ? s.priceUnit : s.priceNight}
            value={price}
            onChangeText={(v) => {
              priceTouched.current = true;
              setPrice(v);
            }}
            keyboardType="decimal-pad"
          />
          {rateOk ? <Text style={typography.body}>{s.total(`${Math.round(rate * nights * rooms).toLocaleString(locale)} MAD`)}</Text> : null}
        </>
      ) : (
        <Text style={typography.bodyMuted}>{event.extendedTo || event.extensionOf ? s.samePriceExtra : s.samePrice}</Text>
      )}
      {error ? <ErrorBanner message={error} /> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
        <Button label={ds.back} variant="outline" onPress={onBack} disabled={busy} style={{ flex: 1 }} />
        <Button label={ds.extendSave(nights)} onPress={save} loading={busy} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

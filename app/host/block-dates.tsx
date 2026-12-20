import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Alert, Linking, Share } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Screen, TextField, Chip, ErrorBanner, Checkbox, SegmentedControl } from '@/components/ui';
import { Button } from '@/components/Button';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, CalendarEvent, Property, RateDay, GuestCheckIn, CheckInLanguage, propertyCoverUrl, resolveCheckInUrl } from '@/lib/api';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PropertyThumb } from '@/components/host-ui';
import { useBookingStrings } from '@/lib/i18n/booking-strings';
import { useLanguage } from '@/lib/i18n/language-context';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';
import { rtlFlip } from '@/lib/rtl';
import { formatDay } from '@/lib/dates';
import {
  addDaysIso,
  dateLocale,
  eventAccentColor,
  eventGuestName as eventGuestNameOf,
  parseDateOnly,
  todayIso,
  weekdayLetters,
  ymd,
} from '@/lib/calendar-visuals';
import { useBlockStrings, REASON_KEYS, ReasonKey, ALL_REASON_LABELS } from '@/lib/i18n/block-strings';

/**
 * Block nights on one or more properties, or make a new direct booking —
 * picked on a calendar that shows who is already there.
 *
 * A new booking ('offline' mode) is saved as the guest's check-in link (the
 * server counts a link's nights as taken and closes them on the channels),
 * then the link is offered for sending. Dates that exactly match an
 * Airbnb/Booking.com stay make that guest's link instead of a new booking.
 *
 * Params: propertyId (preselected), start (first night), mode ('block' |
 * 'offline'), and for "Change dates" on an existing entry: replaceId (the
 * reservation it replaces), end, note. A date change saves the new entry
 * first and then removes the old one, so a failure never leaves the nights open.
 */
type Mode = 'block' | 'offline' | 'price';

function nightsBetween(a: string, b: string) {
  return Math.round((parseDateOnly(b).getTime() - parseDateOnly(a).getTime()) / 86_400_000);
}

/** A stay on a property overlapping the nights [start, end). */
function overlapping(events: CalendarEvent[], propertyId: string, start: string, end: string, ignoreId?: string) {
  return events.filter(
    (e) =>
      e.kind === 'GUEST_STAY' &&
      e.propertyId === propertyId &&
      e.reservationId !== ignoreId &&
      e.date.slice(0, 10) < end &&
      (e.endDate || e.date).slice(0, 10) > start,
  );
}

/** An Airbnb/Booking.com stay with exactly these dates and no check-in link yet: the link is for that guest. */
function channelStayOn(events: CalendarEvent[], propertyId: string, start: string, end: string) {
  const hits = overlapping(events, propertyId, start, end);
  if (hits.length !== 1) return null;
  const e = hits[0];
  const fromChannel = e.source !== 'DIRECT' && e.source !== 'MANUAL';
  return fromChannel && !e.checkInId && e.date.slice(0, 10) === start && (e.endDate || e.date).slice(0, 10) === end ? e : null;
}

/** Reads a saved note ("Repairs · plumber Tuesday") back into its reason and free text. */
function splitNote(note: string | undefined): { reason: ReasonKey | null; text: string } {
  if (!note) return { reason: null, text: '' };
  const [head, ...rest] = note.split(' · ');
  for (const k of REASON_KEYS) if (ALL_REASON_LABELS[k].includes(head)) return { reason: k, text: rest.join(' · ') };
  return { reason: null, text: note };
}

export default function BlockDatesScreen() {
  const params = useLocalSearchParams<{ propertyId?: string; start?: string; end?: string; mode?: string; replaceId?: string; note?: string }>();
  const initialMode: Mode = params.mode === 'offline' ? 'offline' : params.mode === 'price' ? 'price' : 'block';
  // Block ⇄ outside booking can be switched on the details step ("someone I know is staying, at this price").
  const [mode, setMode] = useState<Mode>(initialMode);
  const isPrice = mode === 'price';
  // A date change replaces a block only: removing a booking would also drop its check-in link and guest registration.
  const replaceId = initialMode === 'block' ? params.replaceId || undefined : undefined;
  const { session } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const { lang, t } = useLanguage();
  const s = useBlockStrings();
  const locale = dateLocale(lang);
  const today = todayIso();
  /** A YYYY-MM-DD day in words, read as a local date (not UTC midnight). */
  const fd = (iso: string, opts?: { weekday?: boolean }) => formatDay(parseDateOnly(iso), lang, opts);

  const [properties, setProperties] = useState<Property[]>([]);
  const [primaryId, setPrimaryId] = useState<string | null>(params.propertyId || null);
  const initialStart = params.start && params.start >= today ? params.start : null;
  const [start, setStart] = useState<string | null>(initialStart);
  const [end, setEnd] = useState<string | null>(initialStart && params.end && params.end > initialStart ? params.end : null);
  const [view, setView] = useState(() => {
    const d = parseDateOnly(initialStart ?? today);
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [monthEvents, setMonthEvents] = useState<CalendarEvent[]>([]);
  const latestMonth = useRef('');
  const latestRates = useRef('');
  const [step, setStep] = useState<'dates' | 'details'>('dates');
  const [rangeEvents, setRangeEvents] = useState<CalendarEvent[]>([]);
  const saved = useMemo(() => splitNote(params.note), [params.note]);
  const [reason, setReason] = useState<ReasonKey | null>(saved.reason);
  const [note, setNote] = useState(saved.text);
  const [guestName, setGuestName] = useState(mode === 'offline' ? saved.text : '');
  const [rate, setRate] = useState('');
  const bk = useBookingStrings();
  const [guestCount, setGuestCount] = useState('2');
  const [formLang, setFormLang] = useState<CheckInLanguage>(lang === 'FR' || lang === 'AR' ? lang : 'EN');
  /** The saved booking's check-in link: the last step offers to send it. */
  const [created, setCreated] = useState<GuestCheckIn | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>(params.propertyId ? [params.propertyId] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Change prices: nights are picked first → last (inclusive); `end` stays the day after the last night.
  const [awaitingEnd, setAwaitingEnd] = useState(false);
  const [monthRates, setMonthRates] = useState<Record<string, RateDay>>({});
  const [rangeRates, setRangeRates] = useState<RateDay[]>([]);
  const [currency, setCurrency] = useState('MAD');
  const [priceInput, setPriceInput] = useState('');
  const [minInput, setMinInput] = useState('');
  const [closeNights, setCloseNights] = useState(false);
  // Only sent when the host flips it: saving a price must not reopen nights they closed.
  const [closeTouched, setCloseTouched] = useState(false);

  useEffect(() => {
    if (!session) return;
    api.properties.listMine(session.accessToken).then((list) => {
      setProperties(list);
      setPrimaryId((id) => id ?? list[0]?.id ?? null);
      setSelectedIds((ids) => (ids.length ? ids : list[0] ? [list[0].id] : []));
    }).catch(() => setError(s.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const primary = properties.find((p) => p.id === primaryId) ?? null;

  // Outside bookings: the property's own price, when it's in MAD (what stays are recorded in).
  useEffect(() => {
    if (mode !== 'offline' || !primary) return;
    if (primary.nightlyRate != null && (primary.currency ?? 'MAD') === 'MAD') setRate(String(Number(primary.nightlyRate)));
  }, [mode, primary]);

  // Who's already there, for the month on screen (a few days either side, for stays crossing the edges).
  const loadMonth = useCallback(async () => {
    if (!session) return;
    const from = addDaysIso(ymd(view.year, view.month, 1), -7);
    const to = addDaysIso(ymd(view.year, view.month + 1, 0), 7);
    const key = `${view.year}-${view.month}`;
    latestMonth.current = key;
    try {
      const list = await api.properties.getCalendar(from, to, session.accessToken);
      // Months flicked through quickly: only the one still on screen is kept.
      if (latestMonth.current === key) setMonthEvents(list);
    } catch {
      /* The calendar still works without the colours. */
    }
  }, [session, view]);
  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  // Change prices: today's price under each day of the month on screen.
  useEffect(() => {
    if (!isPrice || !session || !primaryId) return;
    const first = ymd(view.year, view.month, 1);
    const last = ymd(view.year, view.month + 1, 0);
    const from = first < today ? today : first;
    if (from > last) {
      setMonthRates({});
      return;
    }
    const key = `${primaryId}-${from}`;
    latestRates.current = key;
    api.rates
      .get(primaryId, from, nightsBetween(from, last) + 1, session.accessToken)
      .then((rc) => {
        if (latestRates.current !== key) return;
        setCurrency(rc.currency);
        setMonthRates(Object.fromEntries(rc.days.map((d) => [d.date, d])));
      })
      .catch(() => {});
  }, [isPrice, session, primaryId, view, today]);

  const cells = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(view.year, view.month + 1, 0).getDate();
    const out: (string | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= days; d++) out.push(ymd(view.year, view.month, d));
    while (out.length % 7) out.push(null);
    return out;
  }, [view]);

  /** The colour of the stay on a night of the chosen property, if any. */
  const nightColor = useMemo(() => {
    const map: Record<string, string> = {};
    if (!primaryId) return map;
    for (const e of monthEvents) {
      if (e.kind !== 'GUEST_STAY' || e.propertyId !== primaryId || e.reservationId === replaceId) continue;
      for (let d = e.date.slice(0, 10); d < (e.endDate || e.date).slice(0, 10); d = addDaysIso(d, 1)) map[d] = eventAccentColor(e);
    }
    return map;
  }, [monthEvents, primaryId, replaceId]);

  function pick(iso: string) {
    setError(null);
    if (isPrice) {
      // First tap: that night alone (Next works right away); second tap: the last night.
      if (awaitingEnd && start && iso >= start) {
        setEnd(addDaysIso(iso, 1));
        setAwaitingEnd(false);
      } else {
        setStart(iso);
        setEnd(addDaysIso(iso, 1));
        setAwaitingEnd(true);
      }
      return;
    }
    if (!start || end || iso <= start) {
      setStart(iso);
      setEnd(null);
    } else setEnd(iso);
  }

  function shortcut(kind: 'tonight' | 'weekend' | 'next7') {
    setError(null);
    let a = today;
    let b = addDaysIso(today, 1);
    if (kind === 'next7') b = addDaysIso(today, 7);
    if (kind === 'weekend') {
      const dow = parseDateOnly(today).getDay(); // 0 Sunday … 6 Saturday
      if (dow === 6) b = addDaysIso(today, 1); // Saturday: tonight, open Sunday
      else {
        a = addDaysIso(today, (5 - dow + 7) % 7); // the coming Friday (today if Friday)
        b = addDaysIso(a, 2);
      }
    }
    setStart(a);
    setEnd(b);
    setAwaitingEnd(false);
    const d = parseDateOnly(a);
    setView({ year: d.getFullYear(), month: d.getMonth() });
  }

  function shiftMonth(delta: number) {
    setView((v) => {
      const d = new Date(v.year, v.month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });
  }

  async function goDetails() {
    if (!session || !start || !end) return;
    setError(null);
    setBusy(true);
    try {
      // A co-host who makes check-in links without calendar access: the booking goes ahead unchecked.
      const list = await api.properties
        .getCalendar(start, addDaysIso(end, -1), session.accessToken)
        .catch((err) => (mode === 'offline' ? ([] as CalendarEvent[]) : Promise.reject(err)));
      setRangeEvents(list);
      if (mode === 'offline' && primaryId) {
        const clash = overlapping(list, primaryId, start, end, replaceId)[0];
        const channelStay = channelStayOn(list, primaryId, start, end);
        if (channelStay) setGuestName(eventGuestNameOf(channelStay) ?? '');
        if (clash && !channelStay) {
          setError(s.alreadyTaken(fd(clash.date.slice(0, 10)), fd((clash.endDate || clash.date).slice(0, 10))));
          return;
        }
      }
      // One price fits one currency; a block covers any apartment.
      if (mode !== 'offline' && primaryId && !selectedIds.includes(primaryId)) setSelectedIds((ids) => [primaryId, ...(isPrice ? ids.filter((x) => sameCurrency(x)) : ids)]);
      if (isPrice && primaryId) {
        const rc = await api.rates.get(primaryId, start, nightsBetween(start, end), session.accessToken);
        setCurrency(rc.currency);
        setRangeRates(rc.days);
        setCloseNights(rc.days.length > 0 && rc.days.every((d) => d.stopSell));
        setCloseTouched(false);
      }
      setStep('details');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.error);
    } finally {
      setBusy(false);
    }
  }

  /** Properties priced in the same currency as the one picked: one price fits them all. */
  function sameCurrency(id: string) {
    const p = properties.find((x) => x.id === id);
    const c = (p?.currency ?? 'MAD').toUpperCase();
    return c === currency.toUpperCase();
  }

  async function savePrices() {
    if (!session || !start || !end) return;
    setError(null);
    const ids = selectedIds.filter(sameCurrency);
    if (!ids.length) return setError(s.pickOne);
    const minStay = minInput.trim() ? Number(minInput) : null;
    const price = priceInput.trim() ? Number(priceInput.replace(',', '.').replace(/\s/g, '')) : null;
    if (price == null && minStay == null && !closeTouched) return setError(s.priceInvalid);
    if (price != null && !(price > 0)) return setError(s.priceInvalid);
    if (minStay != null && !(Number.isInteger(minStay) && minStay >= 1 && minStay <= 365)) return setError(s.minInvalid);
    const lastNight = addDaysIso(end, -1);
    setBusy(true);
    const failed: string[] = [];
    let lastError: string | null = null;
    for (const id of ids) {
      try {
        await api.rates.applyRange(
          id,
          {
            from: start,
            to: lastNight,
            ...(price != null ? { price: Math.round(price * 100) / 100 } : {}),
            ...(minStay != null ? { minStay } : {}),
            ...(closeTouched ? { stopSell: closeNights } : {}),
          },
          session.accessToken,
        );
      } catch (err) {
        failed.push(properties.find((p) => p.id === id)?.name ?? id);
        lastError = err instanceof ApiError ? err.message : s.error;
      }
    }
    setBusy(false);
    if (failed.length === ids.length) return setError(lastError ?? s.error);
    toast.show(failed.length ? s.someFailed(failed.join(', ')) : s.priceSaved, failed.length ? 'error' : 'success');
    if (router.canGoBack()) router.back();
    else router.replace('/(host-tabs)/calendar');
  }

  function resetPrices() {
    if (!session || !start || !end) return;
    const ids = selectedIds.filter(sameCurrency);
    if (!ids.length) return setError(s.pickOne);
    Alert.alert(s.resetPrice, s.resetConfirm, [
      { text: s.cancel, style: 'cancel' },
      {
        text: s.resetPrice,
        onPress: async () => {
          setBusy(true);
          setError(null);
          try {
            for (const id of ids) await api.rates.reset(id, start, addDaysIso(end, -1), session.accessToken);
            toast.show(s.priceWasReset, 'success');
            if (router.canGoBack()) router.back();
            else router.replace('/(host-tabs)/calendar');
          } catch (err) {
            setError(err instanceof ApiError ? err.message : s.error);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  /** A new direct booking: saved as the guest's check-in link, then offered for sending. */
  async function saveBooking() {
    if (!session || !start || !end || !primaryId) return;
    setError(null);
    const name = guestName.trim();
    if (!channelStay && !name) return setError(bk.nameRequired);
    const trimmed = rate.trim().replace(',', '.');
    const nightlyRate = channelStay || !trimmed ? undefined : Number(trimmed);
    if (nightlyRate !== undefined && (Number.isNaN(nightlyRate) || nightlyRate < 0)) return setError(bk.priceInvalid);
    setBusy(true);
    try {
      const link = await api.checkins.createLink(
        primaryId,
        {
          expectedCheckIn: start,
          expectedCheckOut: end,
          guestNameHint: name || undefined,
          guestCount: Math.min(20, Math.max(1, Number(guestCount) || 1)),
          language: formLang,
          nightlyRate,
        },
        session.accessToken,
      );
      setCreated(link);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.error);
    } finally {
      setBusy(false);
    }
  }

  /** Shared by hand: the Guests screen then counts this link as sent. */
  async function markShared(id: string) {
    if (!session) return;
    const key = `checkin-shared:${session.user.id}`;
    try {
      const map = JSON.parse((await AsyncStorage.getItem(key)) ?? '{}');
      map[id] = new Date().toISOString();
      await AsyncStorage.setItem(key, JSON.stringify(map));
    } catch {
      /* Only the "sent" label depends on it. */
    }
  }

  function linkMessage() {
    return t.checkinNew.shareMessage(primary?.name ?? null, resolveCheckInUrl(created!.token));
  }

  async function sendWhatsApp() {
    if (!created) return;
    await markShared(created.id);
    await Linking.openURL(`https://wa.me/?text=${encodeURIComponent(linkMessage())}`);
  }

  async function shareOther() {
    if (!created) return;
    try {
      const r = await Share.share({ message: linkMessage() });
      if (r.action === Share.sharedAction) await markShared(created.id);
    } catch {
      /* Dismissed. */
    }
  }

  async function copyLink() {
    if (!created) return;
    await Clipboard.setStringAsync(resolveCheckInUrl(created.token));
    await markShared(created.id);
    setCopied(true);
  }

  function finish() {
    if (router.canGoBack()) router.back();
    else router.replace('/(host-tabs)/calendar');
  }

  async function save() {
    if (isPrice) return savePrices();
    if (mode === 'offline') {
      if (offlineClash) return setError(s.alreadyTaken(fd(offlineClash.date.slice(0, 10)), fd((offlineClash.endDate || offlineClash.date).slice(0, 10))));
      return saveBooking();
    }
    if (!session || !start || !end) return;
    setError(null);
    const ids = selectedIds;
    if (!ids.length) return setError(s.pickOne);
    // Blocks only now: a direct booking is saved by saveBooking().
    const nightlyRate: number | undefined = undefined;
    const text = [reason ? s.reasons[reason] : null, note.trim() || null].filter(Boolean).join(' · ') || undefined;
    setBusy(true);
    const failed: string[] = [];
    let lastError: string | null = null;
    for (const id of ids) {
      try {
        await api.properties.createManualReservation(id, { checkIn: start, checkOut: end, nightlyRate, note: text }, session.accessToken);
      } catch (err) {
        failed.push(properties.find((p) => p.id === id)?.name ?? id);
        lastError = err instanceof ApiError ? err.message : s.error;
      }
    }
    // A date change: the old entry goes only once the new one is saved.
    if (replaceId && failed.length < ids.length) {
      try {
        await api.properties.deleteReservation(replaceId, session.accessToken);
      } catch {
        /* Both stay on the calendar; the host can remove the old one. */
      }
    }
    setBusy(false);
    if (failed.length === ids.length) {
      setError(lastError ?? s.error);
      return;
    }
    if (failed.length) toast.show(s.someFailed(failed.join(', ')), 'error');
    else toast.show(replaceId ? s.datesChanged : s.blocked(ids.length), 'success');
    if (router.canGoBack()) router.back();
    else router.replace('/(host-tabs)/calendar');
  }

  const nights = start && end ? nightsBetween(start, end) : 0;
  const lastNight = end ? addDaysIso(end, -1) : null;
  const rangeLabel = start && end ? (isPrice ? (nights === 1 ? fd(start) : s.range(fd(start), fd(lastNight!))) : s.range(fd(start), fd(end))) : '';
  const monthTitle = new Date(view.year, view.month, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const title = mode === 'offline' ? bk.title : isPrice ? s.priceTitle : s.blockTitle;
  const money = (n: number) => `${Math.round(n).toLocaleString(locale)} ${currency}`;
  const nowRange = (() => {
    const rates = rangeRates.map((d) => d.rate).filter((x): x is number => x != null);
    if (!rates.length) return null;
    const lo = Math.min(...rates);
    const hi = Math.max(...rates);
    return lo === hi ? money(lo) : `${money(lo)} – ${money(hi)}`;
  })();
  const chosen = properties.filter((p) => (mode === 'offline' ? p.id === primaryId : selectedIds.includes(p.id) && (!isPrice || sameCurrency(p.id))));
  const anyConnected = chosen.some((p) => !!p.channexPropertyId);
  // An outside booking can't share nights with another guest (a block can).
  const channelStay = mode === 'offline' && primaryId && start && end ? channelStayOn(rangeEvents, primaryId, start, end) : null;
  const offlineClash = mode === 'offline' && primaryId && start && end && !channelStay ? overlapping(rangeEvents, primaryId, start, end)[0] ?? null : null;

  if (created && start && end) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, title: channelStay ? bk.linkMadeTitle : bk.savedTitle, headerBackVisible: false, gestureEnabled: false }} />
        <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 220 }]}>
          <View style={styles.doneHead}>
            <Ionicons name="checkmark-circle" size={28} color={colors.success} />
            <Text style={[typography.h2, { flex: 1 }]}>{channelStay ? bk.linkMadeTitle : bk.savedTitle}</Text>
          </View>
          <View style={styles.doneCard}>
            <PropertyThumb photoUrl={propertyCoverUrl(primary ?? undefined, 110)} size={48} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[typography.body, { fontWeight: '600' }]} numberOfLines={1}>{guestName.trim() || bk.someone}</Text>
              <Text style={typography.caption} numberOfLines={1}>{primary?.name}</Text>
              <Text style={typography.caption}>{`${rangeLabel} · ${s.nights(nights)}`}</Text>
            </View>
          </View>
          <Text style={[typography.bodyMuted, { marginTop: spacing.md }]}>{bk.savedBody}</Text>
          <Pressable onPress={copyLink} style={styles.linkBox} accessibilityRole="button" accessibilityLabel={bk.copy}>
            <Text style={[typography.caption, { flex: 1 }]} numberOfLines={1} selectable>{resolveCheckInUrl(created.token)}</Text>
            <Text style={styles.link}>{copied ? bk.copied : bk.copy}</Text>
          </Pressable>
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: spacing.md + insets.bottom, gap: spacing.sm }]}>
          <Button label={bk.sendWhatsApp} onPress={sendWhatsApp} />
          <Button label={bk.shareOther} variant="outline" onPress={shareOther} />
          <Button label={bk.done} variant="outline" onPress={finish} />
        </View>
      </Screen>
    );
  }

  if (step === 'details' && start && end) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ headerShown: true, title: mode === 'offline' ? bk.title : isPrice ? s.priceTitle : s.blockN(nights), headerBackTitle: s.cancel }} />
        <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 120 }]} keyboardShouldPersistTaps="handled">
          <Pressable onPress={() => setStep('dates')} style={styles.rangeLine} accessibilityRole="button">
            <Ionicons name="calendar-outline" size={18} color={colors.primary} />
            <Text style={[typography.body, { flex: 1, fontWeight: '600' }]}>{rangeLabel}</Text>
            <Text style={styles.link}>{s.change}</Text>
          </Pressable>
          {!isPrice && !replaceId && (
            <View style={styles.kindBox} accessibilityRole="radiogroup">
              {(['block', 'offline'] as const).map((k) => {
                const on = mode === k;
                return (
                  <Pressable
                    key={k}
                    onPress={() => {
                      setError(null);
                      setMode(k);
                    }}
                    style={[styles.kindRow, k === 'offline' && styles.rowDivider]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                  >
                    <View style={[styles.radio, on && styles.radioOn]}>{on && <View style={styles.radioDot} />}</View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[typography.body, { fontWeight: '600' }]}>{k === 'block' ? s.kindBlock : s.kindGuest}</Text>
                      <Text style={typography.caption}>{k === 'block' ? s.kindBlockDesc : s.kindGuestDesc}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
          {error && <ErrorBanner message={error} />}
          {!error && offlineClash && (
            <ErrorBanner message={s.alreadyTaken(fd(offlineClash.date.slice(0, 10)), fd((offlineClash.endDate || offlineClash.date).slice(0, 10)))} />
          )}

          {isPrice ? (
            <>
              {nowRange && <Text style={[typography.bodyMuted, { marginTop: spacing.sm }]}>{s.nowPrice(nowRange)}</Text>}
              <View style={{ marginTop: spacing.md }}>
                <TextField label={s.newPrice(currency)} value={priceInput} onChangeText={setPriceInput} keyboardType="decimal-pad" placeholder={nowRange ? undefined : '650'} />
                <TextField label={s.minNights} value={minInput} onChangeText={setMinInput} keyboardType="number-pad" placeholder="2" />
                <Text style={[typography.caption, { marginTop: -spacing.sm }]}>{s.minNightsHint}</Text>
              </View>
              <Pressable onPress={() => { setCloseNights((c) => !c); setCloseTouched(true); }} style={styles.closeRow} accessibilityRole="checkbox" accessibilityState={{ checked: closeNights }}>
                <Checkbox checked={closeNights} onChange={(v) => { setCloseNights(v); setCloseTouched(true); }} label={s.closeNights} />
                <View style={{ flex: 1 }}>
                  <Text style={[typography.body, { fontWeight: '600' }]}>{s.closeNights}</Text>
                  <Text style={typography.caption}>{s.closeHint}</Text>
                </View>
              </Pressable>
              {properties.filter((p) => sameCurrency(p.id)).length > 1 && (
                <>
                  <Text style={styles.cap}>{s.which}</Text>
                  <View style={styles.box}>
                    {properties.filter((p) => sameCurrency(p.id)).map((p, i) => {
                      const on = selectedIds.includes(p.id);
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => setSelectedIds((ids) => (on ? ids.filter((x) => x !== p.id) : [...ids, p.id]))}
                          style={[styles.row, i > 0 && styles.rowDivider]}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on }}
                        >
                          <View style={[styles.check, on && styles.checkOn]}>{on && <Ionicons name="checkmark" size={16} color={colors.onPrimary} />}</View>
                          <PropertyThumb photoUrl={propertyCoverUrl(p, 80)} size={36} />
                          <Text style={[typography.body, { fontWeight: '600', flex: 1 }]} numberOfLines={1}>{p.name}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {properties.some((p) => !sameCurrency(p.id)) && <Text style={[typography.caption, { marginTop: spacing.xs }]}>{s.sameCurrency(currency)}</Text>}
                </>
              )}
            </>
          ) : mode === 'offline' ? (
            <>
              <View style={styles.placeLine}>
                <PropertyThumb photoUrl={propertyCoverUrl(primary ?? undefined, 110)} size={44} />
                <Text style={[typography.body, { fontWeight: '600', flex: 1 }]} numberOfLines={2}>{primary?.name}</Text>
              </View>
              {channelStay && (
                <View style={styles.channelNote}>
                  <Ionicons name="information-circle-outline" size={18} color={colors.info} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[typography.body, { fontWeight: '600' }]}>
                      {bk.channelGuestTitle(eventGuestNameOf(channelStay) ?? bk.someone, channelStay.channelName ?? (channelStay.source === 'AIRBNB' ? 'Airbnb' : 'Booking.com'))}
                    </Text>
                    <Text style={typography.caption}>{bk.channelGuestBody}</Text>
                  </View>
                </View>
              )}
              <TextField label={bk.guestName} value={guestName} onChangeText={setGuestName} placeholder={bk.guestNamePlaceholder} autoCapitalize="words" />
              <TextField label={bk.guests} value={guestCount} onChangeText={setGuestCount} keyboardType="number-pad" placeholder="2" />
              {!channelStay && (
                <>
                  <TextField label={bk.pricePerNight} value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="650" />
                  <Text style={[typography.caption, { marginTop: -spacing.sm }]}>{bk.priceHint}</Text>
                </>
              )}
              <Text style={styles.cap}>{bk.formLanguage}</Text>
              <SegmentedControl
                value={formLang}
                onChange={(v) => setFormLang(v as CheckInLanguage)}
                options={[
                  { value: 'EN', label: 'English' },
                  { value: 'FR', label: 'Français' },
                  { value: 'AR', label: 'العربية' },
                ]}
              />
            </>
          ) : (
            <>
              <Text style={styles.cap}>{s.why}</Text>
              <View style={styles.wrap}>
                {REASON_KEYS.map((k) => (
                  <Chip key={k} label={s.reasons[k]} active={reason === k} onPress={() => setReason(reason === k ? null : k)} />
                ))}
              </View>
              <View style={{ marginTop: spacing.md }}>
                <TextField label={s.note} value={note} onChangeText={setNote} placeholder={s.notePlaceholder} autoCapitalize="sentences" maxLength={300} />
              </View>

              {properties.length > 1 && !replaceId && (
                <>
                  <Text style={styles.cap}>{s.which}</Text>
                  <View style={styles.box}>
                    {properties.map((p, i) => {
                      const on = selectedIds.includes(p.id);
                      const clash = overlapping(rangeEvents, p.id, start, end)[0];
                      return (
                        <Pressable
                          key={p.id}
                          onPress={() => setSelectedIds((ids) => (on ? ids.filter((x) => x !== p.id) : [...ids, p.id]))}
                          style={[styles.row, i > 0 && styles.rowDivider]}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: on }}
                        >
                          <View style={[styles.check, on && styles.checkOn]}>{on && <Ionicons name="checkmark" size={16} color={colors.onPrimary} />}</View>
                          <PropertyThumb photoUrl={propertyCoverUrl(p, 80)} size={36} />
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={[typography.body, { fontWeight: '600' }]} numberOfLines={1}>{p.name}</Text>
                            {clash ? (
                              <Text style={styles.warn}>
                                {s.busy(fd(clash.date.slice(0, 10), { weekday: false }), fd((clash.endDate || clash.date).slice(0, 10), { weekday: false }))}
                              </Text>
                            ) : (
                              <Text style={typography.caption}>{s.freeAll(nights)}</Text>
                            )}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
            </>
          )}

          <View style={styles.channels}>
            <Ionicons name={isPrice ? 'pricetag-outline' : 'lock-closed-outline'} size={18} color={colors.green700} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[typography.body, { fontWeight: '600', color: colors.green700 }]}>
                {isPrice ? (anyConnected ? s.pricesOn : s.pricesLocal) : anyConnected ? s.channelsOn : s.channelsIcal}
              </Text>
              <Text style={[typography.caption, { color: colors.green700 }]}>
                {isPrice ? (anyConnected ? s.pricesOnBody : s.pricesLocalBody) : anyConnected ? s.channelsOnBody : s.channelsIcalBody}
              </Text>
            </View>
          </View>
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: spacing.md + insets.bottom }]}>
          <Button
            label={mode === 'offline' ? (channelStay ? bk.makeLink : bk.save) : isPrice ? s.savePrices(nights) : s.blockN(nights)}
            onPress={save}
            loading={busy}
            disabled={busy || (mode !== 'offline' && !selectedIds.length) || !!offlineClash}
          />
          {isPrice && <Button label={s.resetPrice} variant="outline" onPress={resetPrices} disabled={busy} style={{ marginTop: spacing.sm }} />}
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, title, headerBackTitle: s.cancel }} />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 140 }]}>
        {properties.length > 1 && !replaceId && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
            {properties.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                imageUrl={propertyCoverUrl(p, 64)}
                active={p.id === primaryId}
                onPress={() => {
                  setPrimaryId(p.id);
                  if (mode !== 'offline') setSelectedIds([p.id]);
                }}
              />
            ))}
          </ScrollView>
        )}
        {(properties.length <= 1 || replaceId) && primary && (
          <View style={[styles.placeLine, { marginBottom: spacing.sm }]}>
            <PropertyThumb photoUrl={propertyCoverUrl(primary, 80)} size={36} />
            <Text style={[typography.body, { fontWeight: '600', flex: 1 }]} numberOfLines={1}>{primary.name}</Text>
          </View>
        )}

        {!replaceId && (
          <View style={styles.wrap}>
            <Chip label={s.tonight} active={false} onPress={() => shortcut('tonight')} />
            <Chip label={s.weekend} active={false} onPress={() => shortcut('weekend')} />
            <Chip label={s.next7} active={false} onPress={() => shortcut('next7')} />
          </View>
        )}

        <View style={styles.monthBar}>
          <Pressable onPress={() => shiftMonth(-1)} hitSlop={10} style={styles.nav} accessibilityRole="button" accessibilityLabel={t.common.previousMonth}>
            <Ionicons name="chevron-back" size={20} color={colors.ink} style={rtlFlip} />
          </Pressable>
          <Text style={[typography.h3, { textTransform: 'capitalize' }]}>{monthTitle}</Text>
          <Pressable onPress={() => shiftMonth(1)} hitSlop={10} style={styles.nav} accessibilityRole="button" accessibilityLabel={t.common.nextMonth}>
            <Ionicons name="chevron-forward" size={20} color={colors.ink} style={rtlFlip} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row' }}>
          {weekdayLetters(locale).map((w, i) => (
            <Text key={i} style={styles.weekday}>{w}</Text>
          ))}
        </View>
        <View style={styles.grid}>
          {cells.map((iso, i) => {
            if (!iso) return <View key={`e${i}`} style={[styles.cell, isPrice && styles.cellPrice]} />;
            const past = iso < today;
            const isStart = iso === start;
            // Change prices: the last night is the end mark (the range is nights, not a stay).
            const shownEnd = isPrice ? (end && nights > 1 ? addDaysIso(end, -1) : null) : end;
            const isEnd = iso === shownEnd;
            const inRange = !!start && !!shownEnd && iso > start && iso < shownEnd;
            const dayRate = isPrice ? monthRates[iso] : undefined;
            const color = nightColor[iso];
            const prevColor = nightColor[addDaysIso(iso, -1)];
            return (
              <Pressable
                key={iso}
                disabled={past}
                onPress={() => pick(iso)}
                style={[styles.cell, isPrice && styles.cellPrice]}
                accessibilityRole="button"
                accessibilityState={{ selected: isStart || isEnd, disabled: past }}
                accessibilityLabel={fd(iso)}
              >
                {/* Who is there: a bar from the middle of the arrival day to the middle of the departure day. */}
                {(color || prevColor) && (
                  <View style={[styles.stayBar, isPrice && { top: 9 }, { start: color && !prevColor ? '50%' : 0, end: !color ? '50%' : 0, backgroundColor: color ?? prevColor }]} />
                )}
                {(inRange || (isStart && shownEnd) || isEnd) && (
                  <View style={[styles.rangeBg, isPrice && { top: 4, bottom: undefined, height: 34 }, { start: isStart ? '50%' : 0, end: isEnd ? '50%' : 0 }]} />
                )}
                <View style={[styles.day, isPrice && styles.dayPriceMode, (isStart || isEnd) && styles.daySel, iso === today && !(isStart || isEnd) && styles.dayToday]}>
                  <Text style={[styles.dayText, past && styles.dayPast, (isStart || isEnd) && styles.dayTextSel]}>{parseDateOnly(iso).getDate()}</Text>
                </View>
                {dayRate && !past && (
                  <Text style={[styles.dayPrice, dayRate.stopSell && { color: colors.danger }]} numberOfLines={1}>
                    {dayRate.stopSell ? '×' : dayRate.rate != null ? Math.round(dayRate.rate) : ''}
                  </Text>
                )}
              </Pressable>
            );
          })}
        </View>
        <Text style={[typography.caption, { marginTop: spacing.md }]}>{isPrice ? s.pickHintPrice : s.pickHint}</Text>
        {error && <View style={{ marginTop: spacing.md }}><ErrorBanner message={error} /></View>}
      </ScrollView>

      <View style={[styles.footer, styles.footerRow, { paddingBottom: spacing.md + insets.bottom }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[typography.body, { fontWeight: '600' }]} numberOfLines={2}>
            {start && end ? rangeLabel : start ? fd(start) : s.pickFirst}
          </Text>
          <Text style={typography.caption} numberOfLines={1}>
            {isPrice
              ? start && end
                ? awaitingEnd
                  ? s.pickLastPrice
                  : s.nights(nights)
                : ' '
              : start && end
                ? `${s.nights(nights)} · ${s.opensAgain(fd(end, { weekday: false }))}`
                : start
                  ? s.pickEnd
                  : ' '}
          </Text>
        </View>
        <Button label={s.next} onPress={goDetails} disabled={!start || !end || busy || !primaryId} loading={busy} style={{ minWidth: 110 }} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md, marginBottom: spacing.xs },
  nav: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  weekday: { flex: 1, textAlign: 'center', ...typography.caption, paddingVertical: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: 46, alignItems: 'center', justifyContent: 'center' },
  stayBar: { position: 'absolute', top: 11, height: 24, opacity: 0.4 },
  rangeBg: { position: 'absolute', top: 3, bottom: 3, backgroundColor: colors.green100 },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  daySel: { backgroundColor: colors.primary },
  dayToday: { borderWidth: 1.5, borderColor: colors.primary },
  dayText: { fontSize: 15, color: colors.ink, fontVariant: ['tabular-nums'] },
  dayTextSel: { color: colors.onPrimary, fontWeight: '600' },
  dayPast: { color: colors.inkFaint, opacity: 0.6 },
  cellPrice: { height: 56, justifyContent: 'flex-start', paddingTop: 4 },
  dayPriceMode: { width: 34, height: 34, borderRadius: 17 },
  dayPrice: { position: 'absolute', bottom: 3, fontSize: 10, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  closeRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.md },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
  },
  footerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  rangeLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  link: { color: colors.green700, fontWeight: '600', fontSize: 14 },
  placeLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.md },
  channelNote: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', backgroundColor: colors.infoBg, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.md },
  doneHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  doneCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md },
  linkBox: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, marginTop: spacing.md, paddingHorizontal: spacing.md, backgroundColor: colors.surface2, borderRadius: radius.md },
  kindBox: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, marginBottom: spacing.md },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  cap: { ...typography.caption, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, marginTop: spacing.lg, marginBottom: spacing.sm },
  box: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 56 },
  rowDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  check: { width: 26, height: 26, borderRadius: 8, borderWidth: 1.5, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  warn: { ...typography.caption, color: colors.warning, fontWeight: '600' },
  channels: {
    flexDirection: 'row',
    gap: spacing.sm,
    alignItems: 'flex-start',
    backgroundColor: colors.successBg,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.lg,
  },
});

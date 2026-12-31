import { canExtendStay, joinExtensions } from '@/lib/extend-stay';
import { ExtendPanel } from '@/components/extend-panel';
import { useExtendStrings } from '@/lib/i18n/extend-strings';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable, Linking, Modal, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import { Text } from '@/components/text';
import { useRouter, useFocusEffect, Redirect } from 'expo-router';
import { usePlanConsole } from '@/lib/plan-console';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { useAuth, ApiError } from '@/lib/auth-context';
import {
  api,
  PropertyStatusItem,
  CalendarEvent,
  PendingCheckIn,
  AllCheckIn,
  CheckInGuestEntry,
  Property,
  resolveCheckInUrl,
  propertyCoverUrl,
} from '@/lib/api';
import { Screen, Card, EmptyState, ErrorBanner, Reveal, SkeletonListItem, StatusBadge } from '@/components/ui';
import {
  SectionHeader,
  PropertyRow,
  StatusTag,
  FilterDropdown,
  PropertyThumb,
  NotificationBell,
  ToneIcon,
} from '@/components/host-ui';
import { Button } from '@/components/Button';
import {
  PROPERTY_STATUS_TONE,
  PropertyStatus,
  UPCOMING_CHECKIN_WINDOW_MS,
} from '@/lib/status';
import { stayLabel } from '@/lib/checkin-groups';
import { todayIso, addDaysIso, dateLocale, eventGuestName, parseDateOnly } from '@/lib/calendar-visuals';
import { addDismissed, clearDismissed, pruneDismissed } from '@/lib/dismissed';
import { readHomeCache, writeHomeCache } from '@/lib/home-cache';
import {
  buildNotifications,
  notificationTime,
  addSeen,
  pruneSeen,
  unreadCount,
  HostNotification,
} from '@/lib/notifications';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLanguage } from '@/lib/i18n/language-context';
import { Dict } from '@/lib/i18n/dictionary';
import { FirstRun } from '@/components/first-run';
import { useSetupStrings } from '@/lib/i18n/setup-strings';
import { useHostAccess } from '@/lib/access';
import { ChannelRequestsCard } from '@/components/channel-requests';
import { GapNightsToday } from '@/components/gap-nights-today';
import { SendLinkOnChannel } from '@/components/send-link-on-channel';
import { rtlFlip } from '@/lib/rtl';
import { useFresh } from '@/lib/use-fresh';
import { checkInCopyMessage } from '@/lib/checkin-message';
import { TimeRequestRow, shiftTime, timeSlots } from '@/components/time-request';
import { formatClock } from '@/lib/dates';
import { useCheckoutStrings } from '@/lib/i18n/checkout-strings';
import { useCheckinStatusStrings } from '@/lib/i18n/checkin-status-strings';
import type { Lang } from '@/lib/i18n/language-context';
import { AddButton, AddSheet } from '@/components/add-sheet';
import { useBlockStrings } from '@/lib/i18n/block-strings';
import { useNavStrings } from '@/lib/i18n/nav-strings';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { deliveryOf, needsHost, isComingUp, type SharedMap } from '@/lib/checkin-links';

/**
 * How many rows each section shows before the rest go behind "View all".
 * Home is a summary — a host who wants the full list has a tab for it.
 */
const CHECKIN_LIMIT = 3;
const TOMORROW_LIMIT = 4;

/** Filters offered on the "All apartments" section. */
type AllFilter = 'ALL' | PropertyStatus;

/**
 * One row of the "Tomorrow's checkouts" section — a property with a guest
 * leaving tomorrow, so the host can see what needs to be turned around
 * before the day is out. `turnover` and `incomingEvent` flag the tighter,
 * same-day case where another guest checks in on the same date.
 */
type TomorrowCheckout = {
  propertyId: string;
  propertyName: string;
  location: string;
  photoUrl: string | null;
  event: CalendarEvent;
  turnover: boolean;
  incomingEvent: CalendarEvent | null;
  /** Which list it came from: the cleaner reminder is only for tomorrow's. */
  day: 'today' | 'tomorrow';
};

/** A pending link has no submitted guest record yet, so the only name available is the hint carried over from the reservation. */
function guestLabel(item: PendingCheckIn | AllCheckIn, t: Dict) {
  const full = 'guestFirstName' in item ? [item.guestFirstName, item.guestLastName].filter(Boolean).join(' ').trim() : '';
  return full || item.guestNameHint?.trim() || t.dashboardHost.guestFallback;
}

/** Pro: where an arrival's check-in link stands. Filled wins; then sent in the booking chat; then refused; else not sent. */
type LinkState = 'filled' | 'sent' | 'willSend' | 'failed' | 'notSent';
type Arrival = { c: PendingCheckIn | AllCheckIn; state: LinkState };
/**
 * A filled check-in as Home saves it on the phone: no ID numbers, contact
 * details or photo links — Home only counts the photos.
 */
function withoutIdDetails(c: AllCheckIn): AllCheckIn {
  const { idNumber, idType, nationality, guestEmail, guestPhone, ...rest } = c;
  return {
    ...rest,
    idPhotoUrl: c.idPhotoUrl ? 'saved' : null,
    guests: c.guests?.map((g) => ({ idPhotoUrl: g.idPhotoUrl ? 'saved' : null }) as CheckInGuestEntry),
  };
}

/** What Home saves on the phone for the next app open — see lib/home-cache. */
type HomeSnapshot = {
  statusList: PropertyStatusItem[];
  todayList: CalendarEvent[];
  tomorrowList: CalendarEvent[];
  checkIns: PendingCheckIn[];
  everyCheckIn: AllCheckIn[];
};

/** The server's limit on automatic sends (a day of retries every 10 minutes); it also sets it when the stay has no channel chat. */
const LINK_MAX_ATTEMPTS = 144;

function linkState(c: PendingCheckIn | AllCheckIn, property: Property | undefined): LinkState {
  if (c.status === 'SUBMITTED') return 'filled';
  if (c.checkInLinkSentAt) return 'sent';
  const attempts = c.checkInLinkAttempts ?? 0;
  const gaveUp = attempts >= LINK_MAX_ATTEMPTS || /not_supported/i.test(c.checkInLinkSendError ?? '');
  if (c.checkInLinkSendError && gaveUp) return 'failed';
  // A booking from a channel, on a property that sends links by itself: due
  // later ("N days before"), or the chat isn't open yet and it's retrying.
  // Never for an arrival already past: the server stops sending those.
  if (!gaveUp && c.externalReservationId && property?.checkInLinkAuto && daysAway(c.expectedCheckIn) >= 0) return 'willSend';
  return c.checkInLinkSendError ? 'failed' : 'notSent';
}

/** How many ID documents came in with a filled check-in (one per guest, or the single legacy photo). */
function idCount(c: PendingCheckIn | AllCheckIn) {
  if (!('guests' in c)) return 0;
  return c.guests && c.guests.length > 0 ? c.guests.filter((g) => g.idPhotoUrl).length : c.idPhotoUrl ? 1 : 0;
}

/**
 * How many whole calendar days away a date is — negative for the past.
 * Compared by day rather than elapsed hours, so a stay starting at 15:00
 * today reads "today" at 9am instead of "tomorrow" just because it's more
 * than 24h out by the clock. Stay dates are calendar days stored as UTC
 * midnight, so only the date part is read: in local time they're the day
 * before for anyone west of Greenwich.
 */
function daysAway(iso: string) {
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((startOfDay(parseDateOnly(iso)) - startOfDay(new Date())) / (24 * 60 * 60 * 1000));
}

/** The short pill that sits on a check-in's photo: "Today", "Tomorrow", or the date. */
function arrivalBadge(iso: string, t: Dict, lang: Lang): { label: string; tone: 'primary' | 'accent' | 'danger' } {
  const days = daysAway(iso);
  if (days < 0) return { label: t.relativeDate.overdue, tone: 'danger' };
  if (days === 0) return { label: t.relativeDate.today, tone: 'primary' };
  if (days === 1) return { label: t.relativeDate.tomorrow, tone: 'accent' };
  return {
    label: parseDateOnly(iso).toLocaleDateString(dateLocale(lang), { day: 'numeric', month: 'short' }),
    tone: 'accent',
  };
}

/** "Today · Sat 13 Sep" — relative wording first, with the real date attached. */
function arrivalPhrase(iso: string, t: Dict, lang: Lang) {
  const days = daysAway(iso);
  // The app's language, not the phone's (a French card read "Demain · Tue, Nov 17").
  const date = parseDateOnly(iso).toLocaleDateString(dateLocale(lang), { weekday: 'short', day: 'numeric', month: 'short' });
  if (days === 0) return t.relativeDate.todayAt(date);
  if (days === 1) return t.relativeDate.tomorrowAt(date);
  if (days === -1) return t.relativeDate.yesterdayAt(date);
  if (days < -1) return t.relativeDate.daysAgoAt(Math.abs(days), date);
  return t.relativeDate.inDaysAt(days, date);
}

/**
 * "Check-in 3:00 PM" from the property's configured arrival time.
 *
 * The check-in record's own `expectedCheckIn` is a date the host picked, so
 * its time component is whatever the picker defaulted to — usually midnight,
 * which would be worse than useless on screen. The property's `checkInTime`
 * setting is the real answer, and properties that haven't set one simply
 * don't show a time.
 */
function checkInTimeLabel(property: Property | null | undefined, lang: Lang): string | null {
  const raw = property?.checkInTime?.trim();
  // In the app's language, not the phone's: a French host on an English
  // phone used to read "Arrivée 3:00 PM".
  return raw ? formatClock(raw, lang) : null;
}

/** Same as `checkInTimeLabel` but for the property's configured checkout time. */
function checkOutTimeLabel(property: Property | null | undefined, lang: Lang): string | null {
  const raw = property?.checkOutTime?.trim();
  return raw ? formatClock(raw, lang) : null;
}

/** "City Center · Apartment 3" — the unit number only when the property has one. */
function locationLine(t: Dict, property?: Property | null, fallbackName?: string) {
  const city = property?.city?.name ?? '';
  const unit = property?.apartmentNumber?.trim();
  return [city || fallbackName, unit ? t.dashboardHost.unitShort(unit) : null].filter(Boolean).join(' · ');
}

/**
 * Home. Hostel accounts start on the Desk tab instead (Home is about
 * apartments), so sign-in and the Home tab both land there.
 */
export default function HostDashboardRoute() {
  const { loaded, businessType } = usePlanConsole();
  const { has } = useHostAccess();
  // Only when the Desk tab is there for them: a hostel co-host without
  // Calendar access has no Desk (the front-desk API refuses them) and keeps Home.
  if (loaded && businessType === 'HOSTEL' && has('CALENDAR')) return <Redirect href="/desk" />;
  return <HostDashboardScreen />;
}

function HostDashboardScreen() {
  const { session } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { t, lang } = useLanguage();
  // "Thursday 29 October" above the greeting, in the app's language.
  const todayLabel = new Date().toLocaleDateString(lang === 'FR' ? 'fr-FR' : lang === 'AR' ? 'ar-MA' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  // Sheets below render inside a <Modal>, which sits outside the <Screen>
  // tree — so they don't inherit its safe-area padding and have to consume
  // the bottom inset themselves. Without it the last button in a sheet sits
  // under Android's gesture bar (edgeToEdgeEnabled is on).
  const insets = useSafeAreaInsets();
  const { has, isManager } = useHostAccess();
  const canCheckins = has('CHECKINS');
  const { isPro, businessType } = usePlanConsole();
  /** The Guests tab (apartment hosts) or the same screen pushed (a hostel co-host on Home). */
  const guestsHref = businessType === 'HOSTEL' ? '/host/guests' : '/guests';
  const cs = useCheckinStatusStrings();

  const [overview, setOverview] = useState<PropertyStatusItem[]>([]);
  const { a11y } = useSetupStrings();
  const [todayEvents, setTodayEvents] = useState<CalendarEvent[]>([]);
  const [tomorrowEvents, setTomorrowEvents] = useState<CalendarEvent[]>([]);
  const [pendingCheckIns, setPendingCheckIns] = useState<PendingCheckIn[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [allFilter, setAllFilter] = useState<AllFilter>('ALL');
  const scrollRef = useRef<ScrollView>(null);
  /** Where the All apartments section starts, so the To clean number can take the host there. */
  const allApartmentsTop = useRef(0);
  /** The check-in whose reservation card is open, if any. */
  const [openCheckIn, setOpenCheckIn] = useState<PendingCheckIn | null>(null);
  /** The tomorrow's-checkout row whose detail card is open, if any. */
  const [openCheckout, setOpenCheckout] = useState<TomorrowCheckout | null>(null);
  /** That sheet shows "stay longer" instead of the checkout. */
  const [extending, setExtending] = useState(false);
  const xs = useExtendStrings();
  useEffect(() => {
    if (!openCheckout) setExtending(false);
  }, [openCheckout]);
  /** Which checkouts the section shows. Tomorrow by default: that's the one to plan. */
  const [checkoutDay, setCheckoutDay] = useState<'today' | 'tomorrow'>('tomorrow');
  /**
   * What happens after this checkout, for properties that *aren't* a
   * same-day turnover (those already show their incoming guest inline —
   * see `tomorrowCheckouts`). Fetched lazily per property, only once the
   * sheet is actually open, rather than upfront for every row: it's a
   * second network call per property and most hosts only open a couple of
   * these on any given day.
   */
  const [followUp, setFollowUp] = useState<{
    propertyId: string;
    loading: boolean;
    next: CalendarEvent | null;
    blockedNextDay: boolean;
  } | null>(null);
  const [timingBusy, setTimingBusy] = useState(false);
  /**
   * The cleaner reminder for the checkout sheet that's open: which stay to
   * remind about (from GET /turnovers/tomorrow) and who it goes to. Fetched
   * lazily when a sheet opens, like `followUp` above — one call per sheet
   * rather than on every dashboard load. `target` is null when there's
   * nothing remindable: no contact on the property, or already sent.
   */
  const [reminder, setReminder] = useState<{
    propertyId: string;
    loading: boolean;
    target: { kind: 'checkin' | 'reservation'; id: string; contactName: string } | null;
    sending: boolean;
    sent: boolean;
  } | null>(null);
  const [guestBusy, setGuestBusy] = useState(false);
  /** Check-in ids the host has cleared off Home — see src/lib/dismissed.ts. */
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);

  /** Every check-in across every property — the only complete source for "a guest submitted". See src/lib/notifications.ts. */
  const [allCheckIns, setAllCheckIns] = useState<AllCheckIn[]>([]);
  const [seenIds, setSeenIds] = useState<string[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const ns = useNavStrings();
  /** Check-ins: today's arrivals or tomorrow's, the same switch as checkouts. */
  const [checkinDay, setCheckinDay] = useState<'today' | 'tomorrow'>('today');
  /** Links the host shared by hand on this phone (WhatsApp, copy): written by the Guests screen. */
  const [sharedLinks, setSharedLinks] = useState<SharedMap>({});
  const sharedKey = session ? `checkin-shared:${session.user.id}` : null;
  useFocusEffect(
    useCallback(() => {
      if (!sharedKey) return;
      AsyncStorage.getItem(sharedKey)
        .then((raw) => setSharedLinks(raw ? JSON.parse(raw) : {}))
        .catch(() => {});
    }, [sharedKey]),
  );
  const bs = useBlockStrings();

  const load = useCallback(async () => {
    if (!session) return;
    setError(null);
    try {
      const today = todayIso();
      const tomorrow = addDaysIso(today, 1);
      const [statusList, todayList, tomorrowList, checkIns, everyCheckIn] = await Promise.all([
        api.properties.getStatusOverview(session.accessToken),
        // A guest who stays on past Airbnb's dates neither leaves nor arrives in between.
        api.properties.getCalendar(today, today, session.accessToken).then(joinExtensions),
        // A separate day range rather than widening the first call — Home
        // only ever needs today's and tomorrow's events, never a range.
        api.properties.getCalendar(tomorrow, tomorrow, session.accessToken).then(joinExtensions),
        // /checkins/pending, not /checkins/all — the server already drops
        // anything submitted or past its expiry, so the years of stale links
        // a pre-fix Hospitable backfill created never reach this screen.
        // A co-host without check-ins would only be refused (403) on every load.
        canCheckins ? api.checkins.listPendingForHost(session.accessToken).catch(() => [] as PendingCheckIn[]) : ([] as PendingCheckIn[]),
        // ...and /checkins/all *as well*, for the notification bell, which
        // needs the opposite set: the ones a guest has already submitted.
        // Tolerated separately so the heaviest call on this screen failing
        // costs the host their bell, not their dashboard.
        // scope=home: only filled ones from the last 14 days or still to arrive.
        canCheckins ? api.checkins.listForHome(session.accessToken).catch(() => [] as AllCheckIn[]) : ([] as AllCheckIn[]),
      ]);
      writeHomeCache<HomeSnapshot>(session.user.id, today, {
        statusList,
        todayList,
        tomorrowList,
        checkIns,
        everyCheckIn: everyCheckIn.map(withoutIdDetails),
      });
      loadedOnce.current = true;
      setOverview(statusList);
      setTodayEvents(todayList);
      setTomorrowEvents(tomorrowList);
      setPendingCheckIns(checkIns);
      setAllCheckIns(everyCheckIn);
      // Prune on every load: a check-in that's been submitted or has expired
      // has dropped out of this list, so its dismissal is dead weight.
      // Pro keeps filled arrivals on Home too, so their dismissals stay.
      setDismissedIds(
        await pruneDismissed([
          ...checkIns.map((c) => c.id),
          ...everyCheckIn.filter((c) => c.status === 'SUBMITTED').map((c) => c.id),
        ]),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.dashboardHost.errorLoad);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, [session, t, canCheckins]);

  // Opening the app: show the last Home saved today straight away; load()
  // replaces it as soon as the fresh copy arrives.
  const loadedOnce = useRef(false);
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    readHomeCache<HomeSnapshot>(userId, todayIso()).then((saved) => {
      if (!saved || loadedOnce.current) return;
      setOverview(saved.statusList);
      setTodayEvents(saved.todayList);
      setTomorrowEvents(saved.tomorrowList);
      setPendingCheckIns(saved.checkIns);
      setAllCheckIns(saved.everyCheckIn);
      setIsLoading(false);
    });
  }, [userId]);

  useFresh(load);

  /** The full property record per id — `getStatusOverview` returns it, which is what gives every row a photo, a city and a check-in time without a second request. */
  const propertyById = useMemo(() => {
    const map: Record<string, Property> = {};
    for (const o of overview) map[o.property.id] = o.property;
    return map;
  }, [overview]);

  /**
   * Properties where a guest leaves and another arrives on the same day.
   *
   * The most time-critical cleaning there is — the window is the few hours
   * between one guest's checkout and the next one's arrival, rather than
   * "before the next booking, whenever that is".
   */
  const turnoverToday = useMemo(() => {
    const today = todayIso();
    const out = new Set<string>();
    const inn = new Set<string>();
    for (const ev of todayEvents) {
      if (ev.kind !== 'GUEST_STAY' || ev.isBlocked) continue;
      if (ev.endDate.slice(0, 10) === today && ev.endDate !== ev.date) out.add(ev.propertyId);
      if (ev.date.slice(0, 10) === today) inn.add(ev.propertyId);
    }
    const both = new Set<string>();
    for (const id of out) if (inn.has(id)) both.add(id);
    return both;
  }, [todayEvents]);

  /**
   * What the bell shows. Derived, not fetched — there is no notifications
   * API (see src/lib/notifications.ts for why, and why the submitted
   * check-ins come from `/checkins/all` rather than the welcome queue).
   *
   * `turnoverToday` is reused rather than recomputed: the not-ready section
   * and the bell must never disagree about what counts as a turnover.
   */
  const notifications = useMemo(
    () => buildNotifications({ allCheckIns, todayEvents, turnoverPropertyIds: turnoverToday, t }),
    [allCheckIns, todayEvents, turnoverToday, t],
  );

  const notifIdsKey = useMemo(() => notifications.map((n) => n.id).join('|'), [notifications]);
  const unread = useMemo(() => unreadCount(notifications, seenIds), [notifications, seenIds]);

  useEffect(() => {
    // Guarded on `isLoading`: pruning against an empty list before the first
    // load lands would wipe every read mark the host already has.
    if (isLoading) return;
    let cancelled = false;
    (async () => {
      const kept = await pruneSeen(notifications.map((n) => n.id));
      if (!cancelled) setSeenIds(kept);
    })();
    return () => {
      cancelled = true;
    };
    // notifIdsKey stands in for `notifications` — the array identity changes
    // on every load even when the contents are the same.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notifIdsKey, isLoading]);

  function openNotification(item: HostNotification) {
    setNotifOpen(false);
    setSeenIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    void addSeen([item.id]);
    // Navigating while the Modal is still mounted puts the pushed screen
    // underneath a native overlay on Android, which reads as "the tap did
    // nothing". Let the sheet finish closing first.
    setTimeout(() => router.push(item.href), 180);
  }

  async function markAllRead() {
    const ids = notifications.map((n) => n.id);
    setSeenIds(ids);
    await addSeen(ids);
  }

  const upcomingCheckIns = useMemo(() => {
    const now = Date.now();
    return pendingCheckIns
      .filter((c) => !dismissedIds.includes(c.id))
      // Anything already in progress counts too — a guest who was due
      // earlier and still hasn't filled the form in is the case most worth
      // chasing — which is why this is an upper bound, not a range.
      .filter((c) => new Date(c.expectedCheckIn).getTime() - now <= UPCOMING_CHECKIN_WINDOW_MS)
      .sort((a, b) => new Date(a.expectedCheckIn).getTime() - new Date(b.expectedCheckIn).getTime());
  }, [pendingCheckIns, dismissedIds]);

  /**
   * What "Next check-ins" lists. Light: the open links, as before. Pro: the
   * links send themselves in the booking chat, so each arrival also says
   * where it stands, and a guest who already filled it in stays on the list
   * (with "View") until the day they arrive instead of dropping off.
   */
  const arrivals = useMemo<Arrival[]>(() => {
    if (!isPro) return upcomingCheckIns.map((c) => ({ c, state: 'notSent' as const }));
    const now = Date.now();
    const filled = allCheckIns
      .filter((c) => c.status === 'SUBMITTED' && !dismissedIds.includes(c.id))
      .filter((c) => daysAway(c.expectedCheckIn) >= 0 && new Date(c.expectedCheckIn).getTime() - now <= UPCOMING_CHECKIN_WINDOW_MS);
    return [...upcomingCheckIns, ...filled]
      .sort((a, b) => new Date(a.expectedCheckIn).getTime() - new Date(b.expectedCheckIn).getTime())
      .map((c) => ({ c, state: linkState(c, propertyById[c.propertyId]) }));
  }, [isPro, upcomingCheckIns, allCheckIns, dismissedIds, propertyById]);
  // Hidden rows that would otherwise show (Light never shows filled ones).
  const hiddenCount = dismissedIds.filter(
    (id) => pendingCheckIns.some((c) => c.id === id) || (isPro && allCheckIns.some((c) => c.id === id && c.status === 'SUBMITTED')),
  ).length;
  /**
   * Check-ins for the switch: everyone arriving that day, from the calendar,
   * so it agrees with "Arriving today" at the top. A guest with a check-in
   * link shows as that link (with its status and actions); a stay without
   * one shows plainly. A guest due earlier who never filled the link stays
   * under Today. Light lists filled links here too (it doesn't above).
   */
  const dayCheckIns = useMemo(() => {
    const filledLight: Arrival[] = isPro
      ? []
      : allCheckIns
          .filter((c) => c.status === 'SUBMITTED' && !dismissedIds.includes(c.id) && daysAway(c.expectedCheckIn) >= 0 && daysAway(c.expectedCheckIn) <= 1)
          .map((c) => ({ c, state: 'filled' as const }));
    const linked = [...arrivals, ...filledLight];
    const everyLink = [...pendingCheckIns, ...allCheckIns];
    const build = (offset: 0 | 1, events: CalendarEvent[]) => {
      const day = addDaysIso(todayIso(), offset);
      const links = linked.filter((a) => (offset === 0 ? daysAway(a.c.expectedCheckIn) <= 0 : daysAway(a.c.expectedCheckIn) === 1));
      const seen = new Set<string>();
      const plain = events.filter((ev) => {
        if (ev.kind !== 'GUEST_STAY' || ev.isBlocked || ev.date.slice(0, 10) !== day || seen.has(ev.id)) return false;
        seen.add(ev.id);
        return !everyLink.some((l) => l.propertyId === ev.propertyId && daysAway(l.expectedCheckIn) === offset);
      });
      return { links, plain, count: links.length + plain.length };
    };
    const today = build(0, todayEvents);
    const tomorrow = build(1, tomorrowEvents);
    const later = arrivals.filter((a) => daysAway(a.c.expectedCheckIn) >= 2).length;
    return { today, tomorrow, later };
  }, [isPro, allCheckIns, dismissedIds, arrivals, pendingCheckIns, todayEvents, tomorrowEvents]);
  const shownDay = checkinDay === 'today' ? dayCheckIns.today : dayCheckIns.tomorrow;
  const shownLinks = shownDay.links.slice(0, CHECKIN_LIMIT + 1);
  const shownPlain = shownDay.plain.slice(0, Math.max(0, CHECKIN_LIMIT + 1 - shownLinks.length));
  const hiddenDayCount = shownDay.count - shownLinks.length - shownPlain.length;
  /**
   * Where every check-in link stands, same rules as the Guests screen's
   * Waiting and Filled tabs, so the numbers match once tapped through.
   */
  const linkSummary = useMemo(() => {
    let sent = 0;
    let notSent = 0;
    for (const c of pendingCheckIns) {
      if (needsHost(deliveryOf(c as never, sharedLinks))) notSent++;
      else sent++;
    }
    const filled = allCheckIns.filter((c) => c.status === 'SUBMITTED' && isComingUp(c)).length;
    return { filled, sent, notSent, total: filled + sent + notSent };
  }, [pendingCheckIns, allCheckIns, sharedLinks]);

  /**
   * Guests checking out tomorrow, with same-day-turnover detection.
   *
   * Mirrors `turnoverToday`'s out/inn approach but one day ahead, over a
   * separate `getCalendar(tomorrow, tomorrow)` fetch — this is what lets a
   * host see tomorrow's turnaround work today instead of finding out when
   * it's already tomorrow.
   */
  const checkoutsOn = useCallback((events: CalendarEvent[], dayKey: 'today' | 'tomorrow'): TomorrowCheckout[] => {
    const tomorrow = dayKey === 'today' ? todayIso() : addDaysIso(todayIso(), 1);
    const outEvents: CalendarEvent[] = [];
    const innByProperty = new Map<string, CalendarEvent>();
    for (const ev of events) {
      if (ev.kind !== 'GUEST_STAY' || ev.isBlocked) continue;
      if (ev.endDate.slice(0, 10) === tomorrow && ev.endDate !== ev.date) outEvents.push(ev);
      if (ev.date.slice(0, 10) === tomorrow) innByProperty.set(ev.propertyId, ev);
    }
    const items: TomorrowCheckout[] = outEvents.map((ev) => {
      const incoming = innByProperty.get(ev.propertyId) ?? null;
      const property = propertyById[ev.propertyId];
      return {
        propertyId: ev.propertyId,
        propertyName: ev.propertyName,
        location: locationLine(t, property, ev.propertyName),
        photoUrl: propertyCoverUrl(property, 160),
        event: ev,
        turnover: !!incoming,
        incomingEvent: incoming,
        day: dayKey,
      };
    });
    // Same-day turnovers are the tighter, more urgent case — surface those first.
    return items.sort((a, b) =>
      a.turnover === b.turnover ? a.propertyName.localeCompare(b.propertyName) : a.turnover ? -1 : 1,
    );
    // `t` too: the location line is in the app's language.
  }, [propertyById, t]);
  const tomorrowCheckouts = useMemo(() => checkoutsOn(tomorrowEvents, 'tomorrow'), [checkoutsOn, tomorrowEvents]);
  /** Guests leaving today, same way: the "Today" side of the checkouts switch. */
  const todayCheckouts = useMemo(() => checkoutsOn(todayEvents, 'today'), [checkoutsOn, todayEvents]);
  const shownCheckouts = checkoutDay === 'today' ? todayCheckouts : tomorrowCheckouts;
  const co = useCheckoutStrings();
  /** What makes a checkout tight: another guest the same day, or a guest leaving late. */
  const alertsOf = (list: TomorrowCheckout[]) => ({
    turnovers: list.filter((c) => c.turnover).length,
    lates: list.filter((c) => c.event.lateCheckOutRequested).length,
  });
  const shownAlerts = alertsOf(shownCheckouts);
  /** Same-day turnover with its window, late checkout and an early next guest, under the name. */
  function checkoutTags(item: TomorrowCheckout) {
    const property = propertyById[item.propertyId];
    const tags: { label: string; tone: 'danger' | 'accent' | 'primary'; icon: 'flash' | 'time-outline' | 'log-out-outline' }[] = [];
    // When they leave first (the late time when there is one), then what makes it tight.
    const late = item.event.lateCheckOutRequested;
    const out = late && item.event.lateCheckOutTime ? formatClock(item.event.lateCheckOutTime, lang) : checkOutTimeLabel(property, lang);
    tags.push({ label: out ? co.outAt(out) : t.dashboardHost.checkoutTag, tone: 'accent', icon: 'log-out-outline' });
    if (item.turnover) {
      const early = !!item.incomingEvent?.earlyCheckInRequested && !!item.incomingEvent.earlyCheckInTime;
      const inn = early ? formatClock(item.incomingEvent!.earlyCheckInTime!, lang) : checkInTimeLabel(property, lang);
      tags.push({
        label: inn ? `${t.dashboardHost.sameDayTurnover} · ${early ? co.nextInEarly(inn) : co.nextIn(inn)}` : t.dashboardHost.sameDayTurnover,
        tone: 'danger',
        icon: 'flash',
      });
    }
    if (item.event.lateCheckOutRequested) {
      tags.push({ label: co.lateOut(item.event.lateCheckOutTime ? formatClock(item.event.lateCheckOutTime, lang) : null), tone: 'accent', icon: 'time-outline' });
    }
    return tags;
  }


  /** Guests arriving today, for the summary at the top — one per stay, blocks excluded. */
  const arrivalsToday = useMemo(() => {
    const today = todayIso();
    return new Set(
      todayEvents.filter((ev) => ev.kind === 'GUEST_STAY' && !ev.isBlocked && ev.date.slice(0, 10) === today).map((ev) => ev.id),
    ).size;
  }, [todayEvents]);
  const needsCleaningCount = useMemo(() => overview.filter((o) => o.status === 'NEEDS_CLEANING').length, [overview]);

  /**
   * What today means for one apartment, after its status: who arrives
   * (when it's free or being made ready) or when the guest inside leaves.
   */
  const dayLineOf = (item: PropertyStatusItem): string | null => {
    const today = todayIso();
    const tomorrow = addDaysIso(today, 1);
    const stays = todayEvents.filter((ev) => ev.kind === 'GUEST_STAY' && !ev.isBlocked && ev.propertyId === item.property.id);
    const arriving = stays.find((ev) => ev.date.slice(0, 10) === today);
    if (arriving && item.status !== 'OCCUPIED') {
      const name = eventGuestName(arriving)?.split(' ')[0] ?? ns.aGuest;
      return ns.arrivesAt(name, checkInTimeLabel(item.property, lang));
    }
    const inside = stays.find((ev) => ev.date.slice(0, 10) <= today && ev.endDate.slice(0, 10) > today) ?? arriving;
    if (!inside) return null;
    const out = inside.endDate.slice(0, 10);
    return out === today ? ns.leavesToday : out === tomorrow ? ns.leavesTomorrow : null;
  };

  const filteredAll = useMemo(
    () => (allFilter === 'ALL' ? overview : overview.filter((o) => o.status === allFilter)),
    [overview, allFilter],
  );

  /**
   * Looks ahead for whatever's next at a property once its guest leaves.
   *
   * Same-day turnovers already carry their incoming guest inline (see
   * `tomorrowCheckouts`), so this only runs for the more common case — a
   * checkout with nothing arriving that same day — where "what's next" is
   * genuinely unknown without asking: another booking a few days out,
   * nothing booked at all (stays Ready), or the host has blocked the days
   * right after checkout (maintenance, personal use, etc).
   *
   * A 30-day window is generous on purpose — a host turning a property
   * around wants to know if it's about to sit empty for a while, not just
   * whether tomorrow is booked.
   */
  useEffect(() => {
    // GET /turnovers/tomorrow only knows tomorrow's checkouts.
    if (!session || !openCheckout || openCheckout.day !== 'tomorrow') {
      setReminder(null);
      return;
    }
    const propertyId = openCheckout.propertyId;
    let cancelled = false;
    setReminder({ propertyId, loading: true, target: null, sending: false, sent: false });
    api.turnovers
      .tomorrow(session.accessToken)
      .then(({ guestCheckIns, externalReservations }) => {
        if (cancelled) return;
        // A synced Airbnb stay can exist as both a reservation and a
        // submitted check-in; either reminds the same cleaner about the same
        // checkout, so the check-in is preferred only because it's the
        // record the host is more likely to recognise.
        const ci = guestCheckIns.find((c) => c.propertyId === propertyId && c.property.defaultCleaningContact);
        const rv = externalReservations.find((r) => r.propertyId === propertyId && r.property.defaultCleaningContact);
        const hit = ci ? { kind: 'checkin' as const, item: ci } : rv ? { kind: 'reservation' as const, item: rv } : null;
        setReminder({
          propertyId,
          loading: false,
          sending: false,
          sent: false,
          target: hit
            ? { kind: hit.kind, id: hit.item.id, contactName: hit.item.property.defaultCleaningContact!.name }
            : null,
        });
      })
      .catch(() => {
        if (!cancelled) setReminder({ propertyId, loading: false, target: null, sending: false, sent: false });
      });
    return () => {
      cancelled = true;
    };
    // Same reasoning as the followUp effect below: openCheckout is rebuilt
    // every render, so key on its stable id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, openCheckout?.propertyId, openCheckout?.day]);

  async function handleNotifyCleaner() {
    if (!session || !reminder?.target || reminder.sending) return;
    const { kind, id } = reminder.target;
    setReminder({ ...reminder, sending: true });
    try {
      const { whatsapp } =
        kind === 'checkin'
          ? await api.turnovers.remindCheckIn(id, session.accessToken)
          : await api.turnovers.remindReservation(id, session.accessToken);
      // Without WhatsApp Cloud API credentials the backend only prepares a
      // wa.me link — same contract as the Turnovers screen.
      if (!whatsapp.sent && whatsapp.waLink) await Linking.openURL(whatsapp.waLink);
      setReminder((r) => (r ? { ...r, sending: false, sent: true } : r));
      toast.show(t.dashboardHost.cleanerNotified);
    } catch (err) {
      setReminder((r) => (r ? { ...r, sending: false } : r));
      toast.show(err instanceof ApiError ? err.message : t.dashboardHost.notifyCleanerError, 'info');
    }
  }

  useEffect(() => {
    if (!session || !openCheckout || openCheckout.turnover) {
      setFollowUp(null);
      return;
    }
    let cancelled = false;
    setFollowUp({ propertyId: openCheckout.propertyId, loading: true, next: null, blockedNextDay: false });
    const checkoutDay = openCheckout.event.endDate.slice(0, 10);
    const dayAfter = addDaysIso(checkoutDay, 1);
    const windowEnd = addDaysIso(checkoutDay, 30);
    api.properties
      .getCalendar(dayAfter, windowEnd, session.accessToken)
      .then((events) => {
        if (cancelled) return;
        const forThisProperty = events
          .filter((e) => e.propertyId === openCheckout.propertyId && e.kind === 'GUEST_STAY')
          .sort((a, b) => a.date.localeCompare(b.date));
        const blockedNextDay = forThisProperty.some(
          (e) => e.isBlocked && dayAfter >= e.date.slice(0, 10) && dayAfter <= (e.endDate || e.date).slice(0, 10),
        );
        const next = forThisProperty.find((e) => !e.isBlocked) ?? null;
        setFollowUp({ propertyId: openCheckout.propertyId, loading: false, next, blockedNextDay });
      })
      .catch(() => {
        if (!cancelled) setFollowUp({ propertyId: openCheckout.propertyId, loading: false, next: null, blockedNextDay: false });
      });
    return () => {
      cancelled = true;
    };
    // openCheckout is a freshly-built object every render (see
    // `tomorrowCheckouts`), so it's compared by id rather than identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, openCheckout?.propertyId, openCheckout?.turnover]);

  async function handleMarkReady(propertyId: string, propertyName: string) {
    if (!session) return;
    setError(null);
    setBusyId(propertyId);
    try {
      await api.properties.markReady(propertyId, session.accessToken);
      await load();
      toast.show(t.dashboardHost.markedReady(propertyName), 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.dashboardHost.errorUpdateProperty);
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Flags an early arrival or late checkout on the open reservation.
   *
   * The PATCH is partial, so only the toggled field is sent and the server
   * keeps whatever it had for the other. The card's own copy is updated
   * optimistically — a switch that waits on a round-trip before moving feels
   * broken — with the list refreshed underneath and the switch rolled back
   * if the call fails.
   */
  async function handleTiming(item: PendingCheckIn, kind: 'early' | 'late', time: string | null) {
    if (!session) return;
    // The time the guest asked for, and the yes/no flag kept in step with it —
    // the same two fields the web calendar edits, so both always agree.
    const patch =
      kind === 'early'
        ? { earlyCheckInTime: time, earlyCheckInRequested: !!time }
        : { lateCheckOutTime: time, lateCheckOutRequested: !!time };
    const before =
      kind === 'early'
        ? { earlyCheckInTime: item.earlyCheckInTime ?? null, earlyCheckInRequested: !!item.earlyCheckInRequested }
        : { lateCheckOutTime: item.lateCheckOutTime ?? null, lateCheckOutRequested: !!item.lateCheckOutRequested };
    setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, ...patch } : prev));
    setTimingBusy(true);
    try {
      await api.properties.setCheckInTiming(item.id, patch, session.accessToken);
      setPendingCheckIns((prev) => prev.map((c) => (c.id === item.id ? { ...c, ...patch } : c)));
    } catch (err) {
      setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, ...before } : prev));
      setError(err instanceof ApiError ? err.message : t.dashboardHost.errorTiming);
    } finally {
      setTimingBusy(false);
    }
  }

  /** The yes/no version, for an API that doesn't take times yet (see the time rows' fallback). */
  async function handleTimingFlag(item: PendingCheckIn, field: 'earlyCheckInRequested' | 'lateCheckOutRequested', value: boolean) {
    if (!session) return;
    setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, [field]: value } : prev));
    setTimingBusy(true);
    try {
      await api.properties.setCheckInTiming(item.id, { [field]: value }, session.accessToken);
      setPendingCheckIns((prev) => prev.map((c) => (c.id === item.id ? { ...c, [field]: value } : c)));
    } catch (err) {
      setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, [field]: !value } : prev));
      setError(err instanceof ApiError ? err.message : t.dashboardHost.errorTiming);
    } finally {
      setTimingBusy(false);
    }
  }

  /**
   * Corrects the party size on a pending check-in.
   *
   * Not cosmetic: the guest-facing form refuses to accept more people than
   * this, so a link stuck at 1 — which every link created before the
   * Hospitable sync started reading `guests.total` is — makes it impossible
   * for a family to check in, and renders their contract for one person.
   *
   * Optimistic, like the timing switches, and rolled back on failure.
   */
  async function handleGuestCount(item: PendingCheckIn, next: number) {
    if (!session || next < 1 || next > 30) return;
    const previous = item.guestCount;
    setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, guestCount: next } : prev));
    setGuestBusy(true);
    try {
      await api.properties.updateCheckIn(item.id, { guestCount: next }, session.accessToken);
      setPendingCheckIns((prev) => prev.map((c) => (c.id === item.id ? { ...c, guestCount: next } : c)));
    } catch (err) {
      setOpenCheckIn((prev) => (prev && prev.id === item.id ? { ...prev, guestCount: previous } : prev));
      setError(err instanceof ApiError ? err.message : t.dashboardHost.errorGuestCount);
    } finally {
      setGuestBusy(false);
    }
  }

  async function handleDismissCheckIn(item: { id: string }) {
    setDismissedIds(await addDismissed(item.id));
    toast.show(t.dashboardHost.hiddenFromHome, 'info');
  }

  async function handleCopyCheckInLink(item: PendingCheckIn) {
    await Clipboard.setStringAsync(
      checkInCopyMessage(t, lang, { propertyName: item.property.name, checkIn: item.expectedCheckIn }, resolveCheckInUrl(item.token)),
    );
    setCopiedId(item.id);
    toast.show(t.dashboardHost.checkInLinkCopied);
    setTimeout(() => setCopiedId((id) => (id === item.id ? null : id)), 2000);
  }

  async function handleShareCheckInLink(item: PendingCheckIn) {
    setBusyId(item.id);
    try {
      const url = resolveCheckInUrl(item.token);
      // Naming the stay matters: a guest with more than one booking (or one
      // made months ago) otherwise has no way to tell which stay a bare link
      // belongs to.
      // timeZone UTC: expectedCheckIn is a calendar date (the host picks it
      // as YYYY-MM-DD) stored as UTC midnight, so formatting it in the
      // device's own zone names the previous day for anyone west of
      // Greenwich — and this string goes straight into the guest's WhatsApp.
      const arriving = new Date(item.expectedCheckIn).toLocaleDateString(dateLocale(lang), {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      });
      const text = t.dashboardHost.checkInShareMessage(item.property.name, arriving, url);
      // Target the guest's own number directly when we have one (from
      // Hospitable's synced reservation data) — wa.me/<digits>?text=...
      // opens straight into a chat with that guest, prefilled. Without a
      // digits segment, wa.me/?text=... has no recipient at all and just
      // opens WhatsApp's contact picker — which is what this used to do
      // unconditionally, even for check-ins where the guest's number was
      // already known.
      const digits = item.guestPhone?.replace(/[^\d]/g, '');
      const target = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
      await Linking.openURL(`${target}?text=${encodeURIComponent(text)}`);
    } finally {
      setBusyId(null);
    }
  }

  /**
   * Opens a WhatsApp chat straight to the guest's own number — as opposed
   * to `handleShareCheckInLink`, which shares the check-in *link* for the
   * guest to fill in themselves. Only shows when `guestPhone` came through
   * from Hospitable's synced reservation data (see PendingCheckIn's doc
   * comment), so a host can message a guest who hasn't submitted the
   * online check-in form yet — "what time will you arrive?", an early
   * check-in question — well before that form is ever filled in.
   */
  function handleMessageGuestWhatsApp(item: PendingCheckIn) {
    if (!item.guestPhone) return;
    const digits = item.guestPhone.replace(/[^\d]/g, '');
    Linking.openURL(`https://wa.me/${digits}`);
  }

  if (isLoading) {
    return (
      <Screen edges={['top']}>
        <View style={styles.container}>
          <View style={{ gap: 6 }}>
            <View style={{ width: 160, height: 26, borderRadius: 6, backgroundColor: colors.surface2 }} />
            <View style={{ width: 220, height: 14, borderRadius: 6, backgroundColor: colors.surface2, marginTop: 4 }} />
          </View>
          <SkeletonListItem style={{ marginTop: spacing.xl }} />
          <SkeletonListItem />
          <SkeletonListItem />
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={['top']}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.primary}
          />
        }
      >
        <Reveal>
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={[typography.label, { marginBottom: 6 }]}>{todayLabel}</Text>
              <Text style={typography.h1}>
                {session?.user.firstName ? t.dashboardHost.greeting(session.user.firstName) : t.dashboardHost.greetingFallback}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              {/* One + for everything a host makes (link, outside booking, block, prices, expense). */}
              {(canCheckins || has('CALENDAR') || has('EXPENSES')) && <AddButton onPress={() => setAddOpen(true)} label={bs.addTitle} />}
              <NotificationBell count={unread} onPress={() => setNotifOpen(true)} />
            </View>
          </View>
        </Reveal>

        {error && <ErrorBanner message={error} onRetry={load} />}

        {overview.length === 0 ? (
          <Reveal delay={60}>
            <Card elevated style={{ marginTop: spacing.lg }}>
              <FirstRun />
            </Card>
          </Reveal>
        ) : (
          <>
            {/* Today at a glance — the three numbers a host opens the app
                for. Each one is a way in: the calendar, tomorrow's list, or
                the apartments filtered to what needs cleaning. */}
            <Reveal delay={40}>
              <View style={styles.todayCard}>
                {[
                  { key: 'in', value: arrivalsToday, label: t.dashboardHost.statArrivingToday, onPress: () => router.push('/calendar') },
                  { key: 'out', value: tomorrowCheckouts.length, label: t.dashboardHost.statLeavingTomorrow, onPress: () => router.push('/calendar') },
                  { key: 'clean', value: needsCleaningCount, label: t.dashboardHost.statToClean, onPress: () => {
                    setAllFilter('NEEDS_CLEANING');
                    scrollRef.current?.scrollTo({ y: Math.max(0, allApartmentsTop.current - spacing.md), animated: true });
                  } },
                ].map((s, i) => (
                  <Pressable
                    key={s.key}
                    onPress={s.onPress}
                    style={({ pressed }) => [styles.stat, i > 0 && styles.statDivider, pressed && styles.quickActionPressed]}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.statValue, s.key === 'clean' && s.value > 0 && { color: colors.saffronText }]}>{s.value}</Text>
                    <Text style={styles.statLabel} numberOfLines={2}>
                      {s.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </Reveal>

            {/* Airbnb requests waiting for an answer (Pro): pre-approve an inquiry right here. */}
            <ChannelRequestsCard />

            {/* Gap nights to confirm (Pro, "Ask me first"). */}
            <GapNightsToday refreshing={refreshing} />

            {/* ---------------------------------------------------------- */}
            {/* Next check-ins                                              */}
            {/* ---------------------------------------------------------- */}
            {/* ---------------------------------------------------------- */}
            {/* Check-in links: where they all stand, one tap to Guests     */}
            {/* ---------------------------------------------------------- */}
            {canCheckins && linkSummary.total > 0 && (
              <Reveal delay={60}>
                <Pressable
                  onPress={() => router.push(guestsHref as any)}
                  style={({ pressed }) => [styles.linksCard, pressed && styles.quickActionPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`${ns.linksTitle}: ${linkSummary.filled} ${ns.linksFilled}, ${linkSummary.sent} ${ns.linksSent}, ${linkSummary.notSent} ${ns.linksNotSent}`}
                >
                  <View style={styles.linksHead}>
                    <Ionicons name="link-outline" size={16} color={colors.inkMuted} />
                    <Text style={styles.linksTitle}>{ns.linksTitle}</Text>
                    <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
                  </View>
                  <View style={styles.linksRow}>
                    {[
                      { key: 'filled', n: linkSummary.filled, label: ns.linksFilled, icon: 'checkmark-circle' as const, color: colors.success },
                      { key: 'sent', n: linkSummary.sent, label: ns.linksSent, icon: 'time-outline' as const, color: colors.warning },
                      { key: 'notSent', n: linkSummary.notSent, label: ns.linksNotSent, icon: 'alert-circle-outline' as const, color: colors.danger },
                    ].map((x, i) => (
                      <View key={x.key} style={[styles.linksCell, i > 0 && styles.statDivider]}>
                        <View style={styles.linksNum}>
                          <Ionicons name={x.icon} size={15} color={x.n > 0 ? x.color : colors.inkFaint} />
                          <Text style={[styles.linksValue, x.n === 0 && { color: colors.inkFaint }]}>{x.n}</Text>
                        </View>
                        <Text style={styles.statLabel} numberOfLines={2}>
                          {x.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </Pressable>
              </Reveal>
            )}

            {/* ---------------------------------------------------------- */}
            {/* Check-ins: today or tomorrow (green arrow in; checkouts     */}
            {/* below use the amber arrow out)                              */}
            {/* ---------------------------------------------------------- */}
            <Reveal delay={80}>
              <SectionHeader
                icon="log-in-outline"
                title={checkinDay === 'today' ? ns.checkinsToday : ns.checkinsTomorrow}
                actionLabel={canCheckins && linkSummary.total > 0 ? t.dashboardHost.viewAll : undefined}
                onAction={() => router.push(guestsHref as any)}
              />
              <View style={styles.dayToggle} accessibilityRole="tablist">
                {(['today', 'tomorrow'] as const).map((d) => {
                  const on = checkinDay === d;
                  const n = (d === 'today' ? dayCheckIns.today : dayCheckIns.tomorrow).count;
                  return (
                    <Pressable
                      key={d}
                      onPress={() => setCheckinDay(d)}
                      style={[styles.dayToggleItem, on && styles.dayToggleItemOn]}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: on }}
                    >
                      <View style={styles.dayToggleInner}>
                        <Ionicons name="log-in-outline" size={15} color={on ? colors.success : colors.inkFaint} style={rtlFlip} />
                        <Text style={[styles.dayToggleText, on && styles.dayToggleTextOn]}>
                          {(d === 'today' ? t.relativeDate.today : t.relativeDate.tomorrow) + ` · ${n}`}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </Reveal>

            {shownDay.count === 0 ? (
              <View style={styles.emptyLine}>
                <Ionicons name="log-in-outline" size={16} color={colors.inkFaint} style={rtlFlip} />
                <Text style={styles.emptyLineText}>{checkinDay === 'today' ? ns.noCheckinsToday : ns.noCheckinsTomorrow}</Text>
              </View>
            ) : (
              <>
                {shownLinks.map(({ c, state }, index) => {
                const property = propertyById[c.propertyId];
                  const time = checkInTimeLabel(property, lang);
                  // Light keeps today's "link ready" line; Pro says where the link stands.
                  const linkMeta = !isPro && state !== 'filled'
                    ? { icon: 'link-outline' as const, label: t.dashboardHost.checkInLinkReady, tone: 'primary' as const }
                    : state === 'filled'
                      ? { icon: 'checkmark-circle-outline' as const, label: cs.filled(idCount(c)), tone: 'success' as const }
                      : state === 'sent'
                        ? { icon: 'chatbubble-ellipses-outline' as const, label: c.checkInReminderSentAt ? cs.remindedWaiting : cs.sentWaiting, tone: 'accent' as const }
                        : state === 'willSend'
                          ? { icon: 'time-outline' as const, label: cs.willSend, tone: 'neutral' as const }
                        : state === 'failed'
                          ? { icon: 'alert-circle-outline' as const, label: cs.sendFailed, tone: 'danger' as const }
                          : { icon: 'link-outline' as const, label: cs.notSent, tone: 'neutral' as const };
                  const openFilled = () => router.push({ pathname: '/host/checkin/[id]', params: { id: c.id, propertyId: c.propertyId } });
                  return (
                    <Reveal key={c.id} delay={100 + index * 30}>
                      <PropertyRow
                        photoUrl={propertyCoverUrl(property, 160)}
                        topBadge={arrivalBadge(c.expectedCheckIn, t, lang)}
                        title={guestLabel(c, t)}
                        subtitle={`${c.property.name}${locationLine(t, property) ? ` · ${locationLine(t, property)}` : ''}`}
                        meta={[
                          { icon: 'people-outline', label: t.common.guestsCount(c.guestCount || 1) },
                          ...(time ? [{ icon: 'log-in-outline' as const, label: t.dashboardHost.checkInAt(time), tone: 'success' as const }] : []),
                          linkMeta,
                        ]}
                        onPress={() => (state === 'filled' ? openFilled() : setOpenCheckIn(c as PendingCheckIn))}
                        onDismiss={() => handleDismissCheckIn(c)}
                        showChevron={false}
                        right={
                          state === 'filled' ? (
                            <Pressable style={styles.viewButton} onPress={openFilled} accessibilityRole="button">
                              <Ionicons name="eye-outline" size={14} color={colors.ink} />
                              <Text style={styles.viewButtonText}>{cs.view}</Text>
                            </Pressable>
                          ) : state === 'sent' ? (
                            // Already in the booking chat: a small copy button, for the guest who says they never got it.
                            <Pressable
                              style={styles.shareButton}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={t.dashboardHost.copyCheckInLink}
                              onPress={() => handleCopyCheckInLink(c as PendingCheckIn)}
                            >
                              <Ionicons name={copiedId === c.id ? 'checkmark' : 'copy-outline'} size={15} color={colors.primary} />
                            </Pressable>
                          ) : (
                          <View style={styles.linkActions}>
                            <Pressable style={styles.linkButton} onPress={() => handleCopyCheckInLink(c as PendingCheckIn)}>
                              <Ionicons
                                name={copiedId === c.id ? 'checkmark' : 'link-outline'}
                                size={13}
                                color={colors.onPrimary}
                              />
                              <Text style={styles.linkButtonText}>{copiedId === c.id ? t.dashboardHost.copied : t.dashboardHost.copyLink}</Text>
                            </Pressable>
                            <Pressable
                              style={styles.shareButton}
                              accessibilityRole="button"
                              accessibilityLabel="WhatsApp"
                              disabled={busyId === c.id}
                              onPress={() => handleShareCheckInLink(c as PendingCheckIn)}
                            >
                              <Ionicons name="logo-whatsapp" size={15} color={colors.primary} />
                            </Pressable>
                          </View>
                          )
                        }
                      />
                    </Reveal>
                  );
                })}
                {/* Stays without a check-in link: who and when; the calendar has the rest. */}
                {shownPlain.map((ev, index) => {
                  const property = propertyById[ev.propertyId];
                  const time = checkInTimeLabel(property, lang);
                  return (
                    <Reveal key={ev.id} delay={100 + (shownLinks.length + index) * 30}>
                      <PropertyRow
                        photoUrl={propertyCoverUrl(property, 160)}
                        title={eventGuestName(ev) ?? ev.propertyName}
                        subtitle={`${ev.propertyName}${locationLine(t, property) ? ` · ${locationLine(t, property)}` : ''}`}
                        meta={[
                          ...(time ? [{ icon: 'log-in-outline' as const, label: t.dashboardHost.checkInAt(time), tone: 'success' as const }] : []),
                          ...(canCheckins ? [{ icon: 'link-outline' as const, label: ns.noLink, tone: 'neutral' as const }] : []),
                        ]}
                        onPress={() => router.push('/calendar')}
                      />
                    </Reveal>
                  );
                })}
              </>
            )}

            {hiddenDayCount > 0 && (
              <Pressable style={styles.moreRow} onPress={() => router.push(shownDay.links.length > shownLinks.length ? (guestsHref as any) : '/calendar')}>
                <Text style={styles.moreText}>{t.dashboardHost.moreArrivingSoon(hiddenDayCount)}</Text>
                <Ionicons name="chevron-forward" size={15} color={colors.primary} style={rtlFlip} />
              </Pressable>
            )}
            {checkinDay === 'tomorrow' && dayCheckIns.later > 0 && canCheckins && (
              <Pressable style={styles.moreRow} onPress={() => router.push(guestsHref as any)}>
                <Text style={styles.moreText}>{ns.laterArrivals(dayCheckIns.later)}</Text>
                <Ionicons name="chevron-forward" size={15} color={colors.primary} style={rtlFlip} />
              </Pressable>
            )}

            {/* Dismissing is only low-stakes if it's reversible — one tap
                brings every hidden card back. */}
            {hiddenCount > 0 && (
              <Pressable
                style={styles.moreRow}
                onPress={async () => {
                  setDismissedIds(await clearDismissed());
                  toast.show(t.dashboardHost.hiddenRestored, 'info');
                }}
              >
                <Ionicons name="eye-outline" size={15} color={colors.inkMuted} />
                <Text style={styles.restoreText}>
                  {t.dashboardHost.hiddenCheckIns(hiddenCount)}
                </Text>
              </Pressable>
            )}

            {/* ---------------------------------------------------------- */}
            {/* Checkouts: today or tomorrow                                */}
            {/* ---------------------------------------------------------- */}
            <Reveal delay={120}>
              <SectionHeader
                icon="log-out-outline"
                title={checkoutDay === 'today' ? ns.leavingToday : ns.leavingTomorrow}
              />
              <View style={styles.dayToggle} accessibilityRole="tablist">
                {(['today', 'tomorrow'] as const).map((d) => {
                  const on = checkoutDay === d;
                  const n = d === 'today' ? todayCheckouts.length : tomorrowCheckouts.length;
                  return (
                    <Pressable
                      key={d}
                      onPress={() => setCheckoutDay(d)}
                      style={[styles.dayToggleItem, on && styles.dayToggleItemOn]}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: on }}
                    >
                      <View style={styles.dayToggleInner}>
                        <Ionicons name="log-out-outline" size={15} color={on ? colors.warning : colors.inkFaint} style={rtlFlip} />
                        <Text style={[styles.dayToggleText, on && styles.dayToggleTextOn]}>
                          {(d === 'today' ? t.relativeDate.today : t.relativeDate.tomorrow) + ` · ${n}`}
                        </Text>
                        {(() => {
                          const a = alertsOf(d === 'today' ? todayCheckouts : tomorrowCheckouts);
                          return a.turnovers + a.lates > 0 ? <View style={[styles.alertDot, a.turnovers === 0 && { backgroundColor: colors.accent }]} /> : null;
                        })()}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </Reveal>

            {shownAlerts.turnovers + shownAlerts.lates > 0 && (
              <View style={[styles.alertBanner, shownAlerts.turnovers === 0 && styles.alertBannerLate]} accessibilityRole="alert">
                <Ionicons name={shownAlerts.turnovers ? 'flash' : 'time-outline'} size={18} color={shownAlerts.turnovers ? colors.danger : colors.warning} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.alertTitle}>
                    {(checkoutDay === 'today' ? co.alertToday : co.alertTomorrow) +
                      ': ' +
                      [shownAlerts.turnovers ? co.turnovers(shownAlerts.turnovers) : null, shownAlerts.lates ? co.lates(shownAlerts.lates) : null]
                        .filter(Boolean)
                        .join(' · ')}
                  </Text>
                  <Text style={typography.caption}>{co.alertHint}</Text>
                </View>
              </View>
            )}

            {shownCheckouts.length === 0 ? (
              <View style={styles.emptyLine}>
                <Ionicons name="checkmark-circle-outline" size={16} color={colors.inkFaint} />
                <Text style={styles.emptyLineText}>{checkoutDay === 'today' ? t.dashboardHost.noCheckoutsToday : t.dashboardHost.noCheckoutsTomorrow}</Text>
              </View>
            ) : (
              shownCheckouts.slice(0, TOMORROW_LIMIT).map((item, index) => (
                <Reveal key={`${checkoutDay}-${item.propertyId}-${index}`} delay={140 + index * 30}>
                  <PropertyRow
                    photoUrl={item.photoUrl}
                    title={item.propertyName}
                    subtitle={[eventGuestName(item.event), item.location].filter(Boolean).join(' · ')}
                    tags={checkoutTags(item)}
                    onPress={() => setOpenCheckout(item)}
                  />
                </Reveal>
              ))
            )}

            {shownCheckouts.length > TOMORROW_LIMIT && (
              <Pressable style={styles.moreRow} onPress={() => router.push('/calendar')}>
                <Text style={styles.moreText}>{t.dashboardHost.moreCheckingOut(shownCheckouts.length - TOMORROW_LIMIT)}</Text>
                <Ionicons name="chevron-forward" size={15} color={colors.primary} style={rtlFlip} />
              </Pressable>
            )}

            {/* ---------------------------------------------------------- */}
            {/* All apartments                                              */}
            {/* ---------------------------------------------------------- */}
            <Reveal delay={160} onLayout={(e) => { allApartmentsTop.current = e.nativeEvent.layout.y; }}>
              <SectionHeader icon="business-outline" title={ns.apartmentsToday} />
            </Reveal>

            <View style={styles.filterRow}>
              <FilterDropdown
                value={allFilter}
                onChange={setAllFilter}
                options={[
                  { value: 'ALL', label: t.dashboardHost.allStatuses(overview.length) },
                  { value: 'READY', label: t.propertyStatus.READY },
                  { value: 'NEEDS_CLEANING', label: t.propertyStatus.NEEDS_CLEANING },
                  { value: 'IN_PROGRESS', label: t.propertyStatus.IN_PROGRESS },
                  { value: 'OCCUPIED', label: t.propertyStatus.OCCUPIED },
                ]}
              />
            </View>

            {filteredAll.length === 0 ? (
              <EmptyState icon="business-outline" message={t.dashboardHost.noPropertiesWithStatus} />
            ) : (
              filteredAll.map((item, index) => (
                <Reveal key={item.property.id} delay={180 + Math.min(index, 8) * 25}>
                  <PropertyRow
                    photoUrl={propertyCoverUrl(item.property, 160)}
                    title={item.property.name}
                    subtitle={locationLine(t, item.property)}
                    // Under the name rather than beside it: beside, the tag
                    // left the name a third of the row and cut it to "Riad m…".
                    tags={[
                      {
                        label: [t.propertyStatus[item.status], dayLineOf(item)].filter(Boolean).join(' · '),
                        // Staying green, to clean amber, ready blue, cleaning under way neutral.
                        tone:
                          item.status === 'OCCUPIED'
                            ? 'success'
                            : item.status === 'NEEDS_CLEANING'
                              ? 'accent'
                              : item.status === 'READY'
                                ? 'info'
                                : 'neutral',
                      },
                    ]}
                    onPress={() => router.push(`/host/property/${item.property.id}`)}
                  />
                </Reveal>
              ))
            )}

            {/* Marking a property ready is the one action worth keeping on
                Home — it's how a host clears the "not ready" list once a
                cleaning they did themselves is done. */}
            {allFilter === 'NEEDS_CLEANING' && filteredAll.length > 0 && (
              <View style={styles.markReadyHint}>
                <Text style={typography.caption}>{t.dashboardHost.markReadyHint}</Text>
                <View style={styles.markReadyRow}>
                  {filteredAll.slice(0, 4).map((item) => (
                    <Pressable
                      key={item.property.id}
                      style={styles.markReadyChip}
                      disabled={busyId === item.property.id}
                      onPress={() => handleMarkReady(item.property.id, item.property.name)}
                    >
                      <PropertyThumb photoUrl={propertyCoverUrl(item.property, 80)} size={20} />
                      <Text style={styles.markReadyText} numberOfLines={1}>
                        {busyId === item.property.id ? '…' : item.property.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* ------------------------------------------------------------- */}
      {/* Notifications                                                  */}
      {/* ------------------------------------------------------------- */}
      <AddSheet visible={addOpen} onClose={() => setAddOpen(false)} />
      <Modal visible={notifOpen} transparent animationType="fade" onRequestClose={() => setNotifOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setNotifOpen(false)}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            <View style={styles.notifHeader}>
              <Text style={typography.h2}>{t.dashboardHost.notifications}</Text>
              {unread > 0 && (
                <Pressable onPress={markAllRead} hitSlop={8}>
                  <Text style={styles.notifMarkAll}>{t.dashboardHost.markAllRead}</Text>
                </Pressable>
              )}
              <Pressable onPress={() => setNotifOpen(false)} hitSlop={12} accessibilityRole="button" accessibilityLabel={a11y.close}>
                <Ionicons name="close" size={22} color={colors.inkFaint} />
              </Pressable>
            </View>

            {notifications.length === 0 ? (
              <View style={styles.notifEmpty}>
                <Ionicons name="notifications-off-outline" size={26} color={colors.inkFaint} />
                <Text style={[typography.bodyMuted, { marginTop: spacing.sm, textAlign: 'center' }]}>
                  {t.dashboardHost.notificationsEmpty}
                </Text>
              </View>
            ) : (
              <ScrollView showsVerticalScrollIndicator={false} style={styles.sheetScroll}>
                {notifications.map((item) => {
                  const isUnread = !seenIds.includes(item.id);
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => openNotification(item)}
                      style={[styles.notifRow, isUnread && styles.notifRowUnread]}
                    >
                      {item.photoUrl ? (
                        <PropertyThumb photoUrl={item.photoUrl} size={42} />
                      ) : (
                        <ToneIcon icon={item.icon} tone={item.tone} size={42} />
                      )}
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.notifTitle, isUnread && { fontWeight: '700' }]} numberOfLines={2}>
                          {item.title}
                        </Text>
                        <Text style={typography.caption} numberOfLines={2}>
                          {item.body}
                        </Text>
                        <Text style={styles.notifWhen}>{notificationTime(item.at, t)}</Text>
                      </View>
                      {isUnread && <View style={styles.notifDot} />}
                      <Ionicons name="chevron-forward" size={15} color={colors.inkFaint} style={rtlFlip} />
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------- */}
      {/* Reservation card                                               */}
      {/* ------------------------------------------------------------- */}
      <Modal
        visible={!!openCheckIn}
        transparent
        animationType="fade"
        onRequestClose={() => setOpenCheckIn(null)}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenCheckIn(null)}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            {openCheckIn &&
              (() => {
                const property = propertyById[openCheckIn.propertyId];
                const status = overview.find((o) => o.property.id === openCheckIn.propertyId)?.status;
                const time = checkInTimeLabel(property, lang);
                return (
                  <ScrollView showsVerticalScrollIndicator={false} style={styles.sheetScroll}>
                    {/* The page's own banner is behind this sheet. */}
                    {error && <ErrorBanner message={error} />}
                    <View style={styles.sheetHeader}>
                      <PropertyThumb photoUrl={propertyCoverUrl(property, 200)} size={64} />
                      <View style={{ flex: 1 }}>
                        <Text style={typography.h2} numberOfLines={2}>
                          {guestLabel(openCheckIn, t)}
                        </Text>
                        <Text style={typography.bodyMuted} numberOfLines={1}>
                          {openCheckIn.property.name}
                        </Text>
                        {locationLine(t, property) ? (
                          <Text style={typography.caption}>{locationLine(t, property)}</Text>
                        ) : null}
                      </View>
                      <Pressable onPress={() => setOpenCheckIn(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel={a11y.close}>
                        <Ionicons name="close" size={22} color={colors.inkFaint} />
                      </Pressable>
                    </View>

                    {isPro && (
                      <View style={styles.sheetStatusRow}>
                        <Text style={typography.caption}>{cs.linkTitle}</Text>
                        {openCheckIn.checkInLinkSentAt ? (
                          <StatusBadge label={cs.stepSent(new Date(openCheckIn.checkInLinkSentAt).toLocaleString(dateLocale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} tone="accent" />
                        ) : linkState(openCheckIn, property) === 'willSend' ? (
                          <StatusBadge label={cs.willSend} tone="neutral" />
                        ) : openCheckIn.checkInLinkSendError ? (
                          <Text style={[typography.caption, { color: colors.danger, fontWeight: '600' }]}>{cs.sendFailed}</Text>
                        ) : (
                          <StatusBadge label={cs.stepNotSent} tone="neutral" />
                        )}
                      </View>
                    )}

                    {isPro && openCheckIn.checkInReminderSentAt && (
                      <View style={styles.sheetStatusRow}>
                        <Text style={typography.caption}> </Text>
                        <StatusBadge label={cs.reminderSent(new Date(openCheckIn.checkInReminderSentAt).toLocaleString(dateLocale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))} tone="accent" />
                      </View>
                    )}

                    {status && (
                      <View style={styles.sheetStatusRow}>
                        <Text style={typography.caption}>{t.dashboardHost.sheetPropertyStatus}</Text>
                        <StatusBadge label={t.propertyStatus[status]} tone={PROPERTY_STATUS_TONE[status]} />
                      </View>
                    )}

                    <View style={styles.sheetFacts}>
                      <SheetFact
                        icon="log-in-outline"
                        label={t.dashboardHost.sheetArrives}
                        value={`${arrivalPhrase(openCheckIn.expectedCheckIn, t, lang)}${time ? ` · ${time}` : ''}`}
                      />
                      <SheetFact
                        icon="log-out-outline"
                        label={t.dashboardHost.sheetLeaves}
                        value={new Date(openCheckIn.expectedCheckOut).toLocaleDateString(dateLocale(lang), {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          timeZone: 'UTC', // calendar date — see the note on `arriving` above
                        })}
                      />
                      <SheetFact icon="moon-outline" label={t.dashboardHost.sheetLengthOfStay} value={stayLabel(openCheckIn, t)} />
                      <View style={styles.fact}>
                        <View style={styles.factIcon}>
                          <Ionicons name="people-outline" size={15} color={colors.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={typography.caption}>{t.dashboardHost.sheetGuests}</Text>
                          <Text style={styles.factValue}>
                            {t.common.guestsCount(openCheckIn.guestCount || 1)}
                          </Text>
                        </View>
                        {/* Editable here because this is the number the
                            guest's own form is capped at — see handleGuestCount. */}
                        <View style={styles.stepper}>
                          <Pressable
                            style={styles.stepperButton}
                            disabled={guestBusy || (openCheckIn.guestCount || 1) <= 1}
                            onPress={() => handleGuestCount(openCheckIn, (openCheckIn.guestCount || 1) - 1)}
                            accessibilityRole="button"
                            accessibilityLabel={a11y.fewer}
                          >
                            <Ionicons
                              name="remove"
                              size={16}
                              color={(openCheckIn.guestCount || 1) <= 1 ? colors.inkFaint : colors.primary}
                            />
                          </Pressable>
                          <Pressable
                            style={styles.stepperButton}
                            disabled={guestBusy || (openCheckIn.guestCount || 1) >= 30}
                            onPress={() => handleGuestCount(openCheckIn, (openCheckIn.guestCount || 1) + 1)}
                            accessibilityRole="button"
                            accessibilityLabel={a11y.more}
                          >
                            <Ionicons name="add" size={16} color={colors.primary} />
                          </Pressable>
                        </View>
                      </View>
                    </View>

                    <Text style={[typography.h3, { marginTop: spacing.lg }]}>{t.dashboardHost.timingRequestsTitle}</Text>
                    <Text style={typography.caption}>
                      {t.dashboardHost.timingRequestsSubtitle}
                    </Text>

                    {!('earlyCheckInTime' in openCheckIn) ? (
                      // An API without the time fields (they come back as null
                      // once it has them) refuses them outright: keep the
                      // yes/no switches until then.
                      <>
                        <View style={styles.switchRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={typography.body}>{t.dashboardHost.earlyCheckIn}</Text>
                            <Text style={typography.caption}>{time ? t.dashboardHost.arrivingBefore(time) : t.dashboardHost.arrivingBeforeUsual}</Text>
                          </View>
                          <Switch
                            value={!!openCheckIn.earlyCheckInRequested}
                            disabled={timingBusy}
                            onValueChange={(v) => handleTimingFlag(openCheckIn, 'earlyCheckInRequested', v)}
                            trackColor={{ true: colors.primary }}
                          />
                        </View>
                        <View style={styles.switchRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={typography.body}>{t.dashboardHost.lateCheckout}</Text>
                            <Text style={typography.caption}>{t.dashboardHost.leavingAfterUsual}</Text>
                          </View>
                          <Switch
                            value={!!openCheckIn.lateCheckOutRequested}
                            disabled={timingBusy}
                            onValueChange={(v) => handleTimingFlag(openCheckIn, 'lateCheckOutRequested', v)}
                            trackColor={{ true: colors.primary }}
                          />
                        </View>
                      </>
                    ) : (() => {
                      // Early: from 06:00 to just before the property's usual
                      // check-in; late: from just after its usual checkout.
                      const stdIn = property?.checkInTime?.trim() || '15:00';
                      const stdOut = property?.checkOutTime?.trim() || '11:00';
                      // A property with unusual standard times (check-out at
                      // 23:00) would leave one choice or none: then offer the
                      // usual range instead.
                      const atLeast4 = (slots: string[], fallback: string[]) => (slots.length >= 4 ? slots : fallback);
                      const earlySlots = atLeast4(
                        timeSlots('06:00', shiftTime(stdIn, -30), openCheckIn.earlyCheckInTime),
                        timeSlots('06:00', '14:30', openCheckIn.earlyCheckInTime),
                      );
                      const lateSlots = atLeast4(
                        timeSlots(shiftTime(stdOut, 30), '23:30', openCheckIn.lateCheckOutTime),
                        timeSlots('11:30', '23:30', openCheckIn.lateCheckOutTime),
                      );
                      return (
                        <>
                          <TimeRequestRow
                            label={t.dashboardHost.earlyCheckIn}
                            hint={time ? t.dashboardHost.arrivingBefore(time) : t.dashboardHost.arrivingBeforeUsual}
                            value={openCheckIn.earlyCheckInTime}
                            slots={earlySlots}
                            notAsked={t.dashboardHost.notAsked}
                            clearLabel={t.dashboardHost.noTimeRequest}
                            disabled={timingBusy}
                            onChange={(v) => handleTiming(openCheckIn, 'early', v)}
                          />
                          <TimeRequestRow
                            label={t.dashboardHost.lateCheckout}
                            hint={t.dashboardHost.leavingAfterUsual}
                            value={openCheckIn.lateCheckOutTime}
                            slots={lateSlots}
                            notAsked={t.dashboardHost.notAsked}
                            clearLabel={t.dashboardHost.noTimeRequest}
                            disabled={timingBusy}
                            onChange={(v) => handleTiming(openCheckIn, 'late', v)}
                          />
                        </>
                      );
                    })()}

                    {openCheckIn.timingRequestNote ? (
                      <Text style={[typography.caption, { marginTop: spacing.xs }]}>
                        {t.dashboardHost.note(openCheckIn.timingRequestNote)}
                      </Text>
                    ) : null}

                    {openCheckIn.guestPhone && (
                      <Button
                        label={t.dashboardHost.messageGuestWhatsApp}
                        onPress={() => handleMessageGuestWhatsApp(openCheckIn)}
                        variant="secondary"
                        style={{ marginTop: spacing.lg }}
                      />
                    )}
                    <Button
                      label={copiedId === openCheckIn.id ? t.dashboardHost.copiedExclaim : t.dashboardHost.copyCheckInLink}
                      onPress={() => handleCopyCheckInLink(openCheckIn)}
                      style={{ marginTop: openCheckIn.guestPhone ? spacing.sm : spacing.lg }}
                    />
                    <SendLinkOnChannel
                      reservationId={openCheckIn.externalReservationId}
                      message={checkInCopyMessage(t, lang, { propertyName: openCheckIn.property.name, checkIn: openCheckIn.expectedCheckIn }, resolveCheckInUrl(openCheckIn.token))}
                      style={{ marginTop: spacing.sm }}
                    />
                    <Button
                      label={busyId === openCheckIn.id ? t.dashboardHost.opening : t.dashboardHost.shareViaWhatsApp}
                      onPress={() => handleShareCheckInLink(openCheckIn)}
                      loading={busyId === openCheckIn.id}
                      variant="outline"
                      style={{ marginTop: spacing.sm }}
                    />
                    <Button
                      label={t.dashboardHost.openProperty}
                      variant="outline"
                      onPress={() => {
                        const id = openCheckIn.propertyId;
                        setOpenCheckIn(null);
                        router.push(`/host/property/${id}`);
                      }}
                      style={{ marginTop: spacing.sm }}
                    />
                  </ScrollView>
                );
              })()}
          </View>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------- */}
      {/* Tomorrow's checkout detail card                                */}
      {/* ------------------------------------------------------------- */}
      <Modal
        visible={!!openCheckout}
        transparent
        animationType="fade"
        onRequestClose={() => setOpenCheckout(null)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setOpenCheckout(null)}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            {openCheckout &&
              (() => {
                const property = propertyById[openCheckout.propertyId];
                const outTime = checkOutTimeLabel(property, lang);
                const inTime = checkInTimeLabel(property, lang);
                const { event, incomingEvent } = openCheckout;
                return (
                  <ScrollView showsVerticalScrollIndicator={false} style={styles.sheetScroll} keyboardShouldPersistTaps="handled">
                    <View style={styles.sheetHeader}>
                      <PropertyThumb photoUrl={openCheckout.photoUrl} size={64} />
                      <View style={{ flex: 1 }}>
                        <Text style={typography.h2} numberOfLines={2}>
                          {openCheckout.propertyName}
                        </Text>
                        {openCheckout.location ? (
                          <Text style={typography.caption}>{openCheckout.location}</Text>
                        ) : null}
                      </View>
                      <Pressable onPress={() => setOpenCheckout(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel={a11y.close}>
                        <Ionicons name="close" size={22} color={colors.inkFaint} />
                      </Pressable>
                    </View>

                    {extending ? (
                      <View style={{ marginTop: spacing.lg }}>
                        <ExtendPanel
                          event={event}
                          onBack={() => setExtending(false)}
                          onDone={() => {
                            setOpenCheckout(null);
                            load();
                          }}
                        />
                      </View>
                    ) : (
                    <>
                    {openCheckout.turnover && (
                      <View style={styles.sheetStatusRow}>
                        <Text style={typography.caption}>{t.dashboardHost.turnaround}</Text>
                        <StatusTag label={t.dashboardHost.sameDayTurnover} tone="danger" icon="flash" />
                      </View>
                    )}

                    <View style={styles.sheetFacts}>
                      <SheetFact
                        icon="log-out-outline"
                        label={t.dashboardHost.checkoutTag}
                        value={`${arrivalPhrase(event.endDate, t, lang)}${outTime ? ` · ${outTime}` : ''}`}
                      />
                      <SheetFact
                        icon="people-outline"
                        label={t.dashboardHost.departingGuests}
                        value={t.common.guestsCount(event.guestCount || 1)}
                      />
                      {event.lateCheckOutRequested && (
                        <SheetFact
                          icon="time-outline"
                          label={t.dashboardHost.lateCheckoutRequested}
                          value={event.lateCheckOutTime ? formatClock(event.lateCheckOutTime, lang) : t.dashboardHost.yes}
                        />
                      )}
                    </View>

                    {event.timingRequestNote ? (
                      <Text style={[typography.caption, { marginTop: spacing.xs }]}>
                        {t.dashboardHost.note(event.timingRequestNote)}
                      </Text>
                    ) : null}

                    {incomingEvent && (
                      <>
                        <Text style={[typography.h3, { marginTop: spacing.lg }]}>{t.dashboardHost.nextGuestSameDay}</Text>
                        <View style={styles.sheetFacts}>
                          <SheetFact
                            icon="log-in-outline"
                            label={t.dashboardHost.sheetArrives}
                            value={`${arrivalPhrase(incomingEvent.date, t, lang)}${inTime ? ` · ${inTime}` : ''}`}
                          />
                          <SheetFact
                            icon="people-outline"
                            label={t.dashboardHost.arrivingGuests}
                            value={t.common.guestsCount(incomingEvent.guestCount || 1)}
                          />
                          {incomingEvent.earlyCheckInRequested && (
                            <SheetFact
                              icon="time-outline"
                              label={t.dashboardHost.earlyCheckInRequested}
                              value={incomingEvent.earlyCheckInTime ? formatClock(incomingEvent.earlyCheckInTime, lang) : t.dashboardHost.yes}
                            />
                          )}
                        </View>
                        {incomingEvent.timingRequestNote ? (
                          <Text style={[typography.caption, { marginTop: spacing.xs }]}>
                            {t.dashboardHost.note(incomingEvent.timingRequestNote)}
                          </Text>
                        ) : null}
                      </>
                    )}

                    {/* Not a same-day turnover — show what's coming up
                        instead, once it's back from the lookahead fetch. */}
                    {!openCheckout.turnover && (
                      <>
                        <Text style={[typography.h3, { marginTop: spacing.lg }]}>{t.dashboardHost.afterThisCheckout}</Text>
                        {!followUp || followUp.loading || followUp.propertyId !== openCheckout.propertyId ? (
                          <Text style={typography.bodyMuted}>{t.dashboardHost.checkingWhatsNext}</Text>
                        ) : followUp.next ? (
                          <View style={styles.sheetFacts}>
                            <SheetFact
                              icon="log-in-outline"
                              label={t.dashboardHost.nextGuestArrives}
                              value={arrivalPhrase(followUp.next.date, t, lang)}
                            />
                            <SheetFact
                              icon="people-outline"
                              label={t.dashboardHost.sheetGuests}
                              value={t.common.guestsCount(followUp.next.guestCount || 1)}
                            />
                          </View>
                        ) : followUp.blockedNextDay ? (
                          <StatusTag label={t.dashboardHost.blockedAfterCheckout} tone="neutral" icon="lock-closed-outline" />
                        ) : (
                          <Text style={typography.bodyMuted}>{t.dashboardHost.nothingBookedYet}</Text>
                        )}
                      </>
                    )}

                    {/* Notify the property's default cleaning contact about
                        tomorrow's checkout. Only offered when the backend has
                        a remindable stay for this property with a contact
                        attached; otherwise managers get a pointer to where
                        the contact is set (staff can't change settings). */}
                    {reminder && reminder.propertyId === openCheckout.propertyId && !reminder.loading && (
                      reminder.sent ? (
                        <View style={{ marginTop: spacing.lg }}>
                          <StatusTag label={t.dashboardHost.cleanerNotified} tone="success" icon="checkmark-circle-outline" />
                        </View>
                      ) : reminder.target ? (
                        <Button
                          label={t.dashboardHost.notifyCleaner(reminder.target.contactName)}
                          onPress={handleNotifyCleaner}
                          loading={reminder.sending}
                          style={{ marginTop: spacing.lg }}
                        />
                      ) : isManager && !property?.defaultCleaningContactId ? (
                        <Text style={[typography.caption, { marginTop: spacing.lg }]}>{t.dashboardHost.noCleaningContact}</Text>
                      ) : null
                    )}

                    {canExtendStay(event, todayIso(), has) && (
                      <Button label={xs.extend} variant="outline" onPress={() => setExtending(true)} style={{ marginTop: spacing.lg }} />
                    )}
                    <Button
                      label={t.dashboardHost.openProperty}
                      onPress={() => {
                        const id = openCheckout.propertyId;
                        setOpenCheckout(null);
                        router.push(`/host/property/${id}`);
                      }}
                      style={{ marginTop: spacing.sm }}
                    />
                    <Button
                      label={t.dashboardHost.openPropertyCalendar}
                      variant="outline"
                      onPress={() => {
                        const id = openCheckout.propertyId;
                        setOpenCheckout(null);
                        router.push({ pathname: '/calendar', params: { propertyId: id, at: String(Date.now()) } });
                      }}
                      style={{ marginTop: spacing.sm }}
                    />
                    </>
                    )}
                  </ScrollView>
                );
              })()}
          </View>
        </Pressable>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

/** One labelled fact in the reservation card — icon, caption, value. */
function SheetFact({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.fact}>
      <View style={styles.factIcon}>
        <Ionicons name={icon} size={15} color={colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={typography.caption}>{label}</Text>
        <Text style={styles.factValue}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl },
  todayCard: {
    flexDirection: 'row',
    marginTop: spacing.lg,
    backgroundColor: colors.white,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  stat: { flex: 1, paddingVertical: 14, paddingHorizontal: 12 },
  statDivider: { borderStartWidth: 1, borderStartColor: colors.border },
  statValue: { ...typography.number, fontSize: 26, lineHeight: 32, fontWeight: '600', color: colors.ink },
  statLabel: { ...typography.caption, color: colors.inkMuted, marginTop: 2 },
  linksCard: { marginTop: spacing.md, backgroundColor: colors.white, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  linksHead: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingTop: 12 },
  linksTitle: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  linksRow: { flexDirection: 'row' },
  linksCell: { flex: 1, paddingVertical: 10, paddingHorizontal: 12 },
  linksNum: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  linksValue: { ...typography.number, fontSize: 20, lineHeight: 26, fontWeight: '600', color: colors.ink },
  emptyLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 12,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  emptyLineText: { ...typography.bodyMuted, flex: 1 },
  quickActionPressed: { backgroundColor: colors.surface2 },
  filterRow: { flexDirection: 'row', justifyContent: 'flex-end', marginBottom: spacing.sm },
  dayToggle: { flexDirection: 'row', backgroundColor: colors.surface2, borderRadius: radius.md, padding: 3, marginBottom: spacing.sm, alignSelf: 'flex-start' },
  dayToggleItem: { minHeight: 36, paddingHorizontal: spacing.md, borderRadius: radius.sm, justifyContent: 'center' },
  dayToggleItemOn: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border },
  dayToggleText: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  dayToggleInner: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  alertDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.danger },
  alertBanner: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.dangerBg, marginBottom: spacing.sm },
  alertBannerLate: { backgroundColor: colors.warningBg },
  alertTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  dayToggleTextOn: { color: colors.ink, fontWeight: '600' },
  linkActions: { alignItems: 'flex-end', gap: 6 },
  linkButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  linkButtonText: { fontSize: 11, fontWeight: '700', color: colors.onPrimary },
  viewButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  viewButtonText: { fontSize: 11, fontWeight: '700', color: colors.ink },
  shareButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  moreText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.primary },
  restoreText: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.inkMuted },
  markReadyHint: { marginTop: spacing.sm, gap: spacing.xs },
  markReadyRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  markReadyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 5,
    paddingHorizontal: 8,
    maxWidth: '48%',
  },
  markReadyText: { fontSize: 12, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  notifHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  notifMarkAll: { fontSize: 12, fontWeight: '700', color: colors.primary },
  notifEmpty: { alignItems: 'center', paddingVertical: spacing.xl },
  notifRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.md,
    marginBottom: 2,
  },
  // Unread gets a tint rather than a bold border: the list is mostly unread
  // the first time it's opened, and a row of outlines reads as noise.
  notifRowUnread: { backgroundColor: colors.successBg },
  notifTitle: { ...typography.h3, fontSize: 14, fontWeight: '600' },
  notifWhen: { fontSize: 11, color: colors.inkFaint, marginTop: 2 },
  notifDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.primary },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    maxHeight: '88%',
  },
  // Without flexShrink a ScrollView takes its full content height, overflows
  // the sheet's maxHeight and can't scroll: the bottom actions were cut off.
  sheetScroll: { flexShrink: 1 },
  sheetHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  sheetStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  sheetFacts: { marginTop: spacing.md, gap: spacing.sm },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  factIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: colors.successBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  factValue: { fontSize: 14, fontWeight: '700', color: colors.ink },
  stepper: { flexDirection: 'row', gap: 6 },
  stepperButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

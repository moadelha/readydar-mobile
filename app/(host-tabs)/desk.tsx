import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable, Alert, AppState, Platform } from 'react-native';
import { useFocusEffect, useRouter, Redirect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text, TextInput } from '@/components/text';
import { Screen, ErrorBanner, SkeletonListItem } from '@/components/ui';
import { setChosenProperty } from '@/lib/chosen-property';
import { PropertySelect } from '@/components/PropertySelect';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, BookingPrice, CalendarEvent, HousekeepingBoard, Property, resolveCheckInUrl } from '@/lib/api';
import { useRedesignStrings } from '@/lib/i18n/redesign-strings';
import { useLanguage } from '@/lib/i18n/language-context';
import { useHostelStrings } from '@/lib/i18n/hostel-strings';
import { useDeskStrings, formatMad } from '@/lib/i18n/desk-strings';
import { bookingMoney, bookingTotal } from '@/lib/booking-money';
import { useHostAccess } from '@/lib/access';
import { usePlanConsole } from '@/lib/plan-console';
import { QuickAction } from '@/components/desk-ui';
import { StaySheet } from '@/components/stay-sheet';
import { clearDeskCache, readDeskCache, writeDeskCache } from '@/lib/desk-cache';
import { findStays } from '@/lib/desk-search';
import { addDaysIso, dateLocale, todayIso } from '@/lib/calendar-visuals';
import { collapseRoomGroups, guestNameOf, propertyDay, stayRef, unitLabel } from '@/lib/hostel';
import { checkInCopyMessage } from '@/lib/checkin-message';
import { formatDay } from '@/lib/dates';
import { useToast } from '@/lib/toast';
import { rtlFlip } from '@/lib/rtl';
import { colors, fonts, radius, spacing, typography } from '@/theme';
import {
  ARRIVAL_GROUPS,
  DEPARTURE_GROUPS,
  arrivalGroup,
  arrivalMinutes,
  bedStateOf,
  clockMinutes,
  clockText,
  defaultMode,
  departureGroup,
  nextArrivalStep,
  nextDepartureStep,
  nowMinutes,
  stayKey,
  type ArrivalGroup,
  type BedState,
  type NextStep,
} from '@/lib/desk-day';

/** How often the open Desk asks for the latest list (paused in the background). */
const REFRESH_MS = 60_000;

type Action = 'CHECK_IN' | 'CHECK_OUT' | 'UNDO_CHECK_IN' | 'UNDO_CHECK_OUT';

/**
 * Hostels: today at the front desk — who arrives and who leaves, by
 * booking, with the rooms and beds they take. One tap marks a guest
 * arrived or checked out (checking out turns their beds "to clean" on the
 * Rooms tab). Same data and rules as the web dashboard's front desk.
 * From here staff also add a walk-in or a later stay, register guests with
 * their ID photos, take a payment, and open the cash drawer, the day's
 * meals and activities, and the bed plan.
 */
export default function DeskScreen() {
  const planConsole = usePlanConsole();
  const { session } = useAuth();
  const { t, lang } = useLanguage();
  const s = useHostelStrings();
  const ds = useDeskStrings();
  const router = useRouter();
  const { has } = useHostAccess();
  const toast = useToast();
  const locale = dateLocale(lang);

  const [properties, setProperties] = useState<Property[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [propertyFilter, setPropertyFilter] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [board, setBoard] = useState<HousekeepingBoard | null>(null);
  const rd = useRedesignStrings().desk;
  const canPay = has('CASH_DESK');
  /** What each open stay still owes at the desk; null = unknown (no money access, or not loaded). */
  const [dues, setDues] = useState<Map<string, number> | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [mode, setMode] = useState<'in' | 'out' | null>(null);
  const [showDone, setShowDone] = useState(false);
  /** Ready-to-go guests the desk unticked (not leaving yet). */
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const duesSeq = useRef(0);
  /** Bookings made in another currency: their price in it, and whether the dues leave them out (no rate to MAD). */
  const [foreign, setForeign] = useState<Map<string, { price: Pick<BookingPrice, 'mad' | 'original'>; noRate: boolean }>>(new Map());
  /** Set when the list on screen isn't fresh: the phone's saved copy, or a refresh that failed. */
  const [stale, setStale] = useState<{ at: number; why: 'saved' | 'offline' | 'failed' } | null>(null);
  const [query, setQuery] = useState('');
  const [opened, setOpened] = useState<{ stay: CalendarEvent; extend?: boolean } | null>(null);
  const userId = session?.user.id;
  const live = useRef({ properties: [] as Property[], goodAt: 0, loads: 0, acts: 0, acting: 0, mounted: true, failed: null as 'offline' | 'failed' | null });
  useEffect(() => {
    const l = live.current;
    l.mounted = true;
    return () => {
      l.mounted = false;
    };
  }, []);

  // Open on the phone's saved copy of today while the fresh list loads.
  useEffect(() => {
    if (!userId) return;
    readDeskCache(userId, todayIso()).then((saved) => {
      if (!saved || !live.current.mounted || live.current.goodAt) return;
      live.current.goodAt = saved.savedAt;
      setProperties(saved.properties);
      setEvents(saved.events);
      setBoard(saved.board);
      // The request may already have failed (no network fails at once).
      setStale({ at: saved.savedAt, why: live.current.failed ?? 'saved' });
      setError(null);
      setIsLoading(false);
    });
  }, [userId]);

  const load = useCallback(async (quiet = false) => {
    if (!session) return;
    const l = live.current;
    // A timer tick never piles on a request still running, or on a check-in being saved.
    if (quiet && (l.loads > 0 || l.acting > 0)) return;
    const acts = l.acts;
    let again = false;
    l.loads++;
    if (!quiet) setError(null);
    try {
      // A day either side: each property's "today" follows its own zone,
      // which can be a day off the phone's.
      const today = todayIso();
      const [list, cal, hk] = await Promise.all([
        quiet && l.properties.length ? l.properties : api.properties.listMine(session.accessToken),
        api.properties.getCalendar(addDaysIso(today, -1), addDaysIso(today, 1), session.accessToken),
        // Only the summary uses it: the desk works without.
        api.housekeeping.board(session.accessToken).catch(() => null),
      ]);
      if (!l.mounted) return;
      l.properties = list;
      // Someone was checked in or out while this was loading: it may not include it. Ask again.
      if (acts !== l.acts) {
        again = true;
        return;
      }
      const now = Date.now();
      l.goodAt = now;
      l.failed = null;
      setProperties(list);
      setEvents(cal);
      // A failed rooms call keeps the last known beds.
      setBoard((prev) => hk ?? prev);
      setLoadedAt(now);
      setStale(null);
      setError(null);
      writeDeskCache(session.user.id, today, now, { properties: list, events: cal, board: hk });
    } catch (err) {
      if (!l.mounted) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        // No longer allowed to see the guests: neither here nor in the saved copy.
        l.goodAt = 0;
        setEvents([]);
        setBoard(null);
        setStale(null);
        setError(err.message);
        clearDeskCache();
        return;
      }
      l.failed = err instanceof ApiError ? 'failed' : 'offline';
      // With a list on screen, keep it and say how old it is.
      if (l.goodAt) setStale({ at: l.goodAt, why: l.failed });
      else setError(err instanceof ApiError ? err.message : s.loadError);
    } finally {
      l.loads--;
      if (l.mounted) {
        setIsLoading(false);
        setRefreshing(false);
        if (again) loadRef.current(true);
      }
    }
  }, [session, s]);
  const loadRef = useRef(load);
  loadRef.current = load;

  // Fresh on arrival, then every minute while the Desk is on screen, and at once when the app comes back.
  useFocusEffect(
    useCallback(() => {
      load();
      const tick = () => loadRef.current(true);
      let timer: ReturnType<typeof setInterval> | null = setInterval(tick, REFRESH_MS);
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          tick();
          if (!timer) timer = setInterval(tick, REFRESH_MS);
        } else if (timer) {
          clearInterval(timer);
          timer = null;
        }
      });
      return () => {
        if (timer) clearInterval(timer);
        sub.remove();
      };
    }, [load]),
  );

  const { stays, arrivals, departures, stayingOn } = useMemo(() => {
    const dayOf = new Map(properties.map((p) => [p.id, propertyDay(p.timezone)]));
    const stays = collapseRoomGroups(
      events.filter(
        (e) =>
          e.kind === 'GUEST_STAY' &&
          !e.isBlocked &&
          (e.reservationId || e.checkInId) &&
          (!propertyFilter || e.propertyId === propertyFilter),
      ),
    );
    const todayOf = (e: CalendarEvent) => dayOf.get(e.propertyId) ?? propertyDay();
    // Still to do first; done ones sink to the bottom.
    const byPending = (done: (e: CalendarEvent) => boolean) => (a: CalendarEvent, b: CalendarEvent) =>
      Number(done(a)) - Number(done(b)) || guestNameOf(a).localeCompare(guestNameOf(b));
    const leaving = stays.filter((e) => e.endDate.slice(0, 10) === todayOf(e));
    return {
      stays,
      // Extra nights after a channel stay: the guest is already in, nobody arrives.
      arrivals: stays.filter((e) => e.date.slice(0, 10) === todayOf(e) && !(e.extensionOf && e.checkedInAt)).sort(byPending((e) => !!e.checkedInAt)),
      departures: leaving.filter((e) => !e.extendedTo || e.checkedOutAt).sort(byPending((e) => !!e.checkedOutAt)),
      // Channel dates end today but the guest stays: only listed while they owe money, never to check out.
      stayingOn: leaving.filter((e) => e.extendedTo && !e.checkedOutAt),
    };
  }, [events, properties, propertyFilter]);

  /** Tonight across the shown properties: rooms and beds taken, and still to clean. */
  const tonight = useMemo(() => {
    if (!board) return null;
    const list = board.properties.filter((p) => !propertyFilter || p.propertyId === propertyFilter);
    const units = list.flatMap((p) => p.units);
    if (!units.length) return null;
    return {
      total: units.length,
      taken: units.filter((u) => u.today.stayover || !!u.today.arrival).length,
      toClean: units.filter((u) => u.status === 'DIRTY').length,
    };
  }, [board, propertyFilter]);

  const tzOf = useMemo(() => new Map(properties.map((p) => [p.id, p.timezone])), [properties]);
  const nowOf = (e: CalendarEvent) => nowMinutes(tzOf.get(e.propertyId));
  const dueOf = (e: CalendarEvent) => dues?.get(stayKey(e));

  // Balances of the stays still to settle; again after every reload (a payment made on the pay screen).
  const openStays = useMemo(
    () => [...arrivals.filter((e) => !e.checkedInAt), ...departures.filter((e) => !e.checkedOutAt), ...stayingOn],
    [arrivals, departures, stayingOn],
  );
  const openKey = openStays.map(stayKey).join(',');
  useEffect(() => {
    // Nothing asked for the saved copy: an old balance could send a guest away unpaid.
    if (!session || !canPay || !loadedAt) {
      setDues(null);
      return;
    }
    const seq = ++duesSeq.current;
    if (!openStays.length) {
      setDues(new Map());
      return;
    }
    api.frontDesk
      .balances(openStays.map(stayRef), session.accessToken)
      .then((rows) => {
        if (seq !== duesSeq.current) return;
        setDues(new Map(rows.map((r) => [(r.reservationId ?? r.checkInId) as string, r.due])));
        setForeign(new Map(rows.flatMap((r) => (r.price ? [[(r.reservationId ?? r.checkInId) as string, { price: r.price, noRate: !!r.noRate }] as const] : []))));
      })
      .catch(() => seq === duesSeq.current && setDues(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey, loadedAt, session, canPay]);

  // Mornings open on check-outs, the rest of the day on check-ins (once; the desk can switch).
  useEffect(() => {
    if (mode !== null || isLoading) return;
    const open = departures.filter((e) => !e.checkedOutAt);
    setMode(defaultMode(nowMinutes(properties[0]?.timezone), open.length));
  }, [mode, isLoading, departures, properties]);

  const inView = useMemo(() => {
    const open = arrivals.filter((e) => !e.checkedInAt);
    const rows = open.map((e) => {
      const bed = bedStateOf(e, board);
      return { e, bed, due: dueOf(e), group: arrivalGroup(e, nowOf(e)), at: arrivalMinutes(e) };
    });
    const groups = ARRIVAL_GROUPS.map((g) => ({
      g,
      rows: rows.filter((r) => r.group === g).sort((a, b) => (a.at ?? 9999) - (b.at ?? 9999) || guestNameOf(a.e).localeCompare(guestNameOf(b.e))),
    })).filter((x) => x.rows.length);
    const ready = rows.filter((r) => nextArrivalStep(r.bed, r.due, canPay).kind === 'checkIn' && r.bed.kind !== 'making').length;
    const making = rows.reduce((n, r) => n + (r.bed.kind === 'making' ? r.bed.total - r.bed.made : 0), 0);
    const toTake = rows.reduce((n, r) => n + Math.max(0, r.due ?? 0), 0);
    return { groups, ready, making, toTake, open: open.length, done: arrivals.filter((e) => e.checkedInAt) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivals, board, dues, canPay, tzOf]);

  const outView = useMemo(() => {
    const open = departures.filter((e) => !e.checkedOutAt);
    const rows = [...open, ...stayingOn.filter((e) => (dueOf(e) ?? 0) > 0)].map((e) => ({ e, due: dueOf(e), group: departureGroup(e, dueOf(e)) }));
    const byName = (a: { e: CalendarEvent }, b: { e: CalendarEvent }) => guestNameOf(a.e).localeCompare(guestNameOf(b.e));
    const groups = [...DEPARTURE_GROUPS, 'unknown' as const]
      .map((g) => ({ g, rows: rows.filter((r) => r.group === g).sort(byName) }))
      .filter((x) => x.rows.length);
    const owed = rows.reduce((n, r) => n + Math.max(0, r.due ?? 0), 0);
    const late = rows.filter((r) => r.e.lateCheckOutRequested).length;
    return { groups, owed, late, open: open.length, done: departures.filter((e) => e.checkedOutAt) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [departures, stayingOn, dues]);

  async function act(e: CalendarEvent, action: Action) {
    if (!session) return;
    setBusyId(`${e.id}:${action}`);
    live.current.acting++;
    live.current.acts++;
    try {
      const res = await api.frontDesk.status({ ...stayRef(e), action }, session.accessToken);
      // Every row of the booking moves together (the API updates them all).
      setEvents((prev) =>
        prev.map((x) =>
          (e.groupKey && x.groupKey === e.groupKey) || x.id === e.id
            ? { ...x, checkedInAt: res.checkedInAt, checkedOutAt: res.checkedOutAt }
            : x,
        ),
      );
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : s.actionError, 'error');
    } finally {
      live.current.acting--;
      live.current.acts++;
      setBusyId(null);
    }
  }

  function confirmCheckOutAll(list: CalendarEvent[]) {
    const title = ds.checkOutAllTitle(list.length);
    if (Platform.OS === 'web') {
      // RN-web's Alert does nothing.
      if (typeof window !== 'undefined' && window.confirm(`${title}\n${ds.checkOutAllBody}`)) checkOutAll(list);
      return;
    }
    Alert.alert(title, ds.checkOutAllBody, [
      { text: ds.cancel, style: 'cancel' },
      { text: ds.doCheckOut, onPress: () => checkOutAll(list) },
    ]);
  }

  /** One call per booking, in turn; a failed one stays on the list to try again. */
  async function checkOutAll(list: CalendarEvent[]) {
    if (!session || bulkBusy) return;
    setBulkBusy(true);
    live.current.acting++;
    live.current.acts++;
    let done = 0;
    for (const e of list) {
      try {
        const res = await api.frontDesk.status({ ...stayRef(e), action: 'CHECK_OUT' }, session.accessToken);
        done++;
        setEvents((prev) =>
          prev.map((x) =>
            (e.groupKey && x.groupKey === e.groupKey) || x.id === e.id ? { ...x, checkedInAt: res.checkedInAt, checkedOutAt: res.checkedOutAt } : x,
          ),
        );
      } catch {
        // Counted below.
      }
    }
    live.current.acting--;
    live.current.acts++;
    setBulkBusy(false);
    toast.show(done === list.length ? ds.checkOutAllDone(done) : ds.checkOutAllSome(done, list.length), done === list.length ? undefined : 'error');
  }

  function runStep(e: CalendarEvent, step: NextStep) {
    if (step.kind === 'pickBed') router.push('/host/beds');
    else if (step.kind === 'pay') router.push({ pathname: '/host/desk/pay', params: { ...stayRef(e), name: guestNameOf(e) } });
    else act(e, step.kind === 'checkIn' ? 'CHECK_IN' : 'CHECK_OUT');
  }

  const money = (n: number) => formatMad(n, lang);
  /** What a stay owes, in the booking's own currency first. Null: nothing. */
  function owedText(e: CalendarEvent, due: number) {
    const f = foreign.get(stayKey(e));
    if (due > 0) return bookingMoney(due, f?.price, lang);
    return f?.noRate ? bookingTotal(f.price, lang) : null;
  }

  async function copyMessage(e: CalendarEvent) {
    if (!e.checkInToken) return;
    await Clipboard.setStringAsync(
      checkInCopyMessage(t, lang, { propertyName: e.propertyName, checkIn: e.date }, resolveCheckInUrl(e.checkInToken)),
    );
    toast.show(t.calendarHost.checkInLinkCopied);
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });

  /** "Dorm 6 · Bed 3, Bed 4" */
  function roomsLine(e: CalendarEvent) {
    const units = [...new Set(e.roomUnits ?? [])].map((n) => unitLabel(n, e.roomTypeKind, s)).join(', ');
    return [e.roomTypeName, units].filter(Boolean).join(' · ');
  }

  function sourceLine(e: CalendarEvent) {
    if (e.walkIn) return s.walkIn;
    if (e.source === 'MANUAL') return s.offline;
    if (e.channelName) return e.channelName;
    return e.source ? t.sourceLabel[e.source as keyof typeof t.sourceLabel] ?? null : null;
  }

  function arrivalChips(e: CalendarEvent, bed: BedState, due: number | undefined) {
    const chips: { tone: Tone; label: string }[] = [];
    const room = e.roomTypeKind === 'PRIVATE';
    if (bed.kind === 'ready') chips.push({ tone: 'ok', label: room ? ds.roomReady : ds.bedReady });
    else if (bed.kind === 'making') chips.push({ tone: 'warn', label: bed.total > 1 ? ds.bedsMade(bed.made, bed.total) : ds.bedMaking });
    else if (bed.kind === 'none') chips.push({ tone: 'bad', label: ds.noBed });
    const owed = due !== undefined ? owedText(e, due) : null;
    if (due !== undefined) chips.push(owed ? { tone: 'warn', label: ds.atDesk(owed) } : { tone: 'ok', label: ds.paidChip });
    if (e.checkInId) chips.push(e.checkInStatus === 'SUBMITTED' ? { tone: 'ok', label: ds.idFilled } : { tone: 'warn', label: ds.idMissing });
    return chips;
  }

  function departureChips(e: CalendarEvent, due: number | undefined) {
    const chips: { tone: Tone; label: string }[] = [];
    const owed = due !== undefined ? owedText(e, due) : null;
    if (due !== undefined) chips.push(owed ? { tone: 'bad', label: ds.owes(owed) } : { tone: 'ok', label: ds.paidChip });
    if (e.extendedTo) chips.push({ tone: 'info', label: ds.staysUntil(formatDay(e.extendedTo, lang, { utc: true })) });
    else if (e.lateCheckOutRequested) {
      const at = clockMinutes(e.lateCheckOutTime);
      chips.push({ tone: 'info', label: at !== null ? ds.lateOut(clockText(at)) : ds.lateOutNoTime });
    }
    return chips;
  }

  /** A stay still to settle: who, where, what's missing, and one button for the next step. */
  function renderOpenRow(e: CalendarEvent, kind: 'arrival' | 'departure', info: { bed?: BedState; due?: number; late?: boolean; primary?: boolean }) {
    const step = kind === 'arrival' ? nextArrivalStep(info.bed ?? { kind: 'unknown', made: 0, total: 0 }, info.due, canPay) : nextDepartureStep(info.due, canPay);
    const at = kind === 'arrival' ? arrivalMinutes(e) : e.lateCheckOutRequested ? clockMinutes(e.lateCheckOutTime) : null;
    const chips = kind === 'arrival' ? arrivalChips(e, info.bed!, info.due) : departureChips(e, info.due);
    const action: Action = kind === 'arrival' ? 'CHECK_IN' : 'CHECK_OUT';
    const busy = busyId === `${e.id}:${action}`;
    const detailsMissing = kind === 'arrival' && !!e.checkInId && e.checkInStatus !== 'SUBMITTED';
    // One main button on the screen: the next guest who is ready. The others are outlined.
    const filled = !!info.primary && (step.kind === 'checkIn' || step.kind === 'checkOut');
    const showPay = canPay && step.kind !== 'pay' && (info.due !== 0 || !!foreign.get(stayKey(e))?.noRate);
    const label =
      step.kind === 'pickBed' ? ds.doPickBed : step.kind === 'pay' ? ds.doTake(money(step.amount)) : step.kind === 'checkIn' ? ds.doCheckIn : ds.doCheckOut;
    const meta = [sourceLine(e), roomsLine(e)].filter(Boolean).join(' · ');

    return (
      <View style={styles.rowWrap}>
        <Pressable onPress={() => setOpened({ stay: e })} accessibilityRole="button" accessibilityLabel={ds.openStay(guestNameOf(e))}>
          <View style={styles.rowTop}>
            <Text style={styles.name} numberOfLines={1}>
              {guestNameOf(e)}
            </Text>
            {at !== null ? <Text style={[styles.time, info.late && { color: colors.dangerStrong }]}>{clockText(at)}</Text> : null}
          </View>
          {meta ? (
            <Text style={styles.meta} numberOfLines={2}>
              {meta}
            </Text>
          ) : null}
        </Pressable>
        {chips.length > 0 && (
          <View style={styles.chips}>
            {chips.map((c) => (
              <StatusChip key={c.label} tone={c.tone} label={c.label} />
            ))}
          </View>
        )}
        <Pressable
          onPress={() => runStep(e, step)}
          disabled={busy}
          style={({ pressed }) => [styles.stepButton, filled ? styles.stepFilled : styles.stepOutline, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={`${label} · ${guestNameOf(e)}`}
        >
          {step.kind === 'checkIn' || step.kind === 'checkOut' ? (
            <Ionicons name={kind === 'arrival' ? 'log-in-outline' : 'log-out-outline'} size={18} color={filled ? colors.onPrimary : colors.ink} />
          ) : null}
          <Text style={[styles.stepText, filled ? { color: colors.onPrimary } : { color: colors.ink }]}>{busy ? '…' : label}</Text>
        </Pressable>
        {(detailsMissing || showPay || kind === 'departure') && (
          <View style={styles.links}>
            {detailsMissing && e.checkInId && has('CHECKINS') ? (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/host/desk/register', params: { checkInId: e.checkInId!, name: guestNameOf(e), count: String(e.guestCount || 1) } })
                }
                style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole="button"
                accessibilityLabel={ds.registerAtDesk}
              >
                <Ionicons name="id-card-outline" size={15} color={colors.green700} />
                <Text style={styles.pillText}>{ds.shortRegister}</Text>
              </Pressable>
            ) : null}
            {detailsMissing && e.checkInToken ? (
              <Pressable
                onPress={() => copyMessage(e)}
                style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole="button"
                accessibilityLabel={s.copyMessage}
              >
                <Ionicons name="copy-outline" size={15} color={colors.green700} />
                <Text style={styles.pillText}>{ds.shortCopy}</Text>
              </Pressable>
            ) : null}
            {showPay ? (
              <Pressable
                onPress={() => router.push({ pathname: '/host/desk/pay', params: { ...stayRef(e), name: guestNameOf(e) } })}
                style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole="button"
                accessibilityLabel={ds.takePayment}
              >
                <Ionicons name="cash-outline" size={15} color={colors.green700} />
                <Text style={styles.pillText}>{ds.shortPay}</Text>
              </Pressable>
            ) : null}
            {kind === 'departure' ? (
              <Pressable
                onPress={() => setOpened({ stay: e, extend: true })}
                style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole="button"
                accessibilityLabel={`${ds.extend} · ${guestNameOf(e)}`}
              >
                <Ionicons name="calendar-outline" size={15} color={colors.green700} />
                <Text style={styles.pillText}>{ds.extend}</Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    );
  }

  /** Arrived / gone: when, and Undo. */
  function renderDoneRow(e: CalendarEvent, kind: 'arrival' | 'departure') {
    const doneAt = kind === 'arrival' ? e.checkedInAt : e.checkedOutAt;
    const action: Action = kind === 'arrival' ? 'UNDO_CHECK_IN' : 'UNDO_CHECK_OUT';
    const busy = busyId === `${e.id}:${action}`;
    return (
      <View style={[styles.doneRow]}>
        <Pressable onPress={() => setOpened({ stay: e })} style={{ flex: 1, minWidth: 0 }} accessibilityRole="button" accessibilityLabel={ds.openStay(guestNameOf(e))}>
          <Text style={[styles.name, { color: colors.inkMuted }]} numberOfLines={1}>
            {guestNameOf(e)}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {doneAt ? (kind === 'arrival' ? s.arrivedAt(time(doneAt)) : s.leftAt(time(doneAt))) : ''}
            {roomsLine(e) ? ` · ${roomsLine(e)}` : ''}
          </Text>
        </Pressable>
        <Pressable onPress={() => act(e, action)} disabled={busy} hitSlop={8} style={styles.undo} accessibilityRole="button">
          <Text style={styles.undoText}>{busy ? '…' : s.undo}</Text>
        </Pressable>
      </View>
    );
  }

  function groupLabel(g: ArrivalGroup | 'owes' | 'late' | 'ready' | 'unknown', kind: 'arrival' | 'departure') {
    if (kind === 'arrival') return { late: ds.groupLate, soon: ds.groupSoon, later: ds.groupLater, noTime: ds.groupNoTime }[g as ArrivalGroup];
    return { owes: ds.groupOwes, late: ds.groupLateOut, ready: ds.groupReady, unknown: ds.groupUnknown }[g as 'owes' | 'late' | 'ready' | 'unknown'];
  }

  function renderGroupHead(label: string, count: number, alarm: boolean) {
    return (
      <View style={styles.groupHead}>
        <Text style={[styles.groupLabel, alarm && { color: colors.dangerStrong }]}>{label}</Text>
        <Text style={styles.groupCount}>{count}</Text>
      </View>
    );
  }

  function renderDoneToggle(list: CalendarEvent[], kind: 'arrival' | 'departure') {
    if (!list.length) return null;
    return (
      <>
        <Pressable onPress={() => setShowDone((v) => !v)} style={styles.doneToggle} accessibilityRole="button">
          <Text style={styles.doneToggleText}>{showDone ? ds.hideDone : kind === 'arrival' ? ds.showIn(list.length) : ds.showOut(list.length)}</Text>
        </Pressable>
        {showDone && (
          <View style={styles.list}>
            {list.map((e, i) => (
              <View key={e.id} style={i > 0 && styles.divider}>
                {renderDoneRow(e, kind)}
              </View>
            ))}
          </View>
        )}
      </>
    );
  }

  function renderArrivals() {
    const firstReady = inView.groups.flatMap((x) => x.rows).find((r) => nextArrivalStep(r.bed, r.due, canPay).kind === 'checkIn')?.e.id;
    if (!arrivals.length) return <Text style={[typography.bodyMuted, styles.emptyText]}>{s.noArrivals}</Text>;
    return (
      <>
        <Text style={styles.prepLine}>
          {[ds.sumReady(inView.ready), inView.making ? ds.sumMaking(inView.making) : null, dues && inView.toTake > 0 ? ds.sumToTake(money(inView.toTake)) : null]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        {inView.open === 0 && <Text style={[typography.bodyMuted, styles.emptyText]}>{ds.allIn}</Text>}
        {inView.groups.map(({ g, rows }) => (
          <View key={g}>
            {renderGroupHead(groupLabel(g, 'arrival'), rows.length, g === 'late')}
            <View style={styles.list}>
              {rows.map((r, i) => (
                <View key={r.e.id} style={i > 0 && styles.divider}>
                  {renderOpenRow(r.e, 'arrival', { bed: r.bed, due: r.due, late: g === 'late', primary: r.e.id === firstReady })}
                </View>
              ))}
            </View>
          </View>
        ))}
        {renderDoneToggle(inView.done, 'arrival')}
      </>
    );
  }

  function renderDepartures() {
    const hasBulk = outView.groups.some((x) => x.g === 'ready');
    const firstOut = hasBulk ? undefined : outView.groups.flatMap((x) => x.rows).find((r) => nextDepartureStep(r.due, canPay).kind === 'checkOut')?.e.id;
    if (!departures.length && !outView.groups.length) return <Text style={[typography.bodyMuted, styles.emptyText]}>{s.noDepartures}</Text>;
    return (
      <>
        {(dues && outView.owed > 0) || outView.late > 0 ? (
          <Text style={styles.prepLine}>
            {[dues && outView.owed > 0 ? ds.sumOwed(money(outView.owed)) : null, outView.late ? ds.sumLateOut(outView.late) : null].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {outView.open === 0 && !outView.groups.length && <Text style={[typography.bodyMuted, styles.emptyText]}>{ds.allOut}</Text>}
        {outView.groups.map(({ g, rows }) => {
          if (g !== 'ready') {
            return (
              <View key={g}>
                {renderGroupHead(groupLabel(g, 'departure'), rows.length, g === 'owes')}
                <View style={styles.list}>
                  {rows.map((r, i) => (
                    <View key={r.e.id} style={i > 0 && styles.divider}>
                      {renderOpenRow(r.e, 'departure', { due: r.due, primary: r.e.id === firstOut })}
                    </View>
                  ))}
                </View>
              </View>
            );
          }
          // Paid and nothing to settle: ticked, checked out together.
          const chosen = rows.filter((r) => !unticked.has(stayKey(r.e))).map((r) => r.e);
          return (
            <View key={g}>
              {renderGroupHead(groupLabel(g, 'departure'), rows.length, false)}
              <View style={styles.list}>
                {rows.map((r, i) => {
                  const key = stayKey(r.e);
                  const on = !unticked.has(key);
                  return (
                    <View key={r.e.id} style={[styles.pickLine, i > 0 && styles.divider]}>
                    <Pressable
                      onPress={() =>
                        setUnticked((prev) => {
                          const next = new Set(prev);
                          if (next.has(key)) next.delete(key);
                          else next.add(key);
                          return next;
                        })
                      }
                      style={styles.pickRow}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={ds.selectGuest(guestNameOf(r.e))}
                    >
                      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.primary : colors.inkMuted} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.pickName} numberOfLines={1}>
                          {guestNameOf(r.e)}
                        </Text>
                        {roomsLine(r.e) ? (
                          <Text style={styles.meta} numberOfLines={1}>
                            {roomsLine(r.e)}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => setOpened({ stay: r.e, extend: true })}
                      style={({ pressed }) => [styles.pill, { marginEnd: spacing.md }, pressed && { backgroundColor: colors.surface2 }]}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel={`${ds.extend} · ${guestNameOf(r.e)}`}
                    >
                      <Text style={styles.pillText}>{ds.extend}</Text>
                    </Pressable>
                    </View>
                  );
                })}
                <View style={[styles.bulkBar, styles.divider]}>
                  <Text style={styles.bulkHint}>{ds.readyHint}</Text>
                  <Pressable
                    onPress={() => confirmCheckOutAll(chosen)}
                    disabled={!chosen.length || bulkBusy}
                    style={({ pressed }) => [styles.stepButton, styles.stepFilled, (!chosen.length || bulkBusy) && { opacity: 0.5 }, pressed && { opacity: 0.85 }]}
                    accessibilityRole="button"
                  >
                    <Ionicons name="log-out-outline" size={18} color={colors.onPrimary} />
                    <Text style={[styles.stepText, { color: colors.onPrimary }]}>{bulkBusy ? '…' : chosen.length ? ds.checkOutAll(chosen.length) : ds.checkOutNone}</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          );
        })}
        {renderDoneToggle(outView.done, 'departure')}
      </>
    );
  }

  /** Guests found by name or bed: also those neither arriving nor leaving today. */
  function renderFound() {
    const found = findStays(stays, query, roomsLine);
    if (!found.length) return <Text style={[typography.bodyMuted, styles.emptyText]}>{ds.notFound}</Text>;
    return (
      <>
        <Text style={[styles.prepLine, { marginBottom: 6 }]}>{ds.found(found.length)}</Text>
        <View style={styles.list}>
          {found.map((e, i) => (
            <Pressable
              key={e.id}
              onPress={() => setOpened({ stay: e })}
              style={({ pressed }) => [styles.foundRow, i > 0 && styles.divider, pressed && { backgroundColor: colors.surface2 }]}
              accessibilityRole="button"
              accessibilityLabel={ds.openStay(guestNameOf(e))}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {guestNameOf(e)}
                </Text>
                <Text style={styles.meta} numberOfLines={2}>
                  {[
                    roomsLine(e),
                    e.checkedOutAt ? s.leftAt(time(e.checkedOutAt)) : e.checkedInAt ? ds.staysUntil(formatDay(e.endDate, lang, { utc: true })) : `${s.expected} · ${formatDay(e.date, lang, { utc: true })}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
            </Pressable>
          ))}
        </View>
      </>
    );
  }

  // A hostel-only tab: anyone else who lands here (a back gesture, an old link) goes Home.
  if (planConsole.loaded && planConsole.businessType !== 'HOSTEL') return <Redirect href="/dashboard" />;

  return (
    <Screen edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}
      >
        <Text style={[typography.label, { marginBottom: 6 }]}>{formatDay(new Date(), lang)}</Text>
        <Text style={typography.h1}>{s.deskTitle}</Text>

        {/* The day at a glance: what's done, what's taken tonight, what's left to clean. */}
        {!isLoading && (
          <View style={styles.summary}>
            <SummaryTile value={`${arrivals.filter((e) => e.checkedInAt).length}/${arrivals.length}`} label={rd.arrivals} />
            <SummaryTile value={`${departures.filter((e) => e.checkedOutAt).length}/${departures.length}`} label={rd.departures} divider />
            {tonight && (
              <SummaryTile value={`${tonight.taken}/${tonight.total}`} label={rd.bedsTonight} divider onPress={() => router.push('/calendar')} />
            )}
            {tonight && (
              <SummaryTile value={String(tonight.toClean)} label={rd.toClean} divider warn={tonight.toClean > 0} onPress={() => router.push('/housekeeping')} />
            )}
          </View>
        )}

        <View style={styles.quickRow}>
          <QuickAction icon="person-add-outline" label={ds.newStay} onPress={() => router.push({ pathname: '/host/desk/new-stay', params: propertyFilter ? { propertyId: propertyFilter } : {} })} />
          {canPay && <QuickAction icon="wallet-outline" label={ds.cash} onPress={() => router.push('/host/cash')} />}
          <QuickAction icon="cafe-outline" label={ds.activities} onPress={() => router.push('/host/activities')} />
        </View>

        {properties.length > 1 && (
          <View style={{ marginTop: spacing.md }}>
            <PropertySelect
              properties={properties}
              value={propertyFilter}
              onChange={(id) => {
                if (id) setChosenProperty(id);
                setPropertyFilter(id);
              }}
              extraOptions={[{ value: '__NONE__', label: ds.allPlaces }]}
            />
          </View>
        )}

        {!isLoading && (
          <View style={styles.search}>
            <Ionicons name="search" size={18} color={colors.inkMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={ds.findGuest}
              placeholderTextColor={colors.inkMuted}
              style={styles.searchInput}
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel={ds.findGuest}
            />
            {query ? (
              <Pressable onPress={() => setQuery('')} hitSlop={12} accessibilityRole="button" accessibilityLabel={ds.clearSearch}>
                <Ionicons name="close-circle" size={18} color={colors.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        )}

        {error && <ErrorBanner message={error} onRetry={() => load()} />}
        {stale && !error && (
          <Pressable onPress={() => load()} style={styles.staleLine} accessibilityRole="button" accessibilityLiveRegion="polite">
            <Ionicons name={stale.why === 'saved' ? 'time-outline' : 'cloud-offline-outline'} size={16} color={colors.inkMuted} />
            <Text style={styles.staleText}>
              {stale.why === 'saved'
                ? ds.savedUpdating(time(new Date(stale.at).toISOString()))
                : stale.why === 'offline'
                  ? ds.savedList(time(new Date(stale.at).toISOString()))
                  : ds.notRefreshed(time(new Date(stale.at).toISOString()))}
            </Text>
            {stale.why !== 'saved' ? <Text style={styles.staleRetry}>{t.common.retry}</Text> : null}
          </Pressable>
        )}

        {isLoading ? (
          <View style={{ marginTop: spacing.lg }}>
            <SkeletonListItem />
            <SkeletonListItem />
            <SkeletonListItem />
          </View>
        ) : query.trim() ? (
          renderFound()
        ) : (
          <View style={{ marginTop: spacing.lg }}>
            <View style={styles.switcher} accessibilityRole="tablist">
              {(['in', 'out'] as const).map((m) => {
                const on = (mode ?? 'in') === m;
                return (
                  <Pressable
                    key={m}
                    onPress={() => {
                      setMode(m);
                      setShowDone(false);
                    }}
                    style={[styles.switchTab, on && styles.switchTabOn]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[styles.switchText, on && styles.switchTextOn]} numberOfLines={1}>
                      {m === 'in' ? ds.tabIn(inView.open) : ds.tabOut(outView.open)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {(mode ?? 'in') === 'in' ? renderArrivals() : renderDepartures()}
          </View>
        )}
      </ScrollView>
      <StaySheet
        // The newest version of the opened stay, so a refresh behind the sheet shows in it.
        event={opened ? (stays.find((x) => stayKey(x) === stayKey(opened.stay)) ?? opened.stay) : null}
        startExtend={opened?.extend}
        onClose={() => setOpened(null)}
        onChanged={() => {
          live.current.acts++;
          load();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  sectionHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: spacing.sm },
  list: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  emptyLine: { paddingVertical: 12, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  rowWrap: { padding: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowDone: { backgroundColor: colors.surface2 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: colors.ink },
  rooms: { fontSize: 14, lineHeight: 20, color: colors.ink, marginTop: 2 },
  meta: { ...typography.caption, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  chip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm },
  chipMuted: { backgroundColor: colors.surface2 },
  chipDone: { backgroundColor: colors.successBg },
  chipWarn: { backgroundColor: colors.warningBg },
  chipText: { fontSize: 12, fontWeight: '600', color: colors.inkMuted },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  pillText: { fontSize: 13, fontWeight: '600', color: colors.green700 },
  quickRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  progress: { flexDirection: 'row', gap: 3, marginBottom: spacing.sm },
  progressSeg: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  progressDone: { backgroundColor: colors.primary },
  summary: { flexDirection: 'row', marginTop: spacing.md, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  tile: { flex: 1, paddingVertical: 12, paddingHorizontal: 10, gap: 2 },
  tileDivider: { borderStartWidth: 1, borderStartColor: colors.border },
  tileValue: { fontSize: 20, lineHeight: 26, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  tileLabel: { fontSize: 12, lineHeight: 16, color: colors.inkMuted },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
  },
  actionText: { fontSize: 14, fontWeight: '600', color: colors.onPrimary },
  undo: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  time: { fontFamily: fonts.mono, fontSize: 13, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  stepButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: radius.sm, marginTop: spacing.sm },
  stepFilled: { backgroundColor: colors.primary },
  stepOutline: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.lineStrong },
  stepText: { fontSize: 15, fontWeight: '600' },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 10, backgroundColor: colors.surface2 },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: spacing.md, marginBottom: 6, paddingHorizontal: 2 },
  groupLabel: { fontSize: 13, fontWeight: '600', color: colors.ink },
  groupCount: { fontSize: 12, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  prepLine: { fontSize: 13, lineHeight: 18, color: colors.inkMuted, marginTop: spacing.sm },
  emptyText: { marginTop: spacing.md },
  doneToggle: { minHeight: 44, justifyContent: 'center', marginTop: spacing.sm },
  doneToggleText: { fontSize: 14, fontWeight: '600', color: colors.green700 },
  switcher: { flexDirection: 'row', gap: 3, padding: 3, borderRadius: radius.md, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border },
  switchTab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: 6 },
  switchTabOn: { backgroundColor: colors.white },
  switchText: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  switchTextOn: { fontWeight: '600', color: colors.ink },
  pickRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 52, paddingHorizontal: spacing.md, paddingVertical: 8 },
  pickLine: { flexDirection: 'row', alignItems: 'center' },
  foundRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: 10 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    marginTop: spacing.md,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: radius.sm,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, minHeight: 46, fontSize: 15, color: colors.ink },
  staleLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, marginTop: spacing.sm, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  staleText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.ink, paddingVertical: 8 },
  staleRetry: { fontSize: 13, fontWeight: '600', color: colors.green700 },
  pickName: { fontSize: 15, fontWeight: '500', color: colors.ink },
  bulkBar: { padding: spacing.md, gap: 4 },
  bulkHint: { fontSize: 12, lineHeight: 16, color: colors.inkMuted },
  undoText: { fontSize: 14, fontWeight: '500', color: colors.inkMuted },
});

function SummaryTile({ value, label, divider, warn, onPress }: { value: string; label: string; divider?: boolean; warn?: boolean; onPress?: () => void }) {
  const body = (
    <>
      <Text style={[styles.tileValue, warn && { color: colors.warning }]}>{value}</Text>
      <Text style={styles.tileLabel} numberOfLines={2}>
        {label}
      </Text>
    </>
  );
  if (!onPress) return <View style={[styles.tile, divider && styles.tileDivider]}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.tile, divider && styles.tileDivider, pressed && { backgroundColor: colors.surface2 }]} accessibilityRole="button">
      {body}
    </Pressable>
  );
}

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'plain';

/** A status word with its colour dot (never colour alone). */
function StatusChip({ tone, label }: { tone: Tone; label: string }) {
  const look = {
    ok: { bg: colors.successBg, fg: colors.success, dot: colors.success },
    warn: { bg: colors.warningBg, fg: colors.ink, dot: colors.warning },
    bad: { bg: colors.dangerBg, fg: colors.dangerStrong, dot: colors.danger },
    info: { bg: colors.infoBg, fg: colors.info, dot: colors.info },
    plain: { bg: colors.surface2, fg: colors.inkMuted, dot: colors.inkMuted },
  }[tone];
  return (
    <View style={[chipStyles.chip, { backgroundColor: look.bg }]}>
      <View style={[chipStyles.dot, { backgroundColor: look.dot }]} />
      <Text style={[chipStyles.text, { color: look.fg }]}>{label}</Text>
    </View>
  );
}

const chipStyles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
});

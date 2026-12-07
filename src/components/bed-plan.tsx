import { AutoPricingSheet } from '@/components/auto-pricing-sheet';
import { pickProperty, setChosenProperty } from '@/lib/chosen-property';
import { useProStrings } from '@/lib/i18n/pro-strings';
import { useHostAccess } from '@/lib/access';
import { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable, Alert, I18nManager } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Screen, ErrorBanner, SkeletonListItem, SegmentedControl } from '@/components/ui';
import { PropertySelect } from '@/components/PropertySelect';
import { StaySheet } from '@/components/stay-sheet';
import { MoveSheet, MoveTarget } from '@/components/move-sheet';
import { PriceSheet, PriceTarget } from '@/components/price-sheet';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, CalendarEvent, HousekeepingBoard, RateDay, RoomGrid } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useDeskStrings } from '@/lib/i18n/desk-strings';
import { useHostelStrings } from '@/lib/i18n/hostel-strings';
import { usePlannerStrings } from '@/lib/i18n/planner-strings';
import { useLargeTitle } from '@/lib/large-title';
import { addDaysIso, dateLocale, eventAccentColor } from '@/lib/calendar-visuals';
import { guestNameOf, unitLabel } from '@/lib/hostel';
import { rtlFlip } from '@/lib/rtl';
import { colors, fonts, radius, spacing, typography } from '@/theme';

/** Nights shown at once; ‹ › move by half of it. */
const DAYS = 28;
const STEP = 14;
const COL = 50;
const ROW = 44;
const HEAD = 56;
const BAND = 30;
const PRICE_ROW = 58;
const LABEL = 112;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

type Assignment = RoomGrid['assignments'][number];
type Unit = RoomGrid['units'][number];

/**
 * Hostels: the bed plan. Every room and bed down the side, four weeks
 * across (‹ › and Today to move), each stay in the bed it really sleeps in
 * night by night (GET /room-units/grid). Tap a guest for their stay — with
 * Change bed — or an empty night to start a stay there. The Prices view
 * shows each room type's price and beds left per night; tap to change.
 * Hostels get it as their Calendar tab (`asTab`) and from More.
 */
export function BedPlan({ asTab = false }: { asTab?: boolean }) {
  const largeTitle = useLargeTitle();
  const { session } = useAuth();
  const router = useRouter();
  const { t, lang } = useLanguage();
  const s = useDeskStrings();
  const hs = useHostelStrings();
  const p = usePlannerStrings();
  const locale = dateLocale(lang);

  const [board, setBoard] = useState<HousekeepingBoard | null>(null);
  const [grid, setGrid] = useState<RoomGrid | null>(null);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [rates, setRates] = useState<Record<string, RateDay[]>>({});
  const [currency, setCurrency] = useState('MAD');
  const [propertyId, setPropertyId] = useState<string | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [lens, setLens] = useState<'beds' | 'prices'>('beds');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState<{ event: CalendarEvent; assignment: Assignment } | null>(null);
  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);
  const [priceTarget, setPriceTarget] = useState<PriceTarget | null>(null);
  const pro = useProStrings().auto;
  const { has } = useHostAccess();
  /** Automatic pricing: the nights it set per room type, and whether it's on. */
  const [autoNights, setAutoNights] = useState<Record<string, Set<string>>>({});
  const [autoOn, setAutoOn] = useState(false);
  const [autoOpen, setAutoOpen] = useState(false);

  const load = useCallback(async () => {
    if (!session) return;
    setError(null);
    setLoading(true);
    try {
      const b = await api.housekeeping.board(session.accessToken);
      const from = start ?? b.today;
      const to = addDaysIso(from, DAYS);
      const pid = await pickProperty(b.properties, (x) => x.propertyId, (x) => x.propertyName, propertyId);
      const property = b.properties.find((x) => x.propertyId === pid);
      const [g, cal, priced] = await Promise.all([
        api.roomUnits.grid(from, to, session.accessToken),
        // A day before: stays that started earlier still show their names.
        api.properties.getCalendar(addDaysIso(from, -1), to, session.accessToken).catch(() => [] as CalendarEvent[]),
        // Prices only add to the plan: it works without them.
        Promise.all(
          (property?.roomTypes ?? []).map((rt) =>
            api.rates.get(pid!, from, DAYS, session.accessToken, rt.id).then(
              (r) => [rt.id, r] as const,
              () => null,
            ),
          ),
        ),
      ]);
      setBoard(b);
      setGrid(g);
      setEvents(cal.filter((e) => e.kind === 'GUEST_STAY' && !e.isBlocked));
      const byType: Record<string, RateDay[]> = {};
      for (const x of priced) if (x) byType[x[0]] = x[1].days;
      setRates(byType);
      const cur = priced.find(Boolean)?.[1].currency;
      if (cur) setCurrency(cur);
      if (!start) setStart(from);
      if (pid !== propertyId) setPropertyId(pid);
      // The hostel plan includes automatic pricing; reading it needs Reports.
      if (pid && has('REPORTS')) {
        api.autoPricing.get(pid, session.accessToken).then(
          (st) => {
            const nights: Record<string, Set<string>> = {};
            for (const run of st.prices) {
              const key = run.roomTypeId ?? '';
              nights[key] ??= new Set();
              for (let d = run.from; d <= run.to; d = addDaysIso(d, 1)) nights[key].add(d);
            }
            setAutoNights(nights);
            setAutoOn(st.enabled);
          },
          () => {},
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.planError);
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, start, propertyId]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const today = board?.today ?? null;
  const property = board?.properties.find((x) => x.propertyId === propertyId) ?? null;
  const days = useMemo(() => (start ? Array.from({ length: DAYS }, (_, i) => addDaysIso(start, i)) : []), [start]);
  const eventByReservation = useMemo(() => new Map(events.filter((e) => e.reservationId).map((e) => [e.reservationId!, e])), [events]);

  /** Room types in order, each with its rooms / beds and their stays. */
  const groups = useMemo(() => {
    if (!property || !grid || !start) return [];
    const end = addDaysIso(start, DAYS);
    return property.roomTypes
      .map((rt) => ({
        roomType: rt,
        units: grid.units
          .filter((u) => u.roomTypeId === rt.id)
          .map((u) => ({ unit: u, stays: grid.assignments.filter((a) => a.roomUnitId === u.id && a.startDate < end && a.endDate > start) })),
      }))
      .filter((g) => g.units.length > 0);
  }, [property, grid, start]);

  const unitCount = groups.reduce((n, g) => n + g.units.length, 0);
  const takenOn = (d: string) => groups.reduce((n, g) => n + g.units.filter((u) => u.stays.some((a) => a.startDate <= d && a.endDate > d)).length, 0);

  const dayLabel = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { ...opts, timeZone: 'UTC' });
  const rangeLabel = start ? `${dayLabel(start, { day: 'numeric', month: 'short' })} – ${dayLabel(addDaysIso(start, DAYS - 1), { day: 'numeric', month: 'short' })}` : '';
  const money = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 0 });

  function go(to: string) {
    setStart(to);
    setGrid(null);
  }

  /** The night tapped in a row, from where the finger landed (rows run right to left in Arabic). */
  function nightAt(x: number) {
    const i = Math.floor(x / COL);
    return days[I18nManager.isRTL ? DAYS - 1 - i : i] ?? null;
  }

  function newStayAt(unit: Unit, roomTypeName: string, night: string) {
    if (!today || night < today) return;
    Alert.alert(p.newStayHere, `${roomTypeName} · ${unitLabel(unit.name, property?.roomTypes.find((r) => r.id === unit.roomTypeId)?.kind, hs)}\n${dayLabel(night, { weekday: 'long', day: 'numeric', month: 'long' })}`, [
      { text: p.cancel, style: 'cancel' },
      {
        text: p.newStayHere,
        onPress: () => router.push({ pathname: '/host/desk/new-stay', params: { propertyId: unit.propertyId, roomTypeId: unit.roomTypeId, date: night } }),
      },
    ]);
  }

  function openMove(a: Assignment, e: CalendarEvent) {
    if (!grid || !today) return;
    const mine = grid.assignments.filter((x) => x.reservationId === a.reservationId);
    const first = mine.reduce((m, x) => (x.startDate < m ? x.startDate : m), a.startDate);
    const last = mine.reduce((m, x) => (x.endDate > m ? x.endDate : m), a.endDate);
    // The unit it sleeps in from the first night moved.
    const from = first > today ? first : today;
    const now = mine.find((x) => x.startDate <= from && x.endDate > from) ?? a;
    setOpened(null);
    setMoveTarget({ reservationId: a.reservationId, guestName: guestNameOf(e), unitId: now.roomUnitId, from, to: last });
  }

  function bar(a: Assignment) {
    if (!start) return null;
    const e = eventByReservation.get(a.reservationId);
    const from = Math.max(-0.5, daysBetween(start, a.startDate));
    const to = Math.min(DAYS - 0.5, daysBetween(start, a.endDate));
    if (to <= from) return null;
    const here = !!e?.checkedInAt && !e?.checkedOutAt;
    const gone = !!e?.checkedOutAt;
    const name = e ? guestNameOf(e) : '—';
    return (
      <Pressable
        key={a.id}
        onPress={() => e && setOpened({ event: e, assignment: a })}
        style={[
          styles.bar,
          { start: (from + 0.5) * COL + 2, width: (to - from) * COL - 4 },
          here ? styles.barHere : gone ? styles.barGone : styles.barBooked,
        ]}
        accessibilityRole="button"
        accessibilityLabel={name}
      >
        {!here && !gone && e && <View style={[styles.barStripe, { backgroundColor: eventAccentColor(e) }]} />}
        <Text style={[styles.barText, here && { color: colors.onPrimary }, gone && { color: colors.inkMuted }]} numberOfLines={1}>
          {name.split(' ')[0]}
        </Text>
      </Pressable>
    );
  }

  function outOfOrder(u: Unit) {
    if (!start) return null;
    if (u.hkStatus !== 'OUT_OF_ORDER' && !u.outOfOrderUntil) return null;
    const until = u.outOfOrderUntil ? Math.min(DAYS, daysBetween(start, u.outOfOrderUntil)) : DAYS;
    if (until <= 0) return null;
    return (
      <View style={[styles.ooo, { start: 2, width: until * COL - 4 }]} pointerEvents="none">
        <Ionicons name="construct-outline" size={12} color={colors.inkMuted} />
        <Text style={styles.oooText} numberOfLines={1}>
          {p.outOfOrder}
        </Text>
      </View>
    );
  }

  const header = (
    <View style={[styles.headRow, { height: HEAD }]}>
      {days.map((d) => {
        const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
        return (
          <View key={d} style={[styles.headCell, (wd === 0 || wd === 6) && styles.weekend, d === today && styles.today]}>
            <Text style={styles.headDay}>{dayLabel(d, { weekday: 'narrow' })}</Text>
            <Text style={[styles.headNum, d === today && { color: colors.primary }]}>{new Date(`${d}T12:00:00Z`).getUTCDate()}</Text>
            {lens === 'beds' && unitCount > 0 && (
              <Text style={styles.headTaken} accessibilityLabel={s.bedsTakenA11y(takenOn(d), unitCount)}>
                {takenOn(d)}/{unitCount}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );

  const body = (
    <View style={styles.grid}>
      {/* Names: outside the sideways scroll, so they stay put. */}
      <View style={{ width: LABEL }}>
        <View style={[styles.corner, { height: HEAD }]}>
          <Text style={styles.cornerText}>{start ? dayLabel(start, { month: 'long' }) : ''}</Text>
        </View>
        {groups.map((g) =>
          lens === 'prices' ? (
            <View key={g.roomType.id} style={[styles.priceLabel, { height: PRICE_ROW }]}>
              <Text style={styles.typeName} numberOfLines={2}>
                {g.roomType.name}
              </Text>
              <Text style={styles.typeMeta}>{`${g.units.length} ${(g.roomType.kind === 'DORM' ? s.beds : s.rooms).toLowerCase()}`}</Text>
            </View>
          ) : (
            <View key={g.roomType.id}>
              <View style={[styles.band, { height: BAND }]}>
                <Text style={styles.typeName} numberOfLines={1}>
                  {g.roomType.name}
                </Text>
              </View>
              {g.units.map(({ unit }) => (
                <View key={unit.id} style={[styles.unitLabel, { height: ROW }]}>
                  {unit.hkStatus === 'DIRTY' && <View style={styles.dirtyDot} accessibilityLabel={hs.status.DIRTY} />}
                  {/* Codes in mono; Arabic words (غرفة 1) in the Arabic face, which mono doesn't have. */}
                  <Text style={[styles.unitText, lang === 'AR' && { fontFamily: undefined, fontWeight: '500' }]} numberOfLines={1}>
                    {unitLabel(unit.name, g.roomType.kind, hs)}
                  </Text>
                </View>
              ))}
            </View>
          ),
        )}
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ width: COL * DAYS }}>
          {header}
          {groups.map((g) => {
            const dayRates = rates[g.roomType.id] ?? [];
            const rateOn = (d: string) => dayRates.find((r) => r.date === d);
            if (lens === 'prices') {
              return (
                <View key={g.roomType.id} style={[styles.row, { height: PRICE_ROW }]}>
                  {days.map((d) => {
                    const r = rateOn(d);
                    const closed = !!r?.stopSell;
                    return (
                      <Pressable
                        key={d}
                        onPress={() =>
                          propertyId &&
                          setPriceTarget({ propertyId, roomTypeId: g.roomType.id, title: g.roomType.name, date: d, rate: r?.rate ?? null, stopSell: closed, currency })
                        }
                        disabled={!today || d < today}
                        style={({ pressed }) => [styles.priceCell, d === today && styles.today, closed && styles.closedCell, pressed && { backgroundColor: colors.successBg }]}
                        accessibilityRole="button"
                        accessibilityLabel={`${g.roomType.name} ${dayLabel(d, { day: 'numeric', month: 'long' })}`}
                      >
                        <Text style={[styles.price, autoNights[g.roomType.id]?.has(d) && { color: colors.success }]}>{r?.rate != null ? money(r.rate) : p.noPrice}</Text>
                        <Text style={[styles.left, closed && { color: colors.danger }, r?.available === 0 && { color: colors.warning }]} numberOfLines={1}>
                          {closed ? p.closed : r ? (r.available === 0 ? p.full : String(r.available)) : ''}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              );
            }
            return (
              <View key={g.roomType.id}>
                {/* The room type's price each night, on its band. */}
                <View style={[styles.bandRow, { height: BAND }]}>
                  {days.map((d) => {
                    const r = rateOn(d);
                    return (
                      <View key={d} style={styles.bandCell}>
                        <Text style={[styles.bandPrice, autoNights[g.roomType.id]?.has(d) && { color: colors.success, fontWeight: '700' }, r?.stopSell && { color: colors.danger }]}>{r?.stopSell ? '×' : r?.rate != null ? money(r.rate) : ''}</Text>
                      </View>
                    );
                  })}
                </View>
                {g.units.map(({ unit, stays }) => (
                  <Pressable
                    key={unit.id}
                    onPress={(ev) => {
                      const night = nightAt(ev.nativeEvent.locationX);
                      if (night) newStayAt(unit, g.roomType.name, night);
                    }}
                    style={[styles.row, { height: ROW }]}
                  >
                    {days.map((d) => {
                      const wd = new Date(`${d}T12:00:00Z`).getUTCDay();
                      return <View key={d} style={[styles.cell, (wd === 0 || wd === 6) && styles.weekend, d === today && styles.today]} />;
                    })}
                    {outOfOrder(unit)}
                    {stays.map((a) => bar(a))}
                  </Pressable>
                ))}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );

  return (
    <Screen edges={asTab ? ['top'] : undefined}>
      {!asTab && <Stack.Screen options={{ headerShown: true, title: largeTitle.headerTitle(s.planTitle), headerBackTitle: t.common.back }} />}
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}
        {...(asTab ? {} : largeTitle.scrollProps)}
      >
        <View style={styles.top}>
          <Text style={typography.h1}>{s.planTitle}</Text>
          {/* Tonight, while tonight is on screen. */}
          {today && unitCount > 0 && days.includes(today) && <Text style={typography.bodyMuted}>{p.tonight(takenOn(today), unitCount)}</Text>}

          {board && board.properties.length > 1 && (
            <PropertySelect
              properties={board.properties.map((x) => ({ id: x.propertyId, name: x.propertyName })) as any}
              value={propertyId}
              onChange={(id) => {
                if (!id) return;
                setChosenProperty(id);
                setPropertyId(id);
                setGrid(null);
              }}
            />
          )}

          {/* Moving through the dates. */}
          <View style={styles.nav}>
            <Pressable onPress={() => start && go(addDaysIso(start, -STEP))} style={styles.navBtn} accessibilityRole="button" accessibilityLabel={p.earlier} hitSlop={4}>
              <Ionicons name="chevron-back" size={20} color={colors.ink} style={rtlFlip} />
            </Pressable>
            <Text style={styles.range}>{rangeLabel}</Text>
            <Pressable onPress={() => start && go(addDaysIso(start, STEP))} style={styles.navBtn} accessibilityRole="button" accessibilityLabel={p.later} hitSlop={4}>
              <Ionicons name="chevron-forward" size={20} color={colors.ink} style={rtlFlip} />
            </Pressable>
            {today && start !== today && (
              <Pressable onPress={() => go(today)} style={styles.todayBtn} accessibilityRole="button">
                <Text style={styles.todayText}>{p.today}</Text>
              </Pressable>
            )}
          </View>

          <SegmentedControl
            options={[
              { value: 'beds', label: p.lensBeds },
              { value: 'prices', label: p.lensPrices },
            ]}
            value={lens}
            onChange={setLens}
          />
          {lens === 'prices' && property && (
            <Pressable
              onPress={() => setAutoOpen(true)}
              style={({ pressed }) => [styles.autoBtn, pressed && { backgroundColor: colors.surface2 }]}
              accessibilityRole="button"
            >
              <Ionicons name="flash-outline" size={18} color={colors.green700} />
              <Text style={styles.autoBtnText}>{pro.button}</Text>
              <Text style={[styles.autoState, { color: autoOn ? colors.success : colors.inkFaint }]}>{autoOn ? pro.on : pro.off}</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
            </Pressable>
          )}
          {error && <ErrorBanner message={error} onRetry={load} />}
        </View>

        {!grid || !board ? (
          !error && (
            <View style={{ paddingHorizontal: spacing.lg }}>
              <SkeletonListItem />
              <SkeletonListItem />
              <SkeletonListItem />
            </View>
          )
        ) : groups.length === 0 ? (
          <Text style={[typography.bodyMuted, { paddingHorizontal: spacing.lg }]}>{s.planEmpty}</Text>
        ) : (
          <>
            <View style={loading ? { opacity: 0.6 } : undefined}>{body}</View>
            <View style={styles.legend}>
              {lens === 'beds' ? (
                <>
                  <Legend swatch={[styles.swatch, styles.barHere]} label={hs.markArrived} />
                  <Legend swatch={[styles.swatch, styles.barBooked]} label={hs.expected} />
                  <Legend swatch={[styles.swatch, styles.barGone]} label={hs.markLeft} />
                  <Legend swatch={[styles.swatch, { backgroundColor: colors.warning, width: 8, height: 8, borderRadius: 4 }]} label={hs.status.DIRTY} />
                </>
              ) : null}
            </View>
            <Text style={[typography.caption, { paddingHorizontal: spacing.lg, marginTop: spacing.xs }]}>{lens === 'beds' ? p.tapHint : p.tapPriceHint}</Text>
            {Object.values(autoNights).some((x) => x.size > 0) && (
              <Text style={[typography.caption, { paddingHorizontal: spacing.lg, marginTop: 2, color: colors.success }]}>{`● ${pro.autoNight}`}</Text>
            )}
          </>
        )}
      </ScrollView>

      <StaySheet
        event={opened?.event ?? null}
        onClose={() => setOpened(null)}
        onChanged={load}
        onMove={opened ? () => openMove(opened.assignment, opened.event) : undefined}
      />
      <MoveSheet
        target={moveTarget}
        grid={grid}
        roomTypes={property?.roomTypes ?? []}
        onClose={() => setMoveTarget(null)}
        onMoved={() => {
          setMoveTarget(null);
          load();
        }}
      />
      <AutoPricingSheet
        target={autoOpen && property ? { propertyId: property.propertyId, propertyName: property.propertyName, currency } : null}
        onClose={() => setAutoOpen(false)}
        onChanged={load}
      />
      <PriceSheet
        target={priceTarget}
        onClose={() => setPriceTarget(null)}
        onSaved={() => {
          setPriceTarget(null);
          load();
        }}
      />
    </Screen>
  );
}

function Legend({ swatch, label }: { swatch: any; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={swatch} />
      <Text style={typography.caption}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingTop: spacing.lg, paddingBottom: spacing.xl * 2 },
  top: { paddingHorizontal: spacing.lg, gap: spacing.sm, marginBottom: spacing.md },
  nav: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
  navBtn: { width: 40, height: 40, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  range: { flex: 1, textAlign: 'center', fontSize: 15, fontWeight: '600', color: colors.ink },
  todayBtn: { minHeight: 40, paddingHorizontal: 12, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.primary, justifyContent: 'center' },
  todayText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  grid: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  corner: { justifyContent: 'flex-end', paddingHorizontal: spacing.sm, paddingBottom: 6 },
  cornerText: { fontSize: 12, fontWeight: '600', color: colors.inkMuted, textTransform: 'capitalize' },
  band: { justifyContent: 'center', paddingHorizontal: spacing.sm, backgroundColor: colors.surface2, borderTopWidth: 1, borderTopColor: colors.border },
  typeName: { fontSize: 12, lineHeight: 15, fontWeight: '600', color: colors.ink },
  typeMeta: { fontSize: 11, color: colors.inkMuted, marginTop: 2 },
  priceLabel: { justifyContent: 'center', paddingHorizontal: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  unitLabel: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border },
  unitText: { fontFamily: fonts.mono, fontSize: 12, color: colors.ink, flexShrink: 1 },
  dirtyDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.warning },
  headRow: { flexDirection: 'row' },
  headCell: { width: COL, alignItems: 'center', justifyContent: 'center', borderStartWidth: 1, borderStartColor: colors.border },
  headDay: { fontSize: 10, color: colors.inkFaint, fontWeight: '500' },
  headNum: { fontSize: 14, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  headTaken: { fontSize: 10, color: colors.inkMuted, fontVariant: ['tabular-nums'], marginTop: 1 },
  weekend: { backgroundColor: colors.surface2 },
  today: { backgroundColor: colors.successBg },
  bandRow: { flexDirection: 'row', backgroundColor: colors.surface2, borderTopWidth: 1, borderTopColor: colors.border },
  bandCell: { width: COL, alignItems: 'center', justifyContent: 'center' },
  bandPrice: { fontSize: 10, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border },
  cell: { width: COL, borderStartWidth: 1, borderStartColor: colors.border },
  priceCell: { width: COL, alignItems: 'center', justifyContent: 'center', gap: 2, borderStartWidth: 1, borderStartColor: colors.border },
  closedCell: { backgroundColor: colors.dangerBg },
  price: { fontSize: 13, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  left: { fontSize: 10, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  bar: { position: 'absolute', top: 7, bottom: 7, borderRadius: radius.sm, justifyContent: 'center', paddingHorizontal: 6, overflow: 'hidden', flexDirection: 'row', alignItems: 'center' },
  barBooked: { backgroundColor: colors.green100, borderWidth: 1, borderColor: colors.green500 },
  barHere: { backgroundColor: colors.primary },
  barGone: { backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border },
  barStripe: { position: 'absolute', start: 0, top: 0, bottom: 0, width: 3 },
  barText: { fontSize: 12, fontWeight: '600', color: colors.ink, marginStart: 2 },
  ooo: { position: 'absolute', top: 7, bottom: 7, borderRadius: radius.sm, backgroundColor: colors.surface2, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.lineStrong, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6 },
  oooText: { fontSize: 11, color: colors.inkMuted },
  autoBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  autoBtnText: { flex: 1, fontSize: 14, fontWeight: '600', color: colors.ink },
  autoState: { fontSize: 12, fontWeight: '600' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, paddingHorizontal: spacing.lg, marginTop: spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 18, height: 10, borderRadius: 3, position: 'relative', top: 0, bottom: 0 },
});

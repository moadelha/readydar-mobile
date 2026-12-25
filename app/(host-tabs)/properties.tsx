import { joinExtensions } from '@/lib/extend-stay';
import { useCallback, useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, RefreshControl, Pressable, Alert, TextInput, ScrollView } from 'react-native';
import { Text } from '@/components/text';
import { useRouter, useFocusEffect, Stack } from 'expo-router';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, CalendarEvent, Property, PropertyStatusItem, propertyCoverUrl } from '@/lib/api';
import { FirstRun } from '@/components/first-run';
import { Screen, Card, LoadingScreen, ErrorBanner } from '@/components/ui';
import { PropertyThumb, StatusTag, type Tone } from '@/components/host-ui';
import { useListStrings } from '@/lib/i18n/list-strings';
import { formatClock } from '@/lib/dates';
import { colors, spacing, typography, radius } from '@/theme';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLanguage } from '@/lib/i18n/language-context';
import { useRedesignStrings } from '@/lib/i18n/redesign-strings';
import { useHostAccess } from '@/lib/access';
import { usePlanConsole } from '@/lib/plan-console';
import { addDaysIso, dateLocale, eventGuestName, todayIso } from '@/lib/calendar-visuals';
import { PROPERTY_STATUS_TONE } from '@/lib/status';
import { rtlFlip } from '@/lib/rtl';

type Filter = 'all' | 'clean' | 'occupied' | 'ready';
const FILTER_OF: Record<PropertyStatusItem['status'], Filter> = { NEEDS_CLEANING: 'clean', IN_PROGRESS: 'clean', OCCUPIED: 'occupied', READY: 'ready' };
const blank = (v?: string | null) => !v || !v.trim();

/**
 * Properties: what's happening in each place — its status today and the
 * next stay — rather than the address and nightly price a host already
 * knows (those are on the property's own page).
 */
export default function PropertiesScreen({ pushed = false }: { pushed?: boolean }) {
  const { session } = useAuth();
  const router = useRouter();
  const { t, lang } = useLanguage();
  const s = useRedesignStrings().props;
  const { isOwner, isManager } = useHostAccess();
  const { isPro } = usePlanConsole();
  const [properties, setProperties] = useState<Property[]>([]);
  const [statuses, setStatuses] = useState<PropertyStatusItem[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ls = useListStrings();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    if (!session) return;
    setError(null);
    try {
      const today = todayIso();
      const [list, overview, calendar] = await Promise.all([
        api.properties.listMine(session.accessToken),
        // Both only add detail to the rows: the list works without them.
        api.properties.getStatusOverview(session.accessToken).catch(() => [] as PropertyStatusItem[]),
        api.properties.getCalendar(addDaysIso(today, -1), addDaysIso(today, 30), session.accessToken).catch(() => [] as CalendarEvent[]),
      ]);
      setProperties(list);
      setStatuses(overview);
      setEvents(joinExtensions(calendar).filter((e) => e.kind === 'GUEST_STAY' && !e.isBlocked));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.propertiesList.errorLoad);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, [session, t]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const locale = dateLocale(lang);
  const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', timeZone: 'UTC' });

  /** Who's in, who arrives today, or who's next: one tag under the name. */
  const stayOf = useMemo(() => {
    const today = todayIso();
    return (p: Property): string => {
      const mine = events.filter((e) => e.propertyId === p.id).sort((a, b) => a.date.localeCompare(b.date));
      const current = mine.find((e) => e.date.slice(0, 10) < today && e.endDate.slice(0, 10) > today);
      const arriving = mine.find((e) => e.date.slice(0, 10) === today);
      const next = mine.find((e) => e.date.slice(0, 10) > today);
      if (arriving) return ls.arrivesToday(eventGuestName(arriving) ?? s.aGuest, p.checkInTime ? formatClock(p.checkInTime, lang) : null);
      if (current) return ls.staying(eventGuestName(current) ?? s.aGuest, day(current.endDate));
      if (next) return ls.nextOn(eventGuestName(next) ?? s.aGuest, day(next.date));
      return ls.free;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, s, ls, locale]);

  const statusOf = (id: string) => statuses.find((x) => x.property.id === id)?.status;
  /** Missing something every guest needs (times, map pin, how to get in, Wi-Fi, rules). Door photos aren't in this list's data. */
  const infoMissing = (p: Property) =>
    (blank(p.checkInTime) && blank(p.checkOutTime)) || blank(p.googleMapsUrl) || (blank(p.doorAccessCode) && blank(p.accessInstructions)) || blank(p.wifiInfo) || blank(p.houseRules);
  const counts = { all: properties.length, clean: 0, occupied: 0, ready: 0 };
  for (const p of properties) {
    const st = statusOf(p.id);
    if (st) counts[FILTER_OF[st]]++;
  }
  const q = query.trim().toLowerCase();
  const shown = properties.filter((p) => {
    if (filter !== 'all') {
      const st = statusOf(p.id);
      if (!st || FILTER_OF[st] !== filter) return false;
    }
    return !q || p.name.toLowerCase().includes(q) || (p.city?.name ?? '').toLowerCase().includes(q);
  });
  /** Search and filters only help once there are a few properties. */
  const showTools = properties.length >= 4;

  function add() {
    // Connecting Airbnb is owner-only; creating a property is @MinHostRole('MANAGER').
    // Importing from Airbnb is for owners on Light (Pro connects channels on the website).
    if (!isOwner || isPro) return router.push('/host/property/new');
    Alert.alert(s.addWhat, undefined, [
      { text: s.newProperty, onPress: () => router.push('/host/property/new') },
      { text: s.importAirbnb, onPress: () => router.push('/host/hospitable') },
      { text: s.cancel, style: 'cancel' },
    ]);
  }

  if (isLoading) return <LoadingScreen />;

  return (
    <Screen edges={pushed ? ['bottom'] : ['top']}>
      {/* Opened from More (/host/places): a back arrow above the same page. */}
      {pushed && <Stack.Screen options={{ headerShown: true, title: '', headerShadowVisible: false }} />}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={typography.h1}>{t.propertiesList.title}</Text>
          <Text style={[typography.bodyMuted, { marginTop: 2 }]}>{s.count(properties.length)}</Text>
        </View>
        {isManager && (
          <Pressable
            onPress={add}
            style={({ pressed }) => [styles.addButton, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
            accessibilityLabel={s.addWhat}
          >
            <Ionicons name="add" size={18} color={colors.onPrimary} />
            <Text style={styles.addText}>{s.add}</Text>
          </Pressable>
        )}
      </View>

      {error && (
        <View style={{ paddingHorizontal: spacing.lg }}>
          <ErrorBanner message={error} onRetry={load} />
        </View>
      )}

      {showTools && (
        <View style={styles.tools}>
          <View style={styles.search}>
            <Ionicons name="search" size={16} color={colors.inkFaint} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={ls.search(properties.length)}
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              returnKeyType="search"
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button">
                <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
              </Pressable>
            )}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {(['all', 'clean', 'occupied', 'ready'] as Filter[]).map((f) => {
              const on = filter === f;
              const label = { all: ls.all, clean: ls.toClean, occupied: ls.occupied, ready: ls.ready }[f];
              return (
                <Pressable
                  key={f}
                  onPress={() => setFilter(f)}
                  style={[styles.chip, on && styles.chipOn]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{`${label} ${counts[f]}`}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <FlatList
        data={shown}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} tintColor={colors.primary} />}
        ListEmptyComponent={
          properties.length > 0 ? (
            <Text style={[typography.bodyMuted, { textAlign: 'center', marginTop: spacing.lg }]}>{ls.noMatch}</Text>
          ) : (
            <Card elevated>
              <FirstRun />
            </Card>
          )
        }
        renderItem={({ item }) => {
          const status = statusOf(item.id);
          const sub = [item.city?.name, ls.beds(item.bedrooms ?? 0)].filter(Boolean).join(' · ');
          return (
            <Pressable
              onPress={() => router.push(`/host/property/${item.id}`)}
              style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surface2 }]}
              accessibilityRole="button"
            >
              <PropertyThumb photoUrl={propertyCoverUrl(item, 170)} size={64} />
              <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={typography.caption} numberOfLines={1}>
                  {sub}
                </Text>
                <View style={styles.tags}>
                  {status && <StatusTag label={t.propertyStatus[status]} tone={PROPERTY_STATUS_TONE[status] as Tone} />}
                  <StatusTag label={stayOf(item)} tone="neutral" />
                  {isManager && infoMissing(item) && <StatusTag label={ls.infoMissing} tone="danger" icon="alert-circle-outline" />}
                </View>
              </View>
              <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
  },
  addText: { color: colors.onPrimary, fontWeight: '600', fontSize: 14 },
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm },
  tools: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md, gap: spacing.sm },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, fontSize: 15, color: colors.ink, paddingVertical: 8 },
  chip: { minHeight: 34, paddingHorizontal: 12, borderRadius: radius.full, backgroundColor: colors.surface2, justifyContent: 'center' },
  chipOn: { backgroundColor: colors.primary },
  chipText: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  chipTextOn: { color: colors.onPrimary, fontWeight: '600' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: 10,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 5 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: colors.ink },
});

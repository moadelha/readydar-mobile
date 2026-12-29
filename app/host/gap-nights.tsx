import { useCallback, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { GapNightCard } from '@/components/gap-night-card';
import { NoAccess } from '@/components/no-access';
import { Screen, Card, EmptyState, ErrorBanner, SkeletonListItem } from '@/components/ui';
import { useHostAccess } from '@/lib/access';
import { api, GapItem, GapMode, GapPlace, propertyCoverUrl } from '@/lib/api';
import { useAuth, ApiError } from '@/lib/auth-context';
import { useGapStrings } from '@/lib/i18n/gap-strings';
import { useLanguage } from '@/lib/i18n/language-context';
import { usePlanConsole } from '@/lib/plan-console';
import { NO_SELLING } from '@/lib/store-rules';
import { useToast } from '@/lib/toast';
import { useFresh } from '@/lib/use-fresh';
import { colors, radius, spacing, typography } from '@/theme';

const keyOf = (propertyId: string, g: GapItem) => `${propertyId}|${g.start}|${g.to}`;

/**
 * Gap nights on every place rented whole: confirm or leave the ones waiting
 * ("Ask me first"), see and put back the ones opened. The notification and
 * the card on Today open it.
 */
export default function GapNightsScreen() {
  const { propertyId } = useLocalSearchParams<{ propertyId?: string }>();
  const { session } = useAuth();
  const { isManager } = useHostAccess();
  const { loaded, isPro, businessType } = usePlanConsole();
  const { t, lang } = useLanguage();
  const s = useGapStrings();
  const router = useRouter();
  const toast = useToast();
  const [places, setPlaces] = useState<GapPlace[] | null>(null);
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  /** The gaps that were waiting when the list was read: they stay on top once answered, so nothing jumps under the finger. */
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState<{ key: string; open: boolean } | null>(null);
  /** Answers given so far: a list asked for before one of them would show that gap as it was. */
  const answers = useRef(0);
  const onPlan = isPro || businessType === 'HOSTEL';
  const token = session?.accessToken;
  const allowed = isManager && onPlan;

  const load = useCallback(async () => {
    if (!token || !allowed) return;
    api.properties.listMine(token).then(
      (l) => setCovers(Object.fromEntries(l.map((p) => [p.id, propertyCoverUrl(p, 100)]))),
      () => {},
    );
    const before = answers.current;
    try {
      const list = await api.gapNights.list(token);
      if (answers.current !== before) return;
      setPlaces(list);
      setAsked(new Set(list.flatMap((p) => p.items.filter((g) => g.status === 'ASK').map((g) => keyOf(p.propertyId, g)))));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.loadError);
    } finally {
      setRefreshing(false);
    }
  }, [token, allowed, s]);
  useFresh(load);

  async function decide(p: GapPlace, g: GapItem, open: boolean) {
    if (!token || busy) return;
    answers.current++;
    setBusy({ key: keyOf(p.propertyId, g), open });
    setError(null);
    try {
      const { gaps } = await api.gapNights.decide(p.propertyId, { from: g.start, to: g.to, open }, token);
      answers.current++;
      if (gaps) setPlaces((l) => l && l.map((x) => (x.propertyId === p.propertyId ? { ...x, ...gaps } : x)));
      toast.show(open ? s.openedToast : s.leftToast);
    } catch (err) {
      // The nights may have been booked meanwhile: show what is there now.
      await load();
      setError(err instanceof ApiError ? err.message : s.saveError);
    } finally {
      setBusy(null);
    }
  }

  if (!isManager) return <NoAccess />;

  const settings = (id?: string) => router.push(`/host/gap-settings${id ? `?propertyId=${id}` : ''}` as any);
  const rows = (places ?? [])
    .flatMap((p) => p.items.map((g) => ({ p, g, key: keyOf(p.propertyId, g) })))
    // The property the notification was about first, then by date.
    .sort((a, b) => Number(b.p.propertyId === propertyId) - Number(a.p.propertyId === propertyId) || a.g.from.localeCompare(b.g.from));
  const top = rows.filter((r) => r.g.status === 'ASK' || asked.has(r.key));
  const rest = rows.filter((r) => !top.includes(r));
  const waiting = rows.filter((r) => r.g.status === 'ASK').length;
  const on = (places ?? []).filter((p) => p.mode !== 'OFF');
  const count = (m: GapMode) => (places ?? []).filter((p) => p.mode === m).length;
  const summary =
    places?.length === 1
      ? [s.modes[places[0].mode], places[0].percent ? (places[0].percent < 0 ? s.lower(-places[0].percent) : s.higher(places[0].percent)) : s.same].join(' · ')
      : (['AUTO', 'ASK', 'OFF'] as GapMode[]).filter(count).map((m) => `${s.modes[m]}: ${count(m)}`).join(' · ');
  const autoOnly = on.length > 0 && on.every((p) => p.mode === 'AUTO');
  const card = ({ p, g, key }: (typeof rows)[number]) => (
    <GapNightCard
      key={key}
      gap={g}
      mode={p.mode}
      place={p.name}
      photoUrl={covers[p.propertyId] ?? null}
      currency={p.currency}
      lang={lang}
      s={s}
      busy={busy?.key === key ? (busy.open ? 'open' : 'leave') : null}
      disabled={!!busy}
      onDecide={(open) => decide(p, g, open)}
    />
  );

  return (
    <Screen>
      <Stack.Screen
        options={{
          headerShown: true,
          title: '',
          headerBackTitle: t.common.back,
        }}
      />
      <ScrollView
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
        <Text style={typography.h1}>{s.title}</Text>
        {loaded && !onPlan ? (
          <Text style={styles.intro}>{NO_SELLING ? s.notIncluded : s.proOnly}</Text>
        ) : (
          <>
            <Text style={styles.intro}>{autoOnly ? s.introAuto : s.intro}</Text>
            {on.length > 0 && (
              <Pressable
                onPress={() => settings(propertyId)}
                style={({ pressed }) => [styles.setting, pressed && { backgroundColor: colors.surface2 }]}
                accessibilityRole="button"
              >
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.settingTitle}>{s.settings}</Text>
                  <Text style={typography.bodyMuted}>{summary}</Text>
                </View>
                <Text style={styles.settingLink}>{s.change}</Text>
              </Pressable>
            )}
            {error && <ErrorBanner message={error} onRetry={places ? undefined : load} />}
            {!places ? (
              !error && (
                <View style={styles.list}>
                  <SkeletonListItem />
                  <SkeletonListItem />
                </View>
              )
            ) : places.length === 0 ? (
              <View style={styles.block}>
                <EmptyState message={s.noWholePlace} icon="moon-outline" />
              </View>
            ) : on.length === 0 ? (
              <Card style={styles.block}>
                <Text style={typography.h3}>{s.offTitle}</Text>
                <Text style={[typography.bodyMuted, { marginTop: 4, marginBottom: spacing.lg }]}>{s.offBody}</Text>
                <Button label={s.turnOn} onPress={() => settings()} />
              </Card>
            ) : rows.length === 0 ? (
              <View style={styles.block}>
                <EmptyState message={s.none} icon="moon-outline" />
              </View>
            ) : (
              <>
                {top.length > 0 && (
                  <View style={styles.list}>
                    {waiting > 0 && <Text style={styles.heading}>{s.toConfirm(waiting)}</Text>}
                    {top.map(card)}
                  </View>
                )}
                {rest.length > 0 && (
                  <View style={styles.list}>
                    <Text style={styles.heading}>{s.next60}</Text>
                    {rest.map(card)}
                  </View>
                )}
              </>
            )}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  intro: { ...typography.bodyMuted, marginTop: 4 },
  setting: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.lg, paddingVertical: 14, paddingHorizontal: spacing.lg, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  settingTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink },
  settingLink: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.primary },
  list: { marginTop: spacing.lg, gap: spacing.md },
  block: { marginTop: spacing.lg },
  heading: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.inkMuted },
});

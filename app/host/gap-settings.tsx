import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { gapMoney } from '@/components/gap-night-card';
import { NoAccess } from '@/components/no-access';
import { PropertySelect } from '@/components/PropertySelect';
import { Screen, ErrorBanner, SkeletonListItem } from '@/components/ui';
import { useHostAccess } from '@/lib/access';
import { api, GapMode, GapPlace, Property } from '@/lib/api';
import { useAuth, ApiError } from '@/lib/auth-context';
import { useGapStrings } from '@/lib/i18n/gap-strings';
import { useLanguage } from '@/lib/i18n/language-context';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';

const MODES: GapMode[] = ['OFF', 'ASK', 'AUTO'];
const STEP = 5;
const LIMIT = 50;
/** Rounded as the server does (roundPrice in insights.service.ts), and never past the host's own price the other way. */
function gapPrice(base: number, percent: number) {
  if (!percent) return base;
  const x = base * (1 + percent / 100);
  const step = x < 100 ? 1 : x < 500 ? 5 : 10;
  const price = Math.max(step, Math.round(x / step) * step);
  return percent > 0 ? Math.max(base, price) : Math.min(base, price);
}

/** Gap nights on one place: off, asked first or automatic, and their price against the host's own. */
export default function GapSettingsScreen() {
  const { propertyId } = useLocalSearchParams<{ propertyId?: string }>();
  const { session } = useAuth();
  const { isManager } = useHostAccess();
  const { t, lang } = useLanguage();
  const s = useGapStrings();
  const router = useRouter();
  const toast = useToast();
  const [places, setPlaces] = useState<GapPlace[] | null>(null);
  const [properties, setProperties] = useState<Property[]>([]);
  const [id, setId] = useState<string | null>(propertyId ?? null);
  const [mode, setMode] = useState<GapMode>('OFF');
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const token = session?.accessToken;

  const show = useCallback((p: GapPlace) => {
    setId(p.propertyId);
    setMode(p.mode);
    setPercent(p.percent);
    setError(null);
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      const [list, mine] = await Promise.all([api.gapNights.list(token), api.properties.listMine(token)]);
      const ids = new Set(list.map((p) => p.propertyId));
      setProperties(mine.filter((p) => ids.has(p.id)));
      setPlaces(list);
      const first = list.find((p) => p.propertyId === propertyId) ?? list.find((p) => p.mode !== 'OFF') ?? list[0];
      if (first) show(first);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.loadError);
    }
  }, [token, propertyId, show, s]);
  // Read once signed in, and only once: a refreshed session must not undo what the host is choosing.
  const signedIn = !!token;
  useEffect(() => {
    if (isManager && signedIn) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isManager, signedIn, propertyId]);

  if (!isManager) return <NoAccess />;

  const place = places?.find((p) => p.propertyId === id) ?? null;
  const changed = !!place && (mode !== place.mode || (mode !== 'OFF' && percent !== place.percent));

  async function save() {
    if (!token || !place || busy) return;
    setBusy(true);
    setError(null);
    try {
      const { gaps } = await api.gapNights.set(place.propertyId, { mode, percent }, token);
      setPlaces((l) => l && l.map((p) => (p.propertyId === place.propertyId ? { ...p, mode, percent, ...(gaps ?? {}) } : p)));
      toast.show(mode === 'OFF' ? s.savedOff : s.saved);
      // One place: back to its gaps. Several: stay, to set the next one.
      if (places!.length === 1 && router.canGoBack()) router.back();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.saveError);
    } finally {
      setBusy(false);
    }
  }

  const step = (by: number) => setPercent((p) => Math.max(-LIMIT, Math.min(LIMIT, p + by)));

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: '', headerBackTitle: t.common.back }} />
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={typography.h1}>{s.title}</Text>
        {places?.length === 1 && <Text style={[typography.bodyMuted, { marginTop: 4 }]}>{places[0].name}</Text>}
        {places && places.length > 1 && (
          <View style={{ marginTop: spacing.md }}>
            <PropertySelect
              properties={properties}
              value={id}
              onChange={(next) => {
                const p = places.find((x) => x.propertyId === next);
                if (p && !busy) show(p);
              }}
            />
          </View>
        )}
        {places?.length === 0 && <Text style={[typography.bodyMuted, { marginTop: 4 }]}>{s.noWholePlace}</Text>}
        {!places && !error && <SkeletonListItem style={{ marginTop: spacing.lg }} />}

        {place && (
          <>
            <View style={styles.group} accessibilityRole="radiogroup">
              {MODES.map((m, i) => (
                <Pressable
                  key={m}
                  onPress={() => setMode(m)}
                  disabled={busy}
                  style={({ pressed }) => [styles.option, i > 0 && styles.divider, pressed && { backgroundColor: colors.surface2 }]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: mode === m, disabled: busy }}
                >
                  <View style={[styles.radio, mode === m && styles.radioOn]} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionName}>{s.modes[m]}</Text>
                    <Text style={[typography.bodyMuted, { marginTop: 2 }]}>{s.modeHints[m]}</Text>
                  </View>
                </Pressable>
              ))}
            </View>

            {mode !== 'OFF' && (
              <>
                <Text style={[typography.bodyMuted, { marginTop: spacing.md }]}>{s.oneNight}</Text>
                <Text style={styles.priceTitle}>{s.priceTitle}</Text>
                <View style={styles.stepper}>
                  <StepButton icon="remove" label={s.priceDown} onPress={() => step(-STEP)} disabled={busy || percent <= -LIMIT} />
                  <Text style={styles.percent} accessibilityLiveRegion="polite">
                    {percent === 0 ? s.same : percent < 0 ? s.lower(-percent) : s.higher(percent)}
                  </Text>
                  <StepButton icon="add" label={s.priceUp} onPress={() => step(STEP)} disabled={busy || percent >= LIMIT} />
                </View>
                {place.nightlyRate != null && percent !== 0 && (
                  <Text style={[typography.bodyMuted, { marginTop: spacing.sm }]}>
                    {s.example(gapMoney(place.nightlyRate, place.currency, lang), gapMoney(gapPrice(place.nightlyRate, percent), place.currency, lang))}
                  </Text>
                )}
                {mode === 'ASK' && place.mode === 'ASK' && percent !== place.percent && (
                  <Text style={[typography.bodyMuted, { marginTop: spacing.xs }]}>{s.keepsPrice}</Text>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <View style={{ marginTop: spacing.lg }}>
            <ErrorBanner message={error} onRetry={places ? undefined : load} />
          </View>
        )}
        {place && <Button label={s.save} onPress={save} loading={busy} disabled={!changed} style={{ marginTop: spacing.xl }} />}
      </ScrollView>
    </Screen>
  );
}

function StepButton({ icon, label, onPress, disabled }: { icon: 'add' | 'remove'; label: string; onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.step, (pressed || disabled) && { opacity: 0.45 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={22} color={colors.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  group: { marginTop: spacing.lg, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingVertical: 14, paddingHorizontal: spacing.lg },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  radio: { width: 20, height: 20, borderRadius: 10, marginTop: 1, borderWidth: 1.5, borderColor: colors.inkFaint },
  radioOn: { borderWidth: 6, borderColor: colors.primary },
  optionName: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink },
  priceTitle: { marginTop: spacing.xl, marginBottom: spacing.sm, fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 6, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  step: { width: 48, height: 48, borderRadius: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2 },
  percent: { flex: 1, textAlign: 'center', fontSize: 17, lineHeight: 22, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
});

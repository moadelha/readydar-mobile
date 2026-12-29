import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { gapDates } from '@/components/gap-night-card';
import { useAuth } from '@/lib/auth-context';
import { useHostAccess } from '@/lib/access';
import { api, GapPlace } from '@/lib/api';
import { useGapStrings } from '@/lib/i18n/gap-strings';
import { useLanguage } from '@/lib/i18n/language-context';
import { usePlanConsole } from '@/lib/plan-console';
import { rtlFlip } from '@/lib/rtl';
import { useFresh } from '@/lib/use-fresh';
import { colors, radius, spacing } from '@/theme';

/** Today: gap nights waiting for the host's yes. Nothing at all when none is waiting. */
export function GapNightsToday({ refreshing }: { refreshing: boolean }) {
  const { session } = useAuth();
  const { isManager } = useHostAccess();
  const { isPro, businessType } = usePlanConsole();
  const { lang } = useLanguage();
  const s = useGapStrings();
  const router = useRouter();
  const [places, setPlaces] = useState<GapPlace[]>([]);
  const allowed = isManager && (isPro || businessType === 'HOSTEL');
  const token = session?.accessToken;

  const load = useCallback(() => {
    if (!token || !allowed) return setPlaces([]);
    // A reminder only: when it can't be read, Today goes on without it.
    api.gapNights.list(token, true).then(setPlaces, () => {});
  }, [token, allowed]);
  useFresh(load);
  useEffect(() => {
    if (refreshing) load();
  }, [refreshing, load]);

  const waiting = places.flatMap((p) => p.items.map((i) => ({ ...i, place: p.name }))).sort((a, b) => a.from.localeCompare(b.from));
  if (!waiting.length) return null;
  const first = waiting[0];
  return (
    <Pressable
      onPress={() => router.push('/host/gap-nights' as any)}
      style={({ pressed }) => [styles.card, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityRole="button"
    >
      <View style={styles.icon}>
        <Ionicons name="moon-outline" size={20} color={colors.green700} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>{s.cardTitle(waiting.length)}</Text>
        <Text style={styles.sub} numberOfLines={2}>
          {s.cardFirst(gapDates(first.from, first.to, lang, true), first.place)}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.inkMuted} style={rtlFlip} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md, paddingVertical: 14, paddingHorizontal: spacing.lg, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.primaryLight, borderRadius: radius.md },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.green100 },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink },
  sub: { fontSize: 13, lineHeight: 18, color: colors.inkMuted },
});

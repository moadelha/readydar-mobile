import { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { ErrorBanner, SkeletonListItem } from '@/components/ui';
import { api, ApiError, type PayoutYear } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useFinanceStrings } from '@/lib/i18n/finance-strings';
import { amountText, monthName, payoutCaveats } from '@/lib/finance';
import { rtlFlip } from '@/lib/rtl';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * The property's Finance tab: what it pays the host per month, after channel
 * commission (GET /reports/properties/:id/payouts). Every plan; staff need
 * the Reports permission, checked by the screen and by the API.
 */
export function PropertyFinance({ propertyId, token }: { propertyId: string; token: string }) {
  const s = useFinanceStrings();
  const { lang } = useLanguage();
  const router = useRouter();
  /** null = the property's current year, which the API works out. */
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<PayoutYear | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.reports.payoutYear(propertyId, year, token);
      if (mine === seq.current) setData(res);
    } catch (err) {
      if (mine === seq.current) setError(err instanceof ApiError ? err.message : s.loadError);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [propertyId, year, token, s.loadError]);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) {
    return error ? (
      <ErrorBanner message={error} onRetry={load} />
    ) : (
      <View>
        <SkeletonListItem />
        <SkeletonListItem />
      </View>
    );
  }

  const shown = year ?? data.year;
  const thisYear = Number(data.today.slice(0, 4));
  const thisMonth = Number(data.today.slice(5, 7));
  // The arrows wait for the year they asked for; the old one's figures are dimmed meanwhile.
  const stale = loading && shown !== data.year;

  if (!data.bookings && data.firstYear === data.lastYear && !error) {
    return (
      <View style={styles.empty}>
        <Ionicons name="wallet-outline" size={26} color={colors.inkMuted} />
        <Text style={[typography.h3, { textAlign: 'center' }]}>{s.emptyTitle}</Text>
        <Text style={[typography.bodyMuted, { textAlign: 'center' }]}>{s.emptyBody}</Text>
      </View>
    );
  }

  const months = data.months.filter((m) => m.bookings > 0).reverse();
  const max = Math.max(1, ...months.map((m) => m.payout));
  // An average over months that paid something, once there are two to average.
  const average = months.length > 1 ? data.payout / months.length : null;
  const caveats = payoutCaveats(data, s);

  return (
    <View>
      <View style={styles.yearRow}>
        <YearButton icon="chevron-back" label={s.previousYear} disabled={shown <= data.firstYear} onPress={() => setYear(shown - 1)} />
        <Text style={styles.year}>{shown}</Text>
        <YearButton icon="chevron-forward" label={s.nextYear} disabled={shown >= data.lastYear} onPress={() => setYear(shown + 1)} />
      </View>

      {error && <ErrorBanner message={error} onRetry={load} />}

      <View style={stale && { opacity: 0.4 }}>
        <Text style={typography.bodyMuted}>{data.year === thisYear ? s.payoutYear : s.payoutIn(data.year)}</Text>
        <Text style={styles.total}>{`${amountText(data.payout, lang)} MAD`}</Text>
        <Text style={typography.bodyMuted}>
          {[s.bookings(data.bookings), average ? s.perMonthAbout(`${amountText(average, lang)} MAD`) : null].filter(Boolean).join(' · ')}
        </Text>
        {data.toCome.bookings > 0 && <Text style={[typography.bodyMuted, { marginTop: 2 }]}>{s.toCome(data.toCome.bookings, `${amountText(data.toCome.payout, lang)} MAD`)}</Text>}

        {months.length === 0 ? (
          <Text style={[typography.bodyMuted, { marginTop: spacing.lg }]}>{s.emptyYear(data.year)}</Text>
        ) : (
          <>
            <View style={styles.head}>
              <Text style={typography.h3}>{s.perMonth}</Text>
              <Text style={typography.caption}>MAD</Text>
            </View>
            <View style={styles.card}>
              {months.map((m, i) => {
                const now = data.year === thisYear && m.month === thisMonth;
                return (
                  <Pressable
                    key={m.month}
                    onPress={() => router.push({ pathname: '/host/property-finance/[id]', params: { id: propertyId, year: String(data.year), month: String(m.month) } })}
                    style={({ pressed }) => [styles.month, i > 0 && styles.divider, pressed && { backgroundColor: colors.surface2 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`${monthName(data.year, m.month, lang)}, ${amountText(m.payout, lang)} MAD, ${s.bookings(m.bookings)}`}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <View style={styles.monthTop}>
                        <Text style={[styles.monthName, now && { fontWeight: '600' }]} numberOfLines={1}>
                          {monthName(data.year, m.month, lang)}
                        </Text>
                        <Text style={styles.amount}>{amountText(m.payout, lang)}</Text>
                      </View>
                      <View style={styles.track}>
                        <View style={[styles.bar, { width: `${Math.max(0, Math.min(100, (m.payout / max) * 100))}%`, backgroundColor: now ? colors.primary : colors.primaryLight }]} />
                      </View>
                      <Text style={typography.caption}>{s.bookings(m.bookings)}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        <Text style={styles.note}>{s.note}</Text>
        {caveats.map((c) => (
          <Text key={c} style={styles.note}>
            {c}
          </Text>
        ))}
      </View>
    </View>
  );
}

function YearButton({ icon, label, disabled, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.yearButton, disabled && { opacity: 0.35 }, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
    >
      <Ionicons name={icon} size={18} color={colors.ink} style={rtlFlip} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  yearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.md, marginBottom: spacing.lg },
  yearButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, backgroundColor: colors.white },
  year: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  total: { fontSize: 32, lineHeight: 40, fontWeight: '600', letterSpacing: -0.6, color: colors.ink, fontVariant: ['tabular-nums'], marginVertical: 2 },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: spacing.lg, marginBottom: spacing.sm },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  month: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  monthTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  monthName: { fontSize: 15, lineHeight: 21, color: colors.ink, flexShrink: 1 },
  amount: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.surface2, marginVertical: 6, overflow: 'hidden' },
  bar: { height: 8, borderRadius: 4 },
  note: { fontSize: 13, lineHeight: 19, color: colors.inkMuted, marginTop: spacing.md },
  empty: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl, paddingHorizontal: spacing.lg, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.white },
});

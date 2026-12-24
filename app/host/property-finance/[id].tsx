import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/text';
import { Screen, ErrorBanner, SkeletonListItem } from '@/components/ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, type PayoutMonth, type PayoutStay } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useFinanceStrings } from '@/lib/i18n/finance-strings';
import { useLargeTitle } from '@/lib/large-title';
import { amountText, monthName, payoutCaveats, payoutSourceColor, payoutSourceName } from '@/lib/finance';
import { formatDay } from '@/lib/dates';
import { colors, radius, spacing, typography } from '@/theme';

/** One month of a property's payouts: its channels, then each booking and who pays it. */
export default function PropertyFinanceMonth() {
  const params = useLocalSearchParams<{ id: string; year: string; month: string }>();
  const year = Number(params.year);
  const month = Number(params.month);
  const largeTitle = useLargeTitle();
  const { session } = useAuth();
  const { t, lang } = useLanguage();
  const s = useFinanceStrings();
  const [data, setData] = useState<PayoutMonth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const token = session?.accessToken;

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      setData(await api.reports.payoutMonth(params.id, year, month, token));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.loadError);
    } finally {
      setRefreshing(false);
    }
  }, [token, params.id, year, month, s.loadError]);

  useEffect(() => {
    load();
  }, [load]);

  const title = monthName(year, month, lang, true);
  const money = (n: number) => amountText(n, lang);

  /** Who hands the money over, and what's particular about this booking. */
  function detail(b: PayoutStay) {
    if (b.checkOut === null) return s.cancelledPaid;
    const channel = payoutSourceName(b.source, b.channelName, s);
    const who =
      b.source === 'DIRECT'
        ? s.directCollect
        : b.paidBy === 'channel'
          ? s.channelPays(channel)
          : b.paidBy === 'host'
            ? [s.guestPays(b.gross != null ? money(b.gross) : null), b.commission ? s.commission(money(b.commission)) : null].filter(Boolean).join(' · ')
            : s.whoPaysUnknown(channel);
    return [who, b.rooms > 1 ? s.rooms(b.rooms) : null, b.toCome ? s.stillToCome : null, b.estimated ? s.estimate : null].filter(Boolean).join(' · ');
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: largeTitle.headerTitle(title), headerBackTitle: t.common.back }} />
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
        {...largeTitle.scrollProps}
      >
        <Text style={typography.h1}>{title}</Text>
        {data ? <Text style={[typography.bodyMuted, { marginTop: 2 }]}>{data.propertyName}</Text> : null}
        {error && <ErrorBanner message={error} onRetry={load} />}

        {!data ? (
          error ? null : (
            <View style={{ marginTop: spacing.lg }}>
              <SkeletonListItem />
              <SkeletonListItem />
            </View>
          )
        ) : (
          <>
            <Text style={[typography.bodyMuted, { marginTop: spacing.lg }]}>{s.payoutMonth}</Text>
            <Text style={styles.total}>{`${money(data.payout)} MAD`}</Text>
            {data.toCome.bookings > 0 && <Text style={typography.bodyMuted}>{s.toCome(data.toCome.bookings, `${money(data.toCome.payout)} MAD`)}</Text>}

            {data.stays.length === 0 ? (
              <Text style={[typography.bodyMuted, { marginTop: spacing.lg }]}>{s.emptyMonth}</Text>
            ) : (
              <>
                <Text style={styles.head}>{s.byChannel}</Text>
                <View style={styles.card}>
                  {data.channels.map((c, i) => (
                    <View key={`${c.source}${c.channelName ?? ''}`} style={[styles.row, i > 0 && styles.divider]}>
                      <View style={[styles.dot, { backgroundColor: payoutSourceColor(c.source) }]} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.name}>{payoutSourceName(c.source, c.channelName, s)}</Text>
                        <Text style={typography.caption}>
                          {[
                            s.bookings(c.bookings),
                            // Only when it adds up: a booking without its commission would make the sum wrong.
                            c.commission > 0 && Math.abs(c.gross - c.commission - c.payout) < 0.01 ? s.lessCommission(money(c.gross), money(c.commission)) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      </View>
                      <Text style={styles.amount}>{money(c.payout)}</Text>
                    </View>
                  ))}
                </View>

                <Text style={styles.head}>{s.bookingsTitle}</Text>
                <View style={styles.card}>
                  {data.stays.map((b, i) => (
                    <View key={b.id} style={[styles.row, i > 0 && styles.divider]}>
                      <View style={[styles.dot, { backgroundColor: payoutSourceColor(b.source) }]} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.name} numberOfLines={1}>
                          {b.guestName ?? s.aGuest}
                        </Text>
                        <Text style={typography.caption}>
                          {[
                            [b.checkIn, b.checkOut].filter((x): x is string => !!x).map((x) => formatDay(x, lang, { utc: true, weekday: false })).join(' – '),
                            b.nights ? s.nights(b.nights) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                        <Text style={typography.caption}>{detail(b)}</Text>
                      </View>
                      <Text style={[styles.amount, b.payout == null && { color: colors.inkMuted, fontWeight: '500' }]}>
                        {b.payout != null ? money(b.payout) : b.noPrice ? s.noAmount : s.notConverted}
                      </Text>
                    </View>
                  ))}
                </View>
              </>
            )}
            {payoutCaveats(data, s).map((c) => (
              <Text key={c} style={styles.note}>
                {c}
              </Text>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  total: { fontSize: 32, lineHeight: 40, fontWeight: '600', letterSpacing: -0.6, color: colors.ink, fontVariant: ['tabular-nums'], marginVertical: 2 },
  head: { ...typography.h3, marginTop: spacing.lg, marginBottom: spacing.sm },
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 7 },
  name: { fontSize: 15, lineHeight: 21, fontWeight: '500', color: colors.ink },
  amount: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  note: { fontSize: 13, lineHeight: 19, color: colors.inkMuted, marginTop: spacing.md },
});

import { View, StyleSheet, Pressable, I18nManager } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { PropertyThumb } from '@/components/host-ui';
import type { GapItem, GapMode } from '@/lib/api';
import { addDaysIso, dateLocale } from '@/lib/calendar-visuals';
import type { GapStrings } from '@/lib/i18n/gap-strings';
import { colors, radius, spacing, typography } from '@/theme';

type Lang = 'EN' | 'FR' | 'AR';

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function gapDates(from: string, to: string, lang: Lang, short = false) {
  const day = (iso: string) => at(iso).toLocaleDateString(dateLocale(lang), { weekday: 'short', day: 'numeric', month: short ? 'short' : 'long', timeZone: 'UTC' });
  return from === to ? day(from) : `${day(from)} – ${day(to)}`;
}

export function gapMoney(n: number, currency: string, lang: Lang) {
  return `${n.toLocaleString(dateLocale(lang), { maximumFractionDigits: 2 })} ${lang === 'AR' && currency === 'MAD' ? 'درهم' : currency}`;
}

/** The gap among the days around it; a long one is clear enough from its dates. */
function stripDays(g: GapItem) {
  if (g.nights > 5) return [];
  const before = g.nights === 1 ? 2 : 1;
  const after = g.nights <= 2 ? 2 : 1;
  return Array.from({ length: before + g.nights + after }, (_, i) => {
    const date = addDaysIso(g.from, i - before);
    return { date, gap: date >= g.from && date <= g.to };
  });
}

/** One gap: its nights, the minimum stay and price before and after, and what the host can do with it. */
export function GapNightCard({
  gap,
  mode,
  place,
  photoUrl,
  currency,
  lang,
  s,
  busy,
  disabled,
  onDecide,
}: {
  gap: GapItem;
  mode: GapMode;
  place: string;
  photoUrl: string | null;
  currency: string;
  lang: Lang;
  s: GapStrings;
  /** The answer being saved for this gap. */
  busy: 'open' | 'leave' | null;
  disabled: boolean;
  onDecide: (open: boolean) => void;
}) {
  const left = gap.status === 'LEFT';
  const arrow = I18nManager.isRTL ? '←' : '→';
  const change = (label: string, from: string, to: string | null) => (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <View style={styles.values}>
        {to != null && (
          <Text style={styles.before}>
            {from} {arrow}
          </Text>
        )}
        <Text style={styles.after}>{to ?? from}</Text>
      </View>
    </View>
  );
  const money = (n: number) => gapMoney(n, currency, lang);
  const priced = !left && gap.price != null && gap.basePrice != null && gap.price !== gap.basePrice;

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <PropertyThumb photoUrl={photoUrl} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.when}>{gapDates(gap.from, gap.to, lang)}</Text>
          <Text style={typography.bodyMuted} numberOfLines={1}>
            {place} · {s.nights(gap.nights)}
          </Text>
        </View>
      </View>

      <View style={styles.strip}>
        {stripDays(gap).map((d) => (
          <View key={d.date} style={[styles.day, d.gap && styles.dayOn]}>
            <Text style={[styles.dayText, d.gap && styles.dayTextOn]} numberOfLines={1}>
              {at(d.date).toLocaleDateString(dateLocale(lang), { weekday: 'short', timeZone: 'UTC' })}
            </Text>
            <Text style={[styles.dayText, d.gap && styles.dayTextOn]}>{Number(d.date.slice(8))}</Text>
          </View>
        ))}
      </View>

      <View style={{ marginTop: spacing.sm }}>
        {change(s.minStay, s.nights(gap.minStay), left ? null : s.nights(gap.nights))}
        {gap.basePrice != null && change(s.price(gap.nights), priced ? gap.basePrice.toLocaleString(dateLocale(lang), { maximumFractionDigits: 2 }) : money(gap.basePrice), priced ? money(gap.price!) : null)}
      </View>

      {gap.status === 'ASK' ? (
        <View style={styles.actions}>
          <Button label={s.leave} variant="outline" onPress={() => onDecide(false)} loading={busy === 'leave'} disabled={disabled} style={{ flex: 1 }} />
          <Button label={s.openIt(gap.nights)} onPress={() => onDecide(true)} loading={busy === 'open'} disabled={disabled} style={{ flex: 1 }} />
        </View>
      ) : (
        <View style={styles.foot}>
          <View style={styles.state}>
            {gap.status === 'OPEN' && <Ionicons name="checkmark" size={18} color={colors.green700} />}
            <Text style={[styles.stateText, gap.status !== 'OPEN' && { color: colors.inkMuted, fontWeight: '400' }]}>
              {gap.status === 'OPEN' ? (mode === 'AUTO' ? s.openedAuto : s.open) : left ? s.left : s.soon}
            </Text>
          </View>
          <Pressable
            onPress={() => onDecide(left)}
            disabled={disabled}
            style={({ pressed }) => [styles.link, (pressed || disabled) && { opacity: 0.5 }]}
            accessibilityRole="button"
            accessibilityState={{ disabled, busy: !!busy }}
          >
            <Text style={styles.linkText}>{left ? s.openIt(gap.nights) : gap.status === 'OPEN' ? s.putBack : s.leave}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  when: { fontSize: 17, lineHeight: 22, fontWeight: '600', color: colors.ink },
  strip: { flexDirection: 'row', gap: 4, marginTop: spacing.md },
  day: { flex: 1, minWidth: 0, borderRadius: 6, paddingVertical: 6, alignItems: 'center', backgroundColor: colors.surface2 },
  dayOn: { backgroundColor: colors.green100 },
  dayText: { fontSize: 12, lineHeight: 16, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  dayTextOn: { color: colors.green700, fontWeight: '600' },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: spacing.md, paddingVertical: 6 },
  lineLabel: { fontSize: 14, lineHeight: 20, color: colors.inkMuted },
  values: { flexDirection: 'row', alignItems: 'baseline', gap: 5 },
  before: { fontSize: 14, lineHeight: 20, color: colors.inkMuted, fontVariant: ['tabular-nums'] },
  after: { fontSize: 16, lineHeight: 20, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 6, marginBottom: -6 },
  state: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  stateText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.green700, flexShrink: 1 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm },
  linkText: { fontSize: 14, fontWeight: '600', color: colors.ink },
});

import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { View, StyleSheet, Pressable, Modal, ScrollView, Switch, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { TextField, ErrorBanner, SkeletonListItem } from '@/components/ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, AutoPricingState } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useProStrings } from '@/lib/i18n/pro-strings';
import { useGapStrings } from '@/lib/i18n/gap-strings';
import { rtlFlip } from '@/lib/rtl';
import { useHostAccess } from '@/lib/access';
import { NO_SELLING } from '@/lib/store-rules';
import { usePlanConsole } from '@/lib/plan-console';
import { dateLocale } from '@/lib/calendar-visuals';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';

export interface AutoTarget {
  propertyId: string;
  propertyName: string;
  currency: string;
}

const num = (v: string) => Number(v.replace(',', '.').replace(/\s/g, ''));

/**
 * Automatic pricing for one property (Pro and Hostel plans): on or off,
 * the lowest (and highest) price per room type, minimum-stay fixes for a
 * whole place, and the prices it changed with why. Same settings as the
 * website's Demand insights; the server runs it every morning, and right
 * away when it's turned on or its limits change.
 */
export function AutoPricingSheet({
  target,
  onClose,
  onChanged,
  choices,
  onPick,
}: {
  target: AutoTarget | null;
  onClose: () => void;
  onChanged: () => void;
  /** Several properties: chips to switch between them. */
  choices?: AutoTarget[];
  onPick?: (t: AutoTarget) => void;
}) {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const { lang } = useLanguage();
  const a = useProStrings().auto;
  const { isManager, has } = useHostAccess();
  const { isPro, businessType } = usePlanConsole();
  const toast = useToast();
  const router = useRouter();
  const gs = useGapStrings();
  const onPlan = isPro || businessType === 'HOSTEL';

  const [state, setState] = useState<AutoPricingState | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [minStays, setMinStays] = useState(false);
  const [limits, setLimits] = useState<Record<string, { min: string; max: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target || !session || !onPlan || !has('REPORTS')) return;
    setState(null);
    setError(null);
    api.autoPricing
      .get(target.propertyId, session.accessToken)
      .then((st) => {
        setState(st);
        setEnabled(st.enabled);
        setMinStays(st.minStays);
        setLimits(Object.fromEntries(st.limits.map((l) => [l.roomTypeId ?? '', { min: l.min != null ? String(l.min) : '', max: l.max != null ? String(l.max) : '' }])));
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : a.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.propertyId, session]);

  if (!target) return null;
  const locale = dateLocale(lang);
  const money = (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 0 })} ${target.currency}`;
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });

  async function save() {
    if (!session || !target || !state) return;
    setError(null);
    const list = state.limits.map((l) => {
      const v = limits[l.roomTypeId ?? ''] ?? { min: '', max: '' };
      return { roomTypeId: l.roomTypeId, min: num(v.min), max: v.max.trim() ? num(v.max) : null };
    });
    if (enabled && list.some((l) => !(l.min > 0))) {
      setError(a.needLowest);
      return;
    }
    setBusy(true);
    try {
      const next = await api.autoPricing.set(
        target.propertyId,
        {
          enabled,
          ...(state.wholePlace ? { minStays } : {}),
          limits: list.filter((l) => l.min > 0),
        },
        session.accessToken,
      );
      setState(next);
      toast.show(!enabled && state.enabled ? a.turnedOff(next.restored ?? 0) : a.saved);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : a.saveError);
    } finally {
      setBusy(false);
    }
  }

  const canEdit = isManager;

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={a.title}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            <View style={styles.grabber} />
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={typography.h2}>{a.title}</Text>
                <Text style={typography.bodyMuted} numberOfLines={1}>
                  {target.propertyName}
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={a.title}>
                <Ionicons name="close" size={22} color={colors.inkMuted} />
              </Pressable>
            </View>

            <ScrollView style={{ maxHeight: 560 }} contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.sm }} keyboardShouldPersistTaps="handled">
              {choices && choices.length > 1 && onPick && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
                  {choices.map((c) => (
                    <Pressable
                      key={c.propertyId}
                      onPress={() => onPick(c)}
                      style={[styles.pick, c.propertyId === target.propertyId && styles.pickOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: c.propertyId === target.propertyId }}
                    >
                      <Text style={[styles.pickText, c.propertyId === target.propertyId && { color: colors.onPrimary }]} numberOfLines={1}>
                        {c.propertyName}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
              {!onPlan ? (
                <Text style={typography.body}>{NO_SELLING ? a.notIncluded : a.proOnly}</Text>
              ) : !has('REPORTS') ? (
                <Text style={typography.body}>{a.managersOnly}</Text>
              ) : !state ? (
                error ? <ErrorBanner message={error} /> : <SkeletonListItem />
              ) : (
                <>
                  <Text style={typography.bodyMuted}>{a.intro}</Text>

                  <View style={styles.switchRow}>
                    <Text style={styles.switchText}>{a.enable}</Text>
                    <Switch value={enabled} onValueChange={setEnabled} disabled={!canEdit} trackColor={{ true: colors.primary, false: colors.lineStrong }} />
                  </View>

                  {state.limits.map((l) => {
                    const key = l.roomTypeId ?? '';
                    const v = limits[key] ?? { min: '', max: '' };
                    return (
                      <View key={key} style={styles.limit}>
                        <View style={styles.limitHead}>
                          <Text style={styles.limitName}>{l.name ?? a.whole}</Text>
                          {l.price != null && <Text style={typography.caption}>{a.yourPrice(money(l.price))}</Text>}
                        </View>
                        <View style={styles.row}>
                          <View style={{ flex: 1 }}>
                            <TextField
                              label={a.lowest(target.currency)}
                              value={v.min}
                              onChangeText={(x) => setLimits((m) => ({ ...m, [key]: { ...v, min: x } }))}
                              keyboardType="decimal-pad"
                              editable={canEdit}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <TextField
                              label={a.highest(target.currency)}
                              value={v.max}
                              onChangeText={(x) => setLimits((m) => ({ ...m, [key]: { ...v, max: x } }))}
                              keyboardType="decimal-pad"
                              editable={canEdit}
                            />
                          </View>
                        </View>
                      </View>
                    );
                  })}

                  {state.wholePlace && (
                    <View style={styles.switchRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.switchText}>{a.minStays}</Text>
                        <Text style={typography.caption}>{a.minStaysHint}</Text>
                      </View>
                      <Switch value={minStays} onValueChange={setMinStays} disabled={!canEdit} trackColor={{ true: colors.primary, false: colors.lineStrong }} />
                    </View>
                  )}

                  {state.wholePlace && canEdit && (
                    <Pressable
                      onPress={() => {
                        onClose();
                        router.push(`/host/gap-settings?propertyId=${target.propertyId}` as any);
                      }}
                      style={[styles.switchRow, { paddingVertical: spacing.sm }]}
                      accessibilityRole="button"
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.switchText}>{gs.title}</Text>
                        <Text style={typography.caption}>{gs.choices}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={colors.inkFaint} style={rtlFlip} />
                    </Pressable>
                  )}

                  {error && <ErrorBanner message={error} />}
                  {canEdit ? <Button label={a.save} onPress={save} loading={busy} /> : <Text style={typography.bodyMuted}>{a.managersOnly}</Text>}

                  {state.lastRunAt && (
                    <Text style={typography.caption}>
                      {a.lastRun(new Date(state.lastRunAt).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}
                    </Text>
                  )}

                  {state.enabled && (
                    <View style={{ gap: spacing.sm }}>
                      <Text style={typography.h3}>{a.changed}</Text>
                      {state.prices.length === 0 ? (
                        <Text style={typography.bodyMuted}>{a.nothingChanged}</Text>
                      ) : (
                        <View style={styles.list}>
                          {state.prices.slice(0, 30).map((pr, i) => {
                            const up = pr.price > pr.basePrice;
                            return (
                              <View key={`${pr.roomTypeId}-${pr.from}`} style={[styles.change, i > 0 && styles.divider]}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                  <Text style={styles.changeDates}>
                                    {a.range(day(pr.from), day(pr.to), pr.nights)}
                                    {pr.roomTypeName ? ` · ${pr.roomTypeName}` : ''}
                                  </Text>
                                  <Text style={typography.caption} numberOfLines={2}>
                                    {pr.reasons
                                      .map((r) => (r.code === 'EVENT' && r.events?.length ? r.events.join(', ') : a.reasons[r.code] ?? r.code))
                                      .join(' · ')}
                                  </Text>
                                </View>
                                <View style={{ alignItems: 'flex-end' }}>
                                  <Text style={[styles.changePrice, { color: up ? colors.success : colors.warning }]}>
                                    {up ? '▲' : '▼'} {money(pr.price)}
                                  </Text>
                                  <Text style={styles.changeBase}>{money(pr.basePrice)}</Text>
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  pick: { minHeight: 36, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, maxWidth: 200 },
  pickOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pickText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.sand, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.md, backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  switchText: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.ink },
  limit: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, paddingBottom: 0 },
  limitHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm, marginBottom: spacing.sm },
  limitName: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  row: { flexDirection: 'row', gap: spacing.sm },
  list: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  change: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: 12 },
  changeDates: { fontSize: 14, fontWeight: '600', color: colors.ink },
  changePrice: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  changeBase: { fontSize: 11, color: colors.inkFaint, textDecorationLine: 'line-through', fontVariant: ['tabular-nums'] },
});

import { useEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable } from 'react-native';
import { Text, TextInput } from '@/components/text';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, Property, ExpenseCategory, propertyCoverUrl } from '@/lib/api';
import { Screen, TextField, Chip, SegmentedControl } from '@/components/ui';
import { PropertyThumb } from '@/components/host-ui';
import { Button } from '@/components/Button';
import { EXPENSE_CATEGORY_ICONS, EXPENSE_CATEGORY_LABELS } from '@/lib/status';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useProStrings } from '@/lib/i18n/pro-strings';
import { useToast } from '@/lib/toast';
import { propertyColor } from '@/lib/property-colors';
import { useLanguage } from '@/lib/i18n/language-context';
import { colors, radius, spacing, typography } from '@/theme';
import Ionicons from '@expo/vector-icons/Ionicons';
import { addDaysIso, todayIso } from '@/lib/calendar-visuals';
import { DateField } from '@/components/date-field';

const CATEGORY_OPTIONS = Object.keys(EXPENSE_CATEGORY_LABELS) as ExpenseCategory[];

type ScopeMode = 'SINGLE' | 'MULTIPLE' | 'BUSINESS';
type SplitMode = 'EQUAL' | 'CUSTOM';

/** To the centime, without floating-point leftovers (0.1 + 0.2). */
const cents = (n: number) => Math.round(n * 100) / 100;

function yesterdayIso() {
  return addDaysIso(todayIso(), -1);
}

/** Split a total evenly across `ids`, giving the leftover out one by one so
 * the shares always sum back to exactly `total`. A whole amount splits in
 * whole MAD, one with centimes to the centime. */
function equalSplit(total: number, ids: string[]): Record<string, number> {
  const n = ids.length;
  if (n === 0) return {};
  const unit = Number.isInteger(total) ? 1 : 100;
  const units = Math.round(total * unit);
  const base = Math.floor(units / n);
  const remainder = units - base * n;
  const shares: Record<string, number> = {};
  ids.forEach((id, i) => {
    shares[id] = (base + (i < remainder ? 1 : 0)) / unit;
  });
  return shares;
}

/** The last property and category used, so the next expense starts there. */
const LAST_KEY = 'readydar_expense_last';

export default function NewExpenseScreen() {
  const { propertyId: preselectedPropertyId } = useLocalSearchParams<{ propertyId?: string }>();
  const { session } = useAuth();
  const router = useRouter();
  const { t } = useLanguage();
  const x = useProStrings().expense;
  const toast = useToast();
  const amountRef = useRef<any>(null);
  /** Several properties or the business: the less common cases, folded away. */
  const [advanced, setAdvanced] = useState(false);

  const [properties, setProperties] = useState<Property[]>([]);
  const [scopeMode, setScopeMode] = useState<ScopeMode>('SINGLE');
  const [propertyId, setPropertyId] = useState<string | null>(preselectedPropertyId ?? null);
  const [multiPropertyIds, setMultiPropertyIds] = useState<string[]>([]);
  const [splitMode, setSplitMode] = useState<SplitMode>('EQUAL');
  const [customAmounts, setCustomAmounts] = useState<Record<string, string>>({});

  const [category, setCategory] = useState<ExpenseCategory>('OTHER');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!session) return;
    api.properties
      .listMine(session.accessToken)
      .then(async (list) => {
        setProperties(list);
        // Start where the last expense was entered (unless a property was given).
        try {
          const last = JSON.parse((await AsyncStorage.getItem(LAST_KEY)) ?? 'null') as { propertyId?: string; category?: ExpenseCategory } | null;
          if (last?.category && CATEGORY_OPTIONS.includes(last.category)) setCategory(last.category);
          if (!preselectedPropertyId) {
            const keep = last?.propertyId && list.some((p) => p.id === last.propertyId) ? last.propertyId : list.length === 1 ? list[0].id : null;
            if (keep) setPropertyId(keep);
          }
        } catch {
          // Nothing remembered: the form simply starts empty.
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const amountNumber = Number(amount);
  const isValidAmount = amount.length > 0 && !Number.isNaN(amountNumber) && amountNumber >= 0;

  function toggleMultiProperty(id: string) {
    setMultiPropertyIds((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  }

  const equalShares = useMemo(
    () => (isValidAmount ? equalSplit(cents(amountNumber), multiPropertyIds) : {}),
    [isValidAmount, amountNumber, multiPropertyIds],
  );

  const customSum = useMemo(
    () => cents(multiPropertyIds.reduce((sum, id) => sum + (Number(customAmounts[id]) || 0), 0)),
    [multiPropertyIds, customAmounts],
  );
  const customMatchesTotal = isValidAmount && cents(amountNumber) === customSum;

  /** Expenses of a split that stopped halfway, still to be taken back. */
  const halfSaved = useRef<string[]>([]);
  async function undoHalfSaved() {
    while (session && halfSaved.current.length) {
      await api.expenses.remove(halfSaved.current[0], session.accessToken).catch((err) => {
        // Already gone counts as undone.
        if (!(err instanceof ApiError && err.status === 404)) throw err;
      });
      halfSaved.current.shift();
    }
  }

  async function handleSubmit(another = false) {
    if (!session) return;
    setError(null);

    if (!isValidAmount) return setError(t.expenseNew.errorInvalidAmount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setError(t.expenseNew.errorDateFormat);
    if (scopeMode === 'MULTIPLE') {
      if (multiPropertyIds.length === 0) return setError(t.expenseNew.errorSelectProperty);
      if (splitMode === 'CUSTOM' && !customMatchesTotal) return setError(t.expenseNew.errorSplitMismatch);
    }

    setIsSubmitting(true);
    try {
      if (scopeMode === 'SINGLE') {
        await api.expenses.create(
          { category, amount: amountNumber, date, propertyId, note: note || undefined },
          session.accessToken,
        );
      } else if (scopeMode === 'BUSINESS') {
        await api.expenses.create(
          { category, amount: amountNumber, date, propertyId: null, note: note || undefined },
          session.accessToken,
        );
      } else {
        // The backend models one expense per property — a "multiple
        // properties" entry becomes one create call per selected property,
        // each carrying its share of the total.
        const shares = splitMode === 'EQUAL' ? equalShares : Object.fromEntries(multiPropertyIds.map((id) => [id, Number(customAmounts[id]) || 0]));
        // All or nothing: trying again after half were saved would record those twice.
        await undoHalfSaved();
        try {
          for (const id of multiPropertyIds) {
            const one = await api.expenses.create(
              { category, amount: shares[id] ?? 0, date, propertyId: id, note: note || undefined },
              session.accessToken,
            );
            halfSaved.current.push(one.id);
          }
          halfSaved.current = [];
        } catch (err) {
          // No connection to undo them now: done before the next try.
          await undoHalfSaved().catch(() => {});
          throw err;
        }
      }
      AsyncStorage.setItem(LAST_KEY, JSON.stringify({ propertyId: scopeMode === 'SINGLE' ? propertyId : null, category })).catch(() => {});
      if (another) {
        // Same property, category and day: only the amount and the note change.
        toast.show(x.savedOne(`${amount} MAD`));
        setAmount('');
        setNote('');
        amountRef.current?.focus?.();
        return;
      }
      if (router.canGoBack()) router.back();
      else router.replace('/(host-tabs)/expenses');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.expenseNew.errorCreate);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ headerShown: true, title: t.expenseNew.headerTitle, headerBackTitle: t.common.back }} />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {/* How much first: it's what the host has in hand (the receipt). */}
        <Text style={styles.amountHint}>{x.amountHint}</Text>
        <View style={styles.amountRow}>
          <TextInput
            ref={amountRef}
            value={amount}
            onChangeText={(v) => setAmount(v.replace(',', '.'))}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={colors.inkFaint}
            autoFocus
            style={styles.amountInput}
            accessibilityLabel={t.expenseNew.amountLabel}
          />
          <Text style={styles.amountCur}>MAD</Text>
        </View>

        <Text style={styles.sectionLabel}>{x.forWhat}</Text>
        <View style={styles.tiles}>
          {CATEGORY_OPTIONS.map((c) => {
            const on = category === c;
            return (
              <Pressable
                key={c}
                onPress={() => setCategory(c)}
                style={[styles.tile, on && styles.tileOn]}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
              >
                <Ionicons name={EXPENSE_CATEGORY_ICONS[c] as any} size={22} color={on ? colors.onPrimary : colors.green700} />
                <Text style={[styles.tileText, on && { color: colors.onPrimary }]} numberOfLines={2}>
                  {t.expenses.categoryLabels[c]}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.sectionLabel}>{x.where}</Text>
        {!advanced && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.propRow}>
            {properties.map((p) => {
              const on = scopeMode === 'SINGLE' && propertyId === p.id;
              return (
                <Pressable
                  key={p.id}
                  onPress={() => {
                    setScopeMode('SINGLE');
                    setPropertyId(p.id);
                  }}
                  style={[styles.propCard, on && styles.propCardOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                >
                  <PropertyThumb photoUrl={propertyCoverUrl(p, 160)} size={64} />
                  <Text style={[styles.propName, on && { color: colors.primary }]} numberOfLines={2}>
                    {p.name}
                  </Text>
                  {on && (
                    <View style={styles.propCheck}>
                      <Ionicons name="checkmark" size={12} color={colors.onPrimary} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        )}
        <Pressable onPress={() => setAdvanced((v) => !v)} style={styles.advancedLink} accessibilityRole="button" accessibilityState={{ expanded: advanced }}>
          <Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={16} color={colors.green700} />
          <Text style={styles.advancedText}>{x.severalOrBusiness}</Text>
        </Pressable>
        {advanced && (
          <SegmentedControl
            value={scopeMode}
            onChange={(v) => setScopeMode(v)}
            options={[
              { value: 'SINGLE', label: t.expenseNew.scopeSingle },
              { value: 'MULTIPLE', label: t.expenseNew.scopeMultiple },
              { value: 'BUSINESS', label: t.expenseNew.scopeBusiness },
            ]}
          />
        )}

        {advanced && scopeMode === 'SINGLE' && (
          <View style={styles.optionList}>
            {properties.map((p) => {
              const selected = propertyId === p.id;
              return (
                <Pressable key={p.id} style={styles.optionRow} onPress={() => setPropertyId(p.id)}>
                  <View style={[styles.radio, selected && styles.radioActive]}>
                    {selected && <View style={styles.radioDot} />}
                  </View>
                  <View>
                    <PropertyThumb photoUrl={propertyCoverUrl(p, 120)} size={38} />
                    <View style={[styles.propertyDot, { backgroundColor: propertyColor(p.id) }]} />
                  </View>
                  <Text style={[typography.body, { flex: 1 }]} numberOfLines={2}>{p.name}</Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {scopeMode === 'MULTIPLE' && (
          <View style={styles.optionList}>
            {properties.map((p) => {
              const selected = multiPropertyIds.includes(p.id);
              return (
                <Pressable key={p.id} style={styles.optionRow} onPress={() => toggleMultiProperty(p.id)}>
                  <View style={[styles.checkbox, selected && styles.checkboxActive]}>
                    {selected && <Ionicons name="checkmark" size={13} color={colors.onPrimary} />}
                  </View>
                  <View>
                    <PropertyThumb photoUrl={propertyCoverUrl(p, 120)} size={38} />
                    <View style={[styles.propertyDot, { backgroundColor: propertyColor(p.id) }]} />
                  </View>
                  <Text style={[typography.body, { flex: 1 }]} numberOfLines={2}>{p.name}</Text>
                </Pressable>
              );
            })}

            {multiPropertyIds.length > 0 && (
              <View style={styles.splitBox}>
                <SegmentedControl
                  value={splitMode}
                  onChange={setSplitMode}
                  options={[
                    { value: 'EQUAL', label: t.expenseNew.splitEqual },
                    { value: 'CUSTOM', label: t.expenseNew.splitCustom },
                  ]}
                />

                <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                  {multiPropertyIds.map((id) => {
                    const p = properties.find((pr) => pr.id === id);
                    if (!p) return null;
                    return (
                      <View key={id} style={styles.splitRow}>
                        <PropertyThumb photoUrl={propertyCoverUrl(p, 90)} size={26} />
                        <Text style={[typography.body, { flex: 1 }]} numberOfLines={1}>{p.name}</Text>
                        {splitMode === 'EQUAL' ? (
                          <Text style={typography.bodyMuted}>{equalShares[id] ?? 0} MAD</Text>
                        ) : (
                          <View style={styles.splitInputWrap}>
                            <TextInput
                              value={customAmounts[id] ?? ''}
                              onChangeText={(v) => setCustomAmounts((prev) => ({ ...prev, [id]: v.replace(',', '.') }))}
                              keyboardType="decimal-pad"
                              placeholder="0"
                              placeholderTextColor={colors.inkFaint}
                              style={styles.splitInput}
                            />
                            <Text style={typography.caption}>MAD</Text>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>

                {splitMode === 'CUSTOM' && isValidAmount && (
                  <Text style={[typography.caption, { marginTop: spacing.sm, color: customMatchesTotal ? colors.primary : colors.danger }]}>
                    {t.expenseNew.splitAllocated(customSum, cents(amountNumber))}
                    {customMatchesTotal ? t.expenseNew.splitMatches : ''}
                  </Text>
                )}
              </View>
            )}
          </View>
        )}

        {scopeMode === 'BUSINESS' && (
          <View style={styles.businessNote}>
            <Ionicons name="briefcase-outline" size={16} color={colors.inkMuted} />
            <Text style={[typography.bodyMuted, { flex: 1 }]}>{t.expenseNew.businessNote}</Text>
          </View>
        )}

        <Text style={styles.sectionLabel}>{x.when}</Text>
        <View style={styles.chipRow}>
          <Chip label={t.expenseNew.dateToday} active={date === todayIso()} onPress={() => setDate(todayIso())} />
          <Chip label={t.expenseNew.dateYesterday} active={date === yesterdayIso()} onPress={() => setDate(yesterdayIso())} />
        </View>
        <View style={{ marginTop: spacing.sm }}>
          <DateField label={t.expenseNew.dateFormatLabel} value={date} onChange={setDate} />
        </View>

        <View style={{ marginTop: spacing.md }}>
          <TextField
            label={t.expenseNew.descriptionLabel}
            value={note}
            onChangeText={setNote}
            multiline
            numberOfLines={2}
            placeholder={t.expenseNew.descriptionPlaceholder}
          />
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        <Button
          label={isSubmitting ? t.expenseNew.saving : t.expenseNew.save}
          onPress={() => handleSubmit(false)}
          loading={isSubmitting}
          style={{ marginTop: spacing.lg }}
        />
        <Button label={x.saveAndNew} variant="outline" onPress={() => handleSubmit(true)} disabled={isSubmitting} style={{ marginTop: spacing.sm }} />
        <Text style={[typography.caption, { marginTop: spacing.sm, textAlign: 'center' }]}>{x.remembered}</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  sectionLabel: { ...typography.h3, marginTop: spacing.lg, marginBottom: spacing.sm },
  amountHint: { ...typography.label, textAlign: 'center' },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 8, marginTop: spacing.xs, borderBottomWidth: 2, borderBottomColor: colors.primary, paddingBottom: 4, alignSelf: 'center', minWidth: 200 },
  amountInput: { fontSize: 44, lineHeight: 52, fontWeight: '600', color: colors.ink, textAlign: 'center', minWidth: 120, padding: 0, fontVariant: ['tabular-nums'] },
  amountCur: { fontSize: 18, fontWeight: '600', color: colors.inkMuted },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { width: '31.5%', minHeight: 76, alignItems: 'center', justifyContent: 'center', gap: 6, padding: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  tileOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  tileText: { fontSize: 12, lineHeight: 15, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  propRow: { gap: spacing.sm, paddingVertical: 2 },
  propCard: { width: 104, alignItems: 'center', gap: 6, padding: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white },
  propCardOn: { borderColor: colors.primary, borderWidth: 2, padding: 7 },
  propName: { fontSize: 12, lineHeight: 15, fontWeight: '600', color: colors.ink, textAlign: 'center' },
  propCheck: { position: 'absolute', top: 6, end: 6, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  advancedLink: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, marginTop: spacing.xs },
  advancedText: { fontSize: 14, fontWeight: '500', color: colors.green700 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  optionList: { marginTop: spacing.md, gap: spacing.sm },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioActive: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  /**
   * The per-property colour, kept as a second identity cue now that the
   * photo leads — two properties can look alike in a thumbnail, and this is
   * the same colour they carry on the Calendar and the Expenses breakdown.
   * Clipped to the thumbnail's corner rather than sitting beside it, with a
   * white ring so it reads against a dark photo.
   */
  propertyDot: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: colors.white,
  },
  splitBox: {
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.sand,
  },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  splitInputWrap: { flexDirection: 'row', alignItems: 'center', gap: 4, width: 90 },
  splitInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: colors.white,
    textAlign: 'right',
  },
  businessNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.sand,
  },
  errorBox: { backgroundColor: colors.dangerBg, borderRadius: 10, padding: spacing.sm, marginTop: spacing.md },
  errorText: { color: colors.danger, fontSize: 13 },
});

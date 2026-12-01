import { useEffect, useState } from 'react';
import { View, StyleSheet, Pressable, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { TextField, Checkbox, ErrorBanner } from '@/components/ui';
import { Stepper } from '@/components/desk-ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { usePlannerStrings } from '@/lib/i18n/planner-strings';
import { useSetupStrings } from '@/lib/i18n/setup-strings';
import { useHostAccess } from '@/lib/access';
import { addDaysIso, dateLocale } from '@/lib/calendar-visuals';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';

export interface PriceTarget {
  propertyId: string;
  /** Hostels: the room type the price is for; none for a whole property. */
  roomTypeId?: string;
  title: string;
  date: string;
  rate: number | null;
  stopSell: boolean;
  currency: string;
}

/**
 * Change the price of one or more nights (and close them to bookings).
 * Saved as one range in one request: the server sends it to the channels
 * in a single batch, never one call per date.
 */
export function PriceSheet({ target, onClose, onSaved }: { target: PriceTarget | null; onClose: () => void; onSaved: () => void }) {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const { lang } = useLanguage();
  const p = usePlannerStrings();
  const { isManager } = useHostAccess();
  const { a11y } = useSetupStrings();
  const toast = useToast();
  const [nights, setNights] = useState(1);
  const [price, setPrice] = useState('');
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setNights(1);
    setPrice(target.rate != null ? String(target.rate) : '');
    setClosed(target.stopSell);
    setError(null);
  }, [target]);

  if (!target) return null;
  const locale = dateLocale(lang);
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const money = (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 2 })} ${target.currency}`;

  async function save() {
    if (!session || !target) return;
    const value = Number(price.replace(',', '.'));
    if (!closed && !(value > 0)) {
      setError(p.priceInvalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.rates.apply(
        target.propertyId,
        [
          {
            from: target.date,
            to: addDaysIso(target.date, nights - 1),
            ...(value > 0 ? { price: Math.round(value * 100) / 100 } : {}),
            stopSell: closed,
            ...(target.roomTypeId ? { roomTypeId: target.roomTypeId } : {}),
          },
        ],
        session.accessToken,
      );
      toast.show(p.priceSaved);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : p.priceError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={p.cancel}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            <View style={styles.grabber} />
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={typography.h2}>{p.priceTitle(target.title)}</Text>
                <Text style={typography.bodyMuted}>{day(target.date)}</Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={p.cancel}>
                <Ionicons name="close" size={22} color={colors.inkMuted} />
              </Pressable>
            </View>
            {target.rate != null && <Text style={styles.now}>{p.currentPrice(money(target.rate))}</Text>}

            {!isManager ? (
              <Text style={typography.bodyMuted}>{p.priceManagersOnly}</Text>
            ) : (
              <>
                <View style={styles.row}>
                  <View style={{ flex: 1.4 }}>
                    <TextField label={p.priceLabel(target.currency)} value={price} onChangeText={setPrice} keyboardType="decimal-pad" editable={!closed} />
                  </View>
                  <Stepper label={p.nights} value={nights} onChange={setNights} max={60} fewerLabel={a11y.fewer} moreLabel={a11y.more} />
                </View>
                {nights > 1 && (
                  <Text style={[typography.caption, { marginTop: -spacing.sm }]}>
                    {day(target.date)} → {day(addDaysIso(target.date, nights - 1))}
                  </Text>
                )}
                <Pressable onPress={() => setClosed((c) => !c)} style={styles.closeRow} accessibilityRole="checkbox" accessibilityState={{ checked: closed }}>
                  <Checkbox checked={closed} onChange={setClosed} label={p.stopSell} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.closeTitle}>{p.stopSell}</Text>
                    <Text style={typography.caption}>{p.stopSellHint}</Text>
                  </View>
                </Pressable>
                {error && <ErrorBanner message={error} />}
                <Button label={p.save} onPress={save} loading={busy} />
              </>
            )}
          </View>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.sand, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  now: { fontSize: 14, color: colors.ink, fontWeight: '500' },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  closeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  closeTitle: { fontSize: 15, fontWeight: '600', color: colors.ink },
});

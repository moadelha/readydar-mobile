import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { colors, radius, spacing, typography } from '@/theme';
import { useHostAccess } from '@/lib/access';
import { usePlanConsole } from '@/lib/plan-console';
import { useBlockStrings } from '@/lib/i18n/block-strings';
import { useProStrings } from '@/lib/i18n/pro-strings';
import { useNavStrings } from '@/lib/i18n/nav-strings';
import { useBookingStrings } from '@/lib/i18n/booking-strings';
import { rtlFlip } from '@/lib/rtl';

/**
 * The one "+" for everything a host makes: a new booking (with its check-in
 * link), a block, prices, an expense. Opens from Today and from Calendar;
 * from Calendar it starts on the property being looked at.
 *
 * Each row shows only when the server would allow it (same guards as the
 * screens it opens): check-in links need CHECKINS, the calendar ones
 * CALENDAR, prices Pro and a manager, expenses EXPENSES.
 */
export function AddSheet({ visible, onClose, propertyId, subtitle }: { visible: boolean; onClose: () => void; propertyId?: string; subtitle?: string }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { has, isManager } = useHostAccess();
  const { isPro } = usePlanConsole();
  const bs = useBlockStrings();
  const xs = useProStrings().expense;
  const ns = useNavStrings();
  const bks = useBookingStrings();
  const withPlace = propertyId ? { propertyId } : {};

  const rows = [
    // A direct guest: one flow saves the stay with its check-in link (block-dates, offline mode).
    has('CHECKINS') && {
      icon: 'person-add-outline',
      title: bks.title,
      desc: bks.sheetDesc,
      go: () => router.push({ pathname: '/host/block-dates', params: { ...withPlace, mode: 'offline' } }),
    },
    has('CALENDAR') && {
      icon: 'lock-closed-outline',
      title: bs.blockTitle,
      desc: bs.blockDesc,
      go: () => router.push({ pathname: '/host/block-dates', params: withPlace }),
    },
    has('CALENDAR') &&
      isPro &&
      isManager && {
        icon: 'pricetag-outline',
        title: bs.priceTitle,
        desc: bs.priceDesc,
        go: () => router.push({ pathname: '/host/block-dates', params: { ...withPlace, mode: 'price' } }),
      },
    has('EXPENSES') && {
      icon: 'receipt-outline',
      title: xs.title,
      desc: ns.expenseDesc,
      go: () => router.push('/host/expense/new'),
    },
  ].filter(Boolean) as { icon: string; title: string; desc: string; go: () => void }[];

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
          <Text style={typography.h2}>{bs.addTitle}</Text>
          {subtitle ? <Text style={[typography.bodyMuted, { marginTop: 2 }]}>{subtitle}</Text> : null}
          <View style={[styles.box, { marginTop: spacing.md }]}>
            {rows.map((o, i) => (
              <Pressable
                key={o.title}
                onPress={() => {
                  onClose();
                  o.go();
                }}
                style={({ pressed }) => [styles.row, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
              >
                <View style={styles.icon}>
                  <Ionicons name={o.icon as any} size={18} color={colors.green700} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[typography.body, { fontWeight: '600' }]}>{o.title}</Text>
                  <Text style={typography.caption}>{o.desc}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
              </Pressable>
            ))}
          </View>
          <Button label={bs.cancel} variant="outline" onPress={onClose} style={{ marginTop: spacing.md }} />
        </View>
      </Pressable>
    </Modal>
  );
}

/** The round green + that opens it, for a screen's header. */
export function AddButton({ onPress, label }: { onPress: () => void; label: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.plus, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={label} hitSlop={4}>
      <Ionicons name="add" size={24} color={colors.onPrimary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg },
  box: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.white },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, minHeight: 64 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  icon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  plus: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
});

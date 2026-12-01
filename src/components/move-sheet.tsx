import { useState } from 'react';
import { View, StyleSheet, Pressable, Modal, ScrollView, Alert, ActivityIndicator } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/text';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, RoomGrid } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useHostelStrings } from '@/lib/i18n/hostel-strings';
import { usePlannerStrings } from '@/lib/i18n/planner-strings';
import { dateLocale } from '@/lib/calendar-visuals';
import { unitLabel } from '@/lib/hostel';
import { useToast } from '@/lib/toast';
import { colors, fonts, radius, spacing, typography } from '@/theme';

export interface MoveTarget {
  reservationId: string;
  guestName: string;
  /** The room / bed the stay is in now. */
  unitId: string | null;
  /** First night moved (today for a guest already here) and the morning they leave. */
  from: string;
  to: string;
}

type RoomType = { id: string; name: string; kind: 'PRIVATE' | 'DORM' };

/**
 * Moves a stay to another room or bed: lists the ones free for every
 * remaining night, its own room type first. Another room type asks first
 * whether to charge the price difference (POST /room-units/move).
 */
export function MoveSheet({
  target,
  grid,
  roomTypes,
  onClose,
  onMoved,
}: {
  target: MoveTarget | null;
  grid: RoomGrid | null;
  roomTypes: RoomType[];
  onClose: () => void;
  onMoved: () => void;
}) {
  const { session } = useAuth();
  const insets = useSafeAreaInsets();
  const { lang } = useLanguage();
  const hs = useHostelStrings();
  const p = usePlannerStrings();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  if (!target || !grid) return null;
  const locale = dateLocale(lang);
  const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const typeOf = (id: string) => roomTypes.find((r) => r.id === id);
  const current = grid.units.find((u) => u.id === target.unitId) ?? null;

  // Free for every night moved: no other stay on it, not out of order.
  const free = grid.units.filter(
    (u) =>
      u.id !== target.unitId &&
      !(u.outOfOrderUntil && u.outOfOrderUntil > target.from) &&
      u.hkStatus !== 'OUT_OF_ORDER' &&
      !grid.assignments.some((a) => a.roomUnitId === u.id && a.reservationId !== target.reservationId && a.startDate < target.to && a.endDate > target.from),
  );
  const same = free.filter((u) => current && u.roomTypeId === current.roomTypeId);
  const others = free.filter((u) => !current || u.roomTypeId !== current.roomTypeId);
  const label = (u: RoomGrid['units'][number]) => unitLabel(u.name, typeOf(u.roomTypeId)?.kind, hs);

  async function doMove(u: RoomGrid['units'][number], change?: 'charge' | 'free') {
    if (!session || !target) return;
    setBusy(u.id);
    try {
      // From the first night moved: nights already slept stay where they were.
      await api.roomUnits.move({ reservationId: target.reservationId, toUnitId: u.id, fromDate: target.from, ...(change ? { change } : {}) }, session.accessToken);
      toast.show(p.moved(`${typeOf(u.roomTypeId)?.name ?? ''} · ${label(u)}`));
      onMoved();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : p.moveError, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function pick(u: RoomGrid['units'][number]) {
    if (!session || !target) return;
    const where = `${typeOf(u.roomTypeId)?.name ?? ''} · ${label(u)}`;
    if (current && u.roomTypeId === current.roomTypeId) {
      Alert.alert(p.moveConfirm(target.guestName, where), undefined, [
        { text: p.cancel, style: 'cancel' },
        { text: p.move, onPress: () => doMove(u) },
      ]);
      return;
    }
    // Another room type: what it changes on the bill first.
    setBusy(u.id);
    try {
      const q = await api.roomUnits.quote(target.reservationId, u.id, target.from, session.accessToken);
      setBusy(null);
      if (!q.typeChange) return doMove(u);
      const money = (n: number) => `${n.toLocaleString(locale, { maximumFractionDigits: 2 })} ${q.currency}`;
      // A dearer room: charge the difference or offer it. The same or cheaper: nothing to charge.
      const body = `${p.typeChangeBody(q.nights, money(q.bookedPerNight), money(q.newPerNight))}${q.difference > 0 ? '' : `
${p.noDifference}`}`;
      Alert.alert(p.typeChangeTitle(where), body, [
        { text: p.cancel, style: 'cancel' },
        ...(q.difference > 0 ? [{ text: p.charge(`+${money(q.difference)}`), onPress: () => doMove(u, 'charge') }] : []),
        { text: q.difference > 0 ? p.offer : p.move, onPress: () => doMove(u, 'free') },
      ]);
    } catch (err) {
      setBusy(null);
      toast.show(err instanceof ApiError ? err.message : p.moveError, 'error');
    }
  }

  function section(title: string, list: RoomGrid['units']) {
    if (!list.length) return null;
    const byType = new Map<string, RoomGrid['units']>();
    for (const u of list) byType.set(u.roomTypeId, [...(byType.get(u.roomTypeId) ?? []), u]);
    return (
      <View style={{ gap: spacing.sm }}>
        <Text style={typography.label}>{title}</Text>
        {[...byType.entries()].map(([typeId, units]) => (
          <View key={typeId} style={{ gap: 6 }}>
            <Text style={styles.typeName}>{typeOf(typeId)?.name}</Text>
            <View style={styles.units}>
              {units.map((u) => (
                <Pressable
                  key={u.id}
                  onPress={() => pick(u)}
                  disabled={busy !== null}
                  style={({ pressed }) => [styles.unit, pressed && { backgroundColor: colors.successBg }]}
                  accessibilityRole="button"
                  accessibilityLabel={`${typeOf(typeId)?.name} ${label(u)}`}
                >
                  {busy === u.id ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={[styles.unitText, lang === 'AR' && { fontFamily: undefined, fontWeight: '500' }]}>{label(u)}</Text>}
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={p.cancel}>
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
          <View style={styles.grabber} />
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={typography.h2}>{p.moveTitle(target.guestName)}</Text>
              <Text style={typography.bodyMuted}>{p.moveIntro(day(target.from))}</Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={p.cancel}>
              <Ionicons name="close" size={22} color={colors.inkMuted} />
            </Pressable>
          </View>
          <ScrollView style={{ maxHeight: 440 }} contentContainerStyle={{ gap: spacing.lg, paddingBottom: spacing.sm }}>
            {free.length === 0 ? (
              <Text style={typography.bodyMuted}>{p.noFree}</Text>
            ) : (
              <>
                {section(p.sameType, same)}
                {section(p.otherTypes, others)}
              </>
            )}
          </ScrollView>
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.sand, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  typeName: { fontSize: 14, fontWeight: '600', color: colors.ink },
  units: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  unit: {
    minWidth: 76,
    minHeight: 44,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.white,
  },
  unitText: { fontFamily: fonts.mono, fontSize: 13, color: colors.ink },
});

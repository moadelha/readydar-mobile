import { useEffect, useState, type ReactNode } from 'react';
import { View, StyleSheet, Pressable, Modal, ScrollView, Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { TextField } from '@/components/ui';
import { Button } from '@/components/Button';
import { api, ApiError, type Property, type PropertyDetailsPayload } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { useDetailsStrings } from '@/lib/i18n/details-strings';
import { rtlFlip } from '@/lib/rtl';
import { colors, radius, spacing, typography } from '@/theme';

type Group = 'arrival' | 'gettingIn' | 'duringStay';
type Field = keyof PropertyDetailsPayload;

const GROUP_FIELDS: Record<Group, Field[]> = {
  arrival: ['checkInTime', 'checkOutTime', 'googleMapsUrl', 'apartmentNumber', 'floor'],
  gettingIn: ['doorAccessCode', 'gateCode', 'accessInstructions'],
  duringStay: ['wifiInfo', 'houseRules'],
};

const blank = (v?: string | null) => !v || !v.trim();

/**
 * The property's Details tab: every field a guest gets, always shown (an
 * imported Airbnb listing used to show almost nothing, because empty fields
 * were hidden), the missing ones marked "+ Add". Editing is one short sheet
 * per group, saved with PATCH /properties/:id/details.
 */
export function PropertyDetails({
  property,
  canEdit,
  token,
  doorPhotoCount,
  doorPhotos,
  roomsLine,
  onSaved,
}: {
  property: Property;
  canEdit: boolean;
  token: string;
  doorPhotoCount: number;
  /** The door-photo grid, owned by the screen (upload/delete live there). */
  doorPhotos: ReactNode;
  roomsLine: string;
  onSaved: (p: Property) => void;
}) {
  const d = useDetailsStrings();
  const [open, setOpen] = useState<Group | null>(null);

  // What a guest really needs; gate code and apartment don't apply everywhere, so they don't count.
  const essentials = [
    !blank(property.checkInTime) || !blank(property.checkOutTime),
    !blank(property.googleMapsUrl),
    !blank(property.doorAccessCode) || !blank(property.accessInstructions),
    doorPhotoCount > 0,
    !blank(property.wifiInfo),
    !blank(property.houseRules),
  ];
  const done = essentials.filter(Boolean).length;
  const left = essentials.length - done;

  const apartment = [property.apartmentNumber, property.floor].filter((v) => !blank(v)).join(' · ');

  return (
    <View>
      <View style={styles.progress}>
        <View style={styles.progressHead}>
          <Text style={styles.progressTitle}>{d.progressTitle(done, essentials.length)}</Text>
          <Text style={typography.caption}>{left === 0 ? d.progressAllDone : d.progressLeft(left)}</Text>
        </View>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${Math.round((done / essentials.length) * 100)}%`, backgroundColor: left === 0 ? colors.green500 : colors.accent }]} />
        </View>
        {left > 0 && <Text style={typography.caption}>{d.progressBody}</Text>}
      </View>

      <GroupHead title={d.arrival} onEdit={canEdit ? () => setOpen('arrival') : undefined} />
      <View style={styles.box}>
        <Row icon="time-outline" label={d.times} value={blank(property.checkInTime) && blank(property.checkOutTime) ? null : d.timesValue(property.checkInTime || '—', property.checkOutTime || '—')} onPress={canEdit ? () => setOpen('arrival') : undefined} />
        <Row icon="location-outline" label={d.mapPin} value={blank(property.googleMapsUrl) ? null : d.mapPinSet} onPress={canEdit ? () => setOpen('arrival') : undefined} />
        <Row icon="business-outline" label={d.apartment} value={apartment || null} optional onPress={canEdit ? () => setOpen('arrival') : undefined} last />
      </View>

      <GroupHead title={d.gettingIn} onEdit={canEdit ? () => setOpen('gettingIn') : undefined} />
      <View style={styles.box}>
        <Row icon="keypad-outline" label={d.doorCode} value={property.doorAccessCode || null} onPress={canEdit ? () => setOpen('gettingIn') : undefined} />
        <Row icon="home-outline" label={d.gateCode} value={property.gateCode || null} optional onPress={canEdit ? () => setOpen('gettingIn') : undefined} />
        <Row icon="reader-outline" label={d.howToGetIn} value={property.accessInstructions || null} placeholder={d.howToGetInHint} onPress={canEdit ? () => setOpen('gettingIn') : undefined} />
        <View style={styles.photosBlock}>
          <Text style={styles.rowLabel}>{d.doorPhotos}</Text>
          {doorPhotos}
        </View>
      </View>

      <GroupHead title={d.duringStay} onEdit={canEdit ? () => setOpen('duringStay') : undefined} />
      <View style={styles.box}>
        <Row icon="wifi-outline" label={d.wifi} value={property.wifiInfo || null} placeholder={d.wifiHint} onPress={canEdit ? () => setOpen('duringStay') : undefined} />
        <Row icon="document-text-outline" label={d.houseRules} value={property.houseRules || null} onPress={canEdit ? () => setOpen('duringStay') : undefined} />
        <Row icon="bed-outline" label={d.rooms} value={roomsLine} last />
      </View>

      {open && (
        <EditSheet
          group={open}
          property={property}
          token={token}
          onClose={() => setOpen(null)}
          onSaved={(p) => {
            onSaved(p);
            setOpen(null);
          }}
        />
      )}
    </View>
  );
}

function GroupHead({ title, onEdit }: { title: string; onEdit?: () => void }) {
  const d = useDetailsStrings();
  return (
    <View style={styles.groupHead}>
      <Text style={styles.groupTitle}>{title}</Text>
      {onEdit && (
        <Pressable onPress={onEdit} hitSlop={10} accessibilityRole="button">
          <Text style={styles.link}>{d.edit}</Text>
        </Pressable>
      )}
    </View>
  );
}

function Row({
  icon,
  label,
  value,
  placeholder,
  optional,
  onPress,
  last,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string | null;
  placeholder?: string;
  /** Not every place has one: missing isn't flagged in orange. */
  optional?: boolean;
  onPress?: () => void;
  last?: boolean;
}) {
  const d = useDetailsStrings();
  const missing = value == null;
  const flag = missing && !optional;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.row, !last && styles.rowDivider, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      <View style={[styles.icon, flag && { backgroundColor: colors.warningBg }]}>
        <Ionicons name={icon} size={16} color={flag ? colors.warning : colors.inkMuted} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={[typography.caption, !missing && { color: colors.inkMuted }]} numberOfLines={2}>
          {missing ? placeholder ?? d.notAdded : value}
        </Text>
      </View>
      {onPress &&
        (missing ? (
          <Text style={styles.link}>{d.add}</Text>
        ) : (
          <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
        ))}
    </Pressable>
  );
}

/** Android draws edge to edge, so the window doesn't shrink for the keyboard: lift the sheet by hand. */
function useKeyboardLift() {
  const [lift, setLift] = useState(0);
  useEffect(() => {
    const show = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hide = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const subs = [
      Keyboard.addListener(show, (e) => setLift(Math.round(e.endCoordinates.height))),
      Keyboard.addListener(hide, () => setLift(0)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);
  return lift;
}

function EditSheet({
  group,
  property,
  token,
  onClose,
  onSaved,
}: {
  group: Group;
  property: Property;
  token: string;
  onClose: () => void;
  onSaved: (p: Property) => void;
}) {
  const d = useDetailsStrings();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const lift = useKeyboardLift();
  const fields = GROUP_FIELDS[group];
  const [values, setValues] = useState<Record<Field, string>>(() => {
    const v = {} as Record<Field, string>;
    for (const f of fields) v[f] = ((property as unknown as Record<string, string | null | undefined>)[f] ?? '') as string;
    return v;
  });
  const [saving, setSaving] = useState(false);
  const set = (f: Field) => (text: string) => setValues((v) => ({ ...v, [f]: text }));

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const payload: PropertyDetailsPayload = {};
      for (const f of fields) payload[f] = values[f] ?? '';
      const updated = await api.automation.setDetails(property.id, payload, token);
      // The answer carries the door photos too; keep the rest of the screen's property as it was.
      onSaved({ ...property, ...pick(updated, fields) });
      toast.show(d.saved, 'success');
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : d.saveError, 'error');
    } finally {
      setSaving(false);
    }
  }

  const title = group === 'arrival' ? d.arrival : group === 'gettingIn' ? d.gettingIn : d.duringStay;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View
          style={[styles.sheet, { paddingBottom: spacing.lg + (lift > 0 ? (Platform.OS === 'ios' ? lift : lift + spacing.sm) : insets.bottom) }]}
          onStartShouldSetResponder={() => true}
        >
          <View style={styles.grab} />
          <View style={styles.sheetHead}>
            <Text style={typography.h2}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button">
              <Text style={[typography.body, { color: colors.inkMuted }]}>{d.cancel}</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" style={{ maxHeight: 460 }}>
            {group === 'arrival' && (
              <>
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <TextField label={d.checkInTime} value={values.checkInTime} onChangeText={set('checkInTime')} placeholder="15:00" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField label={d.checkOutTime} value={values.checkOutTime} onChangeText={set('checkOutTime')} placeholder="11:00" />
                  </View>
                </View>
                <TextField label={d.mapPinLabel} value={values.googleMapsUrl} onChangeText={set('googleMapsUrl')} placeholder="https://maps.app.goo.gl/…" keyboardType="url" />
                <Text style={[typography.caption, styles.help]}>{d.mapPinHint}</Text>
                <View style={styles.pair}>
                  <View style={{ flex: 1 }}>
                    <TextField label={d.apartmentNumber} value={values.apartmentNumber} onChangeText={set('apartmentNumber')} placeholder={d.noneHint} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <TextField label={d.floor} value={values.floor} onChangeText={set('floor')} />
                  </View>
                </View>
              </>
            )}
            {group === 'gettingIn' && (
              <>
                <TextField label={d.doorCode} value={values.doorAccessCode} onChangeText={set('doorAccessCode')} />
                <TextField label={d.gateCode} value={values.gateCode} onChangeText={set('gateCode')} placeholder={d.noneHint} />
                <TextField
                  label={d.howToGetIn}
                  value={values.accessInstructions}
                  onChangeText={set('accessInstructions')}
                  placeholder={d.howToGetInHint}
                  autoCapitalize="sentences"
                  multiline
                  style={styles.multi}
                />
                <Text style={[typography.caption, styles.help]}>{d.howToGetInHelp}</Text>
              </>
            )}
            {group === 'duringStay' && (
              <>
                <TextField label={d.wifi} value={values.wifiInfo} onChangeText={set('wifiInfo')} placeholder={d.wifiPlaceholder} />
                <TextField label={d.houseRules} value={values.houseRules} onChangeText={set('houseRules')} autoCapitalize="sentences" multiline style={styles.multi} />
              </>
            )}
          </ScrollView>
          <Button label={saving ? d.saving : d.save} onPress={save} loading={saving} />
        </View>
      </Pressable>
    </Modal>
  );
}

function pick(p: Property, fields: Field[]): Partial<Property> {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = (p as unknown as Record<string, unknown>)[f] ?? null;
  return out as Partial<Property>;
}

const styles = StyleSheet.create({
  progress: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.md, gap: spacing.sm, marginTop: spacing.md },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: spacing.sm },
  progressTitle: { fontSize: 15, fontWeight: '600', color: colors.ink, flexShrink: 1 },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.surface2, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: spacing.lg, marginBottom: spacing.sm, paddingHorizontal: 2 },
  groupTitle: { fontSize: 12, fontWeight: '600', color: colors.inkMuted, textTransform: 'uppercase', letterSpacing: 0.4 },
  link: { fontSize: 13, fontWeight: '600', color: colors.green700 },
  box: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, minHeight: 56, paddingVertical: spacing.sm },
  rowDivider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { fontSize: 14, fontWeight: '500', color: colors.ink },
  icon: { width: 30, height: 30, borderRadius: 8, backgroundColor: colors.surface2, alignItems: 'center', justifyContent: 'center' },
  photosBlock: { borderTopWidth: 1, borderTopColor: colors.border, padding: spacing.md, gap: spacing.sm },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.xs },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  pair: { flexDirection: 'row', gap: spacing.sm },
  help: { marginTop: -spacing.sm, marginBottom: spacing.md },
  multi: { minHeight: 96, textAlignVertical: 'top', paddingTop: spacing.sm },
});

import { useMemo, useState } from 'react';
import { View, StyleSheet, Pressable, Modal, FlatList, SafeAreaView, ScrollView } from 'react-native';
import { Text, TextInput } from '@/components/text';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, radius, spacing, typography } from '@/theme';
import { Chip } from './ui';
import { propertyCoverUrl, type Property } from '@/lib/api';
import { PropertyThumb } from './host-ui';
import { useSetupStrings } from '@/lib/i18n/setup-strings';
import { byName } from '@/lib/chosen-property';

/** A pinned option shown above the property list (e.g. "All properties", "General"). */
export interface PropertySelectExtraOption {
  value: string;
  label: string;
}

interface PropertySelectProps {
  /** Field label shown above the control (only used in field mode, i.e. when chips aren't used). */
  label?: string;
  properties: Property[];
  /** Currently selected id — a property id, an extra option's value, or null. */
  value: string | null;
  onChange: (value: string | null) => void;
  /** Pinned options shown before the properties (e.g. "All properties", "General (no property)"). */
  extraOptions?: PropertySelectExtraOption[];
  /** Above this many properties, switch from a chip row to a tappable field + searchable modal. Default 6. */
  chipThreshold?: number;
}

function labelFor(value: string | null, properties: Property[], extraOptions: PropertySelectExtraOption[], fallback: string) {
  if (value === null) {
    const none = extraOptions.find((o) => o.value === '__NONE__');
    return none?.label ?? fallback;
  }
  const extra = extraOptions.find((o) => o.value === value);
  if (extra) return extra.label;
  const property = properties.find((p) => p.id === value);
  return property?.name ?? fallback;
}

/**
 * Adaptive property picker. With a handful of properties it renders the
 * familiar chip row; once a host has more than `chipThreshold` properties
 * (the default assumes 20+ becomes unwieldy as chips), it switches to a
 * tappable field that opens a searchable full-screen modal list instead.
 */
export function PropertySelect({
  label,
  value,
  onChange,
  extraOptions = [],
  chipThreshold = 6,
  properties: given,
}: PropertySelectProps) {
  // The same order on every screen (the API and the hostel board each sort
  // their own way): by name.
  const properties = useMemo(() => byName(given, (p) => p.name), [given]);
  const { select: s, a11y } = useSetupStrings();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');

  const useChips = properties.length <= chipThreshold;

  const filteredProperties = useMemo(() => {
    if (!query.trim()) return properties;
    const q = query.trim().toLowerCase();
    return properties.filter((p) => p.name.toLowerCase().includes(q) || p.city?.name?.toLowerCase().includes(q));
  }, [properties, query]);

  const filteredExtras = useMemo(() => {
    if (!query.trim()) return extraOptions;
    const q = query.trim().toLowerCase();
    return extraOptions.filter((o) => o.label.toLowerCase().includes(q));
  }, [extraOptions, query]);

  if (useChips) {
    // One row that scrolls sideways, edge to edge, rather than chips that
    // wrap: five properties wrapped to three rows and pushed the calendar
    // itself half a screen down.
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.chipScroll}
        contentContainerStyle={styles.chipRow}
        keyboardShouldPersistTaps="handled"
      >
        {extraOptions.map((opt) => (
          <Chip key={opt.value} label={opt.label} active={value === opt.value} onPress={() => onChange(opt.value === '__NONE__' ? null : opt.value)} />
        ))}
        {properties.map((p) => (
          <Chip
            key={p.id}
            label={p.name}
            imageUrl={propertyCoverUrl(p, 64)}
            active={value === p.id}
            onPress={() => onChange(p.id)}
          />
        ))}
      </ScrollView>
    );
  }

  function handleSelect(nextValue: string | null) {
    onChange(nextValue);
    setQuery('');
    setIsOpen(false);
  }

  return (
    <>
      {label && <Text style={styles.fieldLabel}>{label}</Text>}
      <Pressable style={styles.field} onPress={() => setIsOpen(true)}>
        <Text style={styles.fieldValue} numberOfLines={1}>
          {labelFor(value, properties, extraOptions, s.title)}
        </Text>
        <Ionicons name="chevron-down" size={18} color={colors.inkFaint} />
      </Pressable>

      <Modal visible={isOpen} animationType="slide" onRequestClose={() => setIsOpen(false)}>
        <SafeAreaView style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Text style={typography.h2}>{label || s.title}</Text>
            <Pressable onPress={() => setIsOpen(false)} hitSlop={10} accessibilityRole="button" accessibilityLabel={a11y.close}>
              <Ionicons name="close" size={24} color={colors.ink} />
            </Pressable>
          </View>

          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={16} color={colors.inkFaint} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={s.search}
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              autoCapitalize="none"
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} hitSlop={14} accessibilityRole="button" accessibilityLabel={a11y.clear}>
                <Ionicons name="close-circle" size={16} color={colors.inkFaint} />
              </Pressable>
            )}
          </View>

          <FlatList
            data={[
              ...filteredExtras.map((o) => ({ kind: 'extra' as const, id: o.value, label: o.label })),
              ...filteredProperties.map((p) => ({
                kind: 'property' as const,
                id: p.id,
                label: p.name,
                city: p.city?.name,
                photoUrl: propertyCoverUrl(p, 110),
              })),
            ]}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={[typography.bodyMuted, styles.emptyText]}>No properties match "{query}".</Text>
            }
            renderItem={({ item }) => {
              const resolvedValue = item.kind === 'extra' && item.id === '__NONE__' ? null : item.id;
              const selected = value === resolvedValue;
              return (
                <Pressable style={styles.row} onPress={() => handleSelect(resolvedValue)}>
                  {item.kind === 'property' && <PropertyThumb photoUrl={item.photoUrl} size={40} />}
                  <View style={{ flex: 1 }}>
                    <Text style={typography.body}>{item.label}</Text>
                    {item.kind === 'property' && item.city && <Text style={typography.caption}>{item.city}</Text>}
                  </View>
                  {selected && <Ionicons name="checkmark" size={18} color={colors.primary} />}
                </Pressable>
              );
            }}
          />
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  // Both callers sit inside the screen's 24pt side padding; bleed past it so
  // chips scroll in from the edge instead of being clipped mid-screen.
  chipScroll: { marginHorizontal: -spacing.lg, flexGrow: 0 },
  chipRow: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg },
  fieldLabel: { ...typography.bodyMuted, fontWeight: '600', marginBottom: spacing.xs },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    backgroundColor: colors.white,
  },
  fieldValue: { ...typography.body, flex: 1, marginRight: spacing.sm },
  modalScreen: { flex: 1, backgroundColor: colors.sand },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, paddingVertical: 10, fontSize: 15, color: colors.ink },
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  emptyText: { textAlign: 'center', marginTop: spacing.xl },
});

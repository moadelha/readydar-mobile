import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, View, Pressable, StyleSheet, Image, FlatList, ScrollView, useWindowDimensions, PixelRatio, I18nManager } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { colors, radius, spacing, typography } from '@/theme';
import { resolveUploadUrl, resolveThumbnailUrl, type CleaningReportPhoto } from '@/lib/api';
import { useReportCameraStrings } from '@/lib/i18n/report-camera-strings';
import { rtlFlip } from '@/lib/rtl';

export const thumbOf = (p: CleaningReportPhoto, size: number) =>
  p.thumbUrl ? p.thumbUrl : p.url ? resolveThumbnailUrl(p.url, PixelRatio.getPixelSizeForLayoutSize(size)) : undefined;

/**
 * One photo big, swipe for the next. While the report is open, Delete and
 * Keep sit at the bottom; once it's sent, only Back.
 */
export function PhotoPager({
  photos,
  startId,
  canDelete,
  onDelete,
  onClose,
}: {
  photos: CleaningReportPhoto[];
  startId: string | null;
  canDelete: boolean;
  onDelete: (p: CleaningReportPhoto) => void;
  onClose: () => void;
}) {
  const s = useReportCameraStrings();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const start = Math.max(0, photos.findIndex((p) => p.id === startId));
  const [index, setIndex] = useState(start);
  const list = useRef<FlatList<CleaningReportPhoto>>(null);
  useEffect(() => setIndex(start), [startId, start]);

  const current = photos[Math.min(index, photos.length - 1)];
  const inRoom = current ? photos.filter((p) => p.section === current.section) : [];
  const posInRoom = current ? inRoom.findIndex((p) => p.id === current.id) + 1 : 0;

  return (
    <Modal visible={!!startId && photos.length > 0} animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.pagerRoot}>
        {!!startId && (
          <FlatList
            ref={list}
            data={photos}
            keyExtractor={(p) => p.id}
            horizontal
            pagingEnabled
            inverted={I18nManager.isRTL}
            initialScrollIndex={start}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
            renderItem={({ item }) => (
              <View style={{ width, height, justifyContent: 'center' }}>
                {item.url && <Image source={{ uri: resolveUploadUrl(item.url) }} style={{ width, height: height * 0.62 }} resizeMode="contain" />}
              </View>
            )}
          />
        )}
        <View style={[styles.pagerTop, { paddingTop: insets.top + spacing.sm }]}>
          <Pressable onPress={onClose} style={styles.pagerRound} hitSlop={8} accessibilityRole="button" accessibilityLabel={s.back}>
            <Ionicons name="chevron-back" size={22} color="#fff" style={rtlFlip} />
          </Pressable>
          {current && <Text style={styles.pagerTitle}>{s.ofCount(current.section, posInRoom, inRoom.length)}</Text>}
          <View style={{ width: 44 }} />
        </View>
        {canDelete && current && (
          <View style={[styles.pagerBottom, { paddingBottom: insets.bottom + spacing.lg }]}>
            <Pressable onPress={() => onDelete(current)} style={styles.deleteBtn} accessibilityRole="button">
              <Ionicons name="close" size={18} color="#F2A49B" />
              <Text style={styles.deleteText}>{s.delete}</Text>
            </Pressable>
            <Pressable onPress={onClose} style={styles.keepBtn} accessibilityRole="button">
              <Text style={styles.keepText}>{s.keep}</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  );
}

/**
 * Every photo by room before the report goes out. Rooms with no photo are
 * pointed out but don't block sending: not every flat has an outdoor area.
 */
export function ReviewSheet({
  visible,
  sections,
  missing,
  pending,
  sending,
  onOpen,
  onRemove,
  onSend,
  onClose,
  children,
}: {
  visible: boolean;
  children?: ReactNode;
  sections: { section: string; photos: CleaningReportPhoto[] }[];
  missing: string[];
  pending: number;
  sending: boolean;
  onOpen: (p: CleaningReportPhoto) => void;
  onRemove: (p: CleaningReportPhoto) => void;
  onSend: () => void;
  onClose: () => void;
}) {
  const s = useReportCameraStrings();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const total = sections.reduce((n, x) => n + x.photos.length, 0);
  const tile = Math.floor((width - spacing.lg * 2 - spacing.sm * 2) / 3);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} presentationStyle="fullScreen">
      <View style={[styles.reviewRoot, { paddingTop: insets.top }]}>
        <View style={styles.reviewTop}>
          <Pressable onPress={onClose} style={styles.reviewBack} hitSlop={8} accessibilityRole="button" accessibilityLabel={s.back}>
            <Ionicons name="chevron-back" size={22} color={colors.ink} style={rtlFlip} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={typography.h3}>{s.reviewTitle}</Text>
            <Text style={typography.caption}>{s.reviewSubtitle(total)}</Text>
          </View>
        </View>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, paddingBottom: 200 }}>
          {sections.map(({ section, photos }) => (
            <View key={section} style={{ gap: spacing.sm }}>
              <Text style={typography.label}>{`${section} · ${photos.length}`}</Text>
              <View style={styles.grid}>
                {photos.map((p) => (
                  <View key={p.id}>
                    <Pressable onPress={() => onOpen(p)} accessibilityRole="imagebutton" accessibilityLabel={section}>
                      <Image source={{ uri: thumbOf(p, tile) }} style={{ width: tile, height: tile, borderRadius: radius.md, backgroundColor: colors.border }} />
                    </Pressable>
                    <XBadge onPress={() => onRemove(p)} label={s.delete} />
                  </View>
                ))}
              </View>
            </View>
          ))}
          {missing.length > 0 && (
            <View style={styles.missing}>
              <Ionicons name="camera-outline" size={18} color={colors.warning} />
              <View style={{ flex: 1 }}>
                <Text style={styles.missingTitle}>{s.missingTitle(missing.join(', '))}</Text>
                <Text style={typography.caption}>{s.missingBody}</Text>
              </View>
            </View>
          )}
        </ScrollView>
        <View style={[styles.reviewBottom, { paddingBottom: insets.bottom + spacing.md }]}>
          <Button
            label={pending > 0 ? s.waitUploads(pending) : s.send}
            onPress={onSend}
            loading={sending}
            disabled={total === 0 || pending > 0}
          />
          <Button label={s.keepShooting} onPress={onClose} variant="outline" />
        </View>
        {/* The big view, presented from inside this sheet (iPhone won't open a second sheet while this one closes). */}
        {children}
      </View>
    </Modal>
  );
}

/** The ✕ on a photo's corner. */
export function XBadge({ onPress, label, disabled }: { onPress: () => void; label: string; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={styles.x} hitSlop={10} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name="close" size={14} color="#fff" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pagerRoot: { flex: 1, backgroundColor: '#0A0D0C' },
  pagerTop: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md },
  pagerRound: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  pagerTitle: { color: '#fff', fontSize: 15, fontWeight: '600', flexShrink: 1 },
  pagerBottom: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: 0, flexDirection: 'row', gap: spacing.sm },
  deleteBtn: { flex: 1, minHeight: 50, borderRadius: radius.md, borderWidth: 1, borderColor: '#5A2A25', flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center' },
  deleteText: { color: '#F2A49B', fontSize: 15, fontWeight: '600' },
  keepBtn: { flex: 1, minHeight: 50, borderRadius: radius.md, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  keepText: { color: '#033E35', fontSize: 15, fontWeight: '600' },
  reviewRoot: { flex: 1, backgroundColor: colors.sand },
  reviewTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.white },
  reviewBack: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  missing: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center', padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.warningBg },
  missingTitle: { fontSize: 14, fontWeight: '600', color: colors.ink },
  reviewBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.sand, borderTopWidth: 1, borderTopColor: colors.border },
  x: {
    position: 'absolute',
    top: -7,
    end: -7,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#141A18',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

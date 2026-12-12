import { useRef, useState, type ComponentType } from 'react';
import { Modal, View, Pressable, StyleSheet, Image, ActivityIndicator, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { radius, spacing } from '@/theme';
import { useReportCameraStrings } from '@/lib/i18n/report-camera-strings';

/**
 * The camera lives in the app's native build, so an app installed before it
 * was added doesn't have it. Those phones still get this code by an
 * over-the-air update: importing expo-camera there would crash at start, so
 * it's only loaded when the native part is present. Without it the report
 * falls back to the phone's own camera.
 */
type CameraModule = typeof import('expo-camera');
type ManipulatorModule = typeof import('expo-image-manipulator');

function load<T>(nativeName: string, get: () => T): T | null {
  if (Platform.OS !== 'web' && !requireOptionalNativeModule(nativeName)) return null;
  try {
    return get();
  } catch {
    return null;
  }
}

const cameraModule = load<CameraModule>('ExpoCamera', () => require('expo-camera'));
const manipulatorModule = load<ManipulatorModule>('ExpoImageManipulator', () => require('expo-image-manipulator'));

/** True when the in-app camera can be used on this phone. */
export const inAppCameraAvailable = !!cameraModule;

/** About 300 KB instead of 2–3 MB: quick on mobile data, still shows a stain or a crack. */
const MAX_WIDTH = 1600;

async function shrink(uri: string, width: number): Promise<string> {
  if (!manipulatorModule || width <= MAX_WIDTH) return uri;
  try {
    const out = await manipulatorModule.manipulateAsync(uri, [{ resize: { width: MAX_WIDTH } }], {
      compress: 0.6,
      format: manipulatorModule.SaveFormat.JPEG,
    });
    return out.uri;
  } catch {
    return uri;
  }
}

/**
 * Full-screen camera for one room. The shutter saves at once (no "Use
 * photo" step) and the camera stays open for the next shot. The last photo
 * sits in the corner with an ✕, so a bad shot is undone without leaving.
 */
export function ReportCamera({
  visible,
  room,
  count,
  lastUri,
  onShot,
  onUndo,
  onClose,
}: {
  visible: boolean;
  room: string;
  /** Photos of this room so far, this one included. */
  count: number;
  /** The last photo taken in this camera session, for the corner preview. */
  lastUri: string | null;
  onShot: (uri: string, capturedAt: string) => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const s = useReportCameraStrings();
  const insets = useSafeAreaInsets();
  const ref = useRef<{ takePictureAsync: (o?: object) => Promise<{ uri: string; width: number } | undefined> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [flash, setFlash] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!cameraModule) return null;
  const CameraView = cameraModule.CameraView as unknown as ComponentType<Record<string, unknown>>;

  async function shoot() {
    if (busy || !ref.current) return;
    setBusy(true);
    setFailed(false);
    const capturedAt = new Date().toISOString();
    try {
      const pic = await ref.current.takePictureAsync({ quality: manipulatorModule ? 0.8 : 0.5, skipProcessing: false });
      if (!pic?.uri) throw new Error('no photo');
      setFlash(true);
      setTimeout(() => setFlash(false), 120);
      onShot(await shrink(pic.uri, pic.width), capturedAt);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        {visible && (
          <CameraView ref={ref} style={StyleSheet.absoluteFill} facing="back" animateShutter={false} onCameraReady={() => setReady(true)} />
        )}
        {flash && <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255,255,255,0.5)' }]} />}

        <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
          <Pressable onPress={onClose} style={styles.round} hitSlop={8} accessibilityRole="button" accessibilityLabel={s.close}>
            <Ionicons name="close" size={22} color="#fff" />
          </Pressable>
          <View style={styles.pill}>
            <Text style={styles.pillText} numberOfLines={1}>
              {s.photoN(room, count + 1)}
            </Text>
          </View>
          <View style={{ width: 44 }} />
        </View>

        {failed && (
          <View style={styles.toast}>
            <Text style={styles.toastText}>{s.cameraError}</Text>
          </View>
        )}

        <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={styles.side}>
            {lastUri && (
              <View>
                <Image source={{ uri: lastUri }} style={styles.last} />
                <Pressable
                  onPress={onUndo}
                  style={styles.undo}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={s.undoLast}
                >
                  <Ionicons name="close" size={14} color="#fff" />
                </Pressable>
              </View>
            )}
          </View>
          <Pressable
            onPress={shoot}
            disabled={busy || !ready}
            style={({ pressed }) => [styles.shutter, (pressed || busy) && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel={s.shutter}
          >
            <View style={styles.shutterInner}>{busy && <ActivityIndicator color="#033E35" />}</View>
          </Pressable>
          <View style={[styles.side, { alignItems: 'flex-end' }]}>
            <Pressable onPress={onClose} style={styles.done} accessibilityRole="button">
              <Text style={styles.doneText}>{s.done}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  pill: { flexShrink: 1, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: radius.full, paddingHorizontal: 14, paddingVertical: 8 },
  pillText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  toast: { position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: 170, backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: radius.md, padding: spacing.sm },
  toastText: { color: '#fff', textAlign: 'center', fontSize: 14 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xl,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  side: { width: 80 },
  last: { width: 58, height: 58, borderRadius: radius.md, borderWidth: 2, borderColor: '#fff' },
  undo: {
    position: 'absolute',
    top: -8,
    end: -8,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#141A18',
    borderWidth: 2,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutter: { width: 80, height: 80, borderRadius: 40, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  done: { minWidth: 72, minHeight: 46, borderRadius: 23, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  doneText: { color: '#033E35', fontSize: 16, fontWeight: '600' },
});

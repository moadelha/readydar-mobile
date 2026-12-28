import { Component, type ReactNode } from 'react';
import { DevSettings, View, StyleSheet } from 'react-native';
import * as Updates from 'expo-updates';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { phoneLang, useLangOrNull, type Lang } from '@/lib/i18n/language-context';
import { colors, spacing, typography } from '@/theme';

const STRINGS: Record<Lang, { title: string; body: string; retry: string; restart: string }> = {
  EN: {
    title: 'This screen stopped working',
    body: 'Your data is safe. Try again, or restart the app if it keeps happening.',
    retry: 'Try again',
    restart: 'Restart the app',
  },
  FR: {
    title: 'Cet écran a cessé de fonctionner',
    body: 'Vos données sont en sécurité. Réessayez, ou redémarrez l’application si cela continue.',
    retry: 'Réessayer',
    restart: 'Redémarrer l’application',
  },
  AR: {
    title: 'توقفت هذه الشاشة عن العمل',
    body: 'بياناتك محفوظة. حاول مرة أخرى، أو أعد تشغيل التطبيق إذا تكرر ذلك.',
    retry: 'حاول مرة أخرى',
    restart: 'إعادة تشغيل التطبيق',
  },
};

async function restart() {
  try {
    await Updates.reloadAsync();
  } catch {
    // Development builds can't use expo-updates' reload.
    DevSettings?.reload?.();
  }
}

/** What shows in place of a screen that failed to draw, instead of a blank app. */
export function CrashScreen({ onRetry }: { onRetry: () => void }) {
  const s = STRINGS[useLangOrNull() ?? phoneLang()];
  return (
    <View style={styles.wrap}>
      <Ionicons name="alert-circle-outline" size={32} color={colors.inkMuted} />
      <Text style={[typography.h2, styles.centered]}>{s.title}</Text>
      <Text style={[typography.bodyMuted, styles.centered]}>{s.body}</Text>
      <View style={styles.buttons}>
        <Button label={s.retry} onPress={onRetry} />
        <Button label={s.restart} variant="outline" onPress={restart} />
      </View>
    </View>
  );
}

/** Keeps a failure to the screen it happened on: the tabs and the other screens stay usable. */
export class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <CrashScreen onRetry={() => this.setState({ failed: false })} />;
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl, backgroundColor: colors.sand },
  centered: { textAlign: 'center' },
  buttons: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.md },
});

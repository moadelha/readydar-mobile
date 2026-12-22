import { ScrollView, StyleSheet, Linking } from 'react-native';
import { Stack } from 'expo-router';
import { Text } from '@/components/text';
import { Screen } from '@/components/ui';
import { ApiError } from '@/lib/auth-context';
import { WEB_URL } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { useSettingsStrings, type SettingsStrings } from '@/lib/i18n/settings-strings';
import { colors, spacing, typography } from '@/theme';

/** The frame shared by Settings' small pages: a title, one line of why, the fields. */
export function AccountForm({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  const { t } = useLanguage();
  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, title, headerBackTitle: t.common.back }} />
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        {intro ? <Text style={styles.intro}>{intro}</Text> : null}
        {children}
      </ScrollView>
    </Screen>
  );
}

/** A quiet line under a field. */
export function FieldHint({ children }: { children: React.ReactNode }) {
  return <Text style={styles.hint}>{children}</Text>;
}

/**
 * The reset page lives on the website, as on the login screen. It is also
 * the way in for someone who signed up with Google and never had a password.
 */
export function ForgotPasswordLink() {
  const s = useSettingsStrings();
  return (
    <Text style={styles.forgot} onPress={() => Linking.openURL(`${WEB_URL}/forgot-password`)} accessibilityRole="link" suppressHighlighting>
      {s.forgotPassword}
    </Text>
  );
}

/** The API answers in English; these are the cases a host can act on, in the app's language. */
export function accountError(err: unknown, s: SettingsStrings, taken: string): string {
  if (!(err instanceof ApiError)) return s.failed;
  if (err.status === 401) return s.wrongPassword;
  if (err.status === 409) return taken;
  if (err.status === 429) return s.tooMany;
  return err.status >= 500 ? s.failed : err.message;
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, paddingTop: 20, paddingBottom: spacing.xl },
  intro: { ...typography.body, color: colors.inkMuted, marginBottom: 20 },
  hint: { ...typography.caption, fontSize: 13, lineHeight: 18, marginTop: -10, marginBottom: spacing.sm },
  forgot: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.green700, alignSelf: 'flex-start', paddingVertical: 12, marginTop: -spacing.sm, marginBottom: spacing.sm },
});

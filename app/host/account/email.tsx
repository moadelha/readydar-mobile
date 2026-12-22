import { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { Text } from '@/components/text';
import { TextField, ErrorBanner } from '@/components/ui';
import { Button } from '@/components/Button';
import { AccountForm, FieldHint, ForgotPasswordLink, accountError } from '@/components/account-form';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';
import { useSettingsStrings } from '@/lib/i18n/settings-strings';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A new email takes effect only once its link is opened, and the API wants
 * the current password with it. Until then the account keeps the old one.
 */
export default function ChangeEmailScreen() {
  const s = useSettingsStrings();
  const router = useRouter();
  const { session } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const current = session?.user.email ?? '';
  const next = email.trim();

  async function send() {
    if (!session || busy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) return setError(s.emailInvalid);
    if (next.toLowerCase() === current.toLowerCase()) return setError(s.emailSame);
    setError(null);
    setBusy(true);
    try {
      await api.users.updateProfile({ email: next, currentPassword: password }, session.accessToken);
      setPassword('');
      setSentTo(next);
    } catch (err) {
      setError(accountError(err, s, s.emailTaken));
    } finally {
      setBusy(false);
    }
  }

  if (sentTo) {
    return (
      <AccountForm title={s.emailTitle}>
        <View style={[styles.note, { marginTop: 0 }]}>
          <Text style={typography.h3}>{s.emailSentTitle}</Text>
          <Text style={[styles.noteText, { marginTop: 4 }]}>{s.emailAfter(sentTo)}</Text>
        </View>
        <Button label={s.done} onPress={() => router.back()} style={{ marginTop: 20 }} />
      </AccountForm>
    );
  }

  return (
    <AccountForm title={s.emailTitle} intro={s.emailIntro(current)}>
      <TextField
        label={s.newEmail}
        value={email}
        onChangeText={setEmail}
        keyboardType="email-address"
        autoComplete="email"
        autoCorrect={false}
        textContentType="emailAddress"
      />
      <TextField
        label={s.currentPassword}
        value={password}
        onChangeText={setPassword}
        isPassword
        autoComplete="current-password"
        textContentType="password"
        onSubmitEditing={send}
        returnKeyType="send"
      />
      <FieldHint>{s.currentPasswordHint}</FieldHint>
      <ForgotPasswordLink />
      {error && <View style={styles.error}><ErrorBanner message={error} /></View>}
      <Button label={s.emailSend} onPress={send} loading={busy} disabled={!next || !password} />
      <View style={styles.note}>
        <Text style={styles.noteText}>
          <Text style={[styles.noteText, { fontWeight: '600' }]}>{s.emailAfterLead}</Text> {s.emailAfter(next || s.emailAfterNoAddress)}
        </Text>
      </View>
    </AccountForm>
  );
}

const styles = StyleSheet.create({
  error: { marginTop: -spacing.md, marginBottom: spacing.md },
  note: { marginTop: 20, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.successBg },
  noteText: { fontSize: 14, lineHeight: 20, color: colors.green700 },
});

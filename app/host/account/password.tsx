import { useState } from 'react';
import { View } from 'react-native';
import { TextField, ErrorBanner } from '@/components/ui';
import { Button } from '@/components/Button';
import { AccountForm, FieldHint, ForgotPasswordLink, accountError } from '@/components/account-form';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { useSettingsStrings } from '@/lib/i18n/settings-strings';
import { spacing } from '@/theme';

/** The same rule as the API's ChangePasswordDto. */
const STRONG = /((?=.*\d)|(?=.*\W+))(?![.\n])(?=.*[A-Z])(?=.*[a-z]).*$/;

/** Changing it ends every session on the server, this phone's too: back to the login screen. */
export default function ChangePasswordScreen() {
  const s = useSettingsStrings();
  const toast = useToast();
  const { session, logout } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!session || busy) return;
    if (next.length < 8 || !STRONG.test(next)) return setError(s.passwordWeak);
    setError(null);
    setBusy(true);
    try {
      await api.users.changePassword({ currentPassword: current, newPassword: next }, session.accessToken);
    } catch (err) {
      setError(accountError(err, s, s.failed));
      setBusy(false);
      return;
    }
    await logout();
    toast.show(s.passwordChanged);
  }

  return (
    <AccountForm title={s.passwordTitle} intro={s.passwordIntro}>
      <TextField label={s.currentPassword} value={current} onChangeText={setCurrent} isPassword autoComplete="current-password" textContentType="password" />
      <View style={{ marginTop: -spacing.sm }}>
        <ForgotPasswordLink />
      </View>
      <TextField label={s.newPassword} value={next} onChangeText={setNext} isPassword autoComplete="new-password" textContentType="newPassword" onSubmitEditing={save} returnKeyType="done" />
      <FieldHint>{s.passwordRules}</FieldHint>
      {error && <View style={{ marginTop: -spacing.sm, marginBottom: spacing.md }}><ErrorBanner message={error} /></View>}
      <Button label={s.passwordChange} onPress={save} loading={busy} disabled={!current || !next} style={{ marginTop: spacing.sm }} />
    </AccountForm>
  );
}

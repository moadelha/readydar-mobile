import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { TextField, ErrorBanner } from '@/components/ui';
import { Button } from '@/components/Button';
import { AccountForm, accountError } from '@/components/account-form';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { useSettingsStrings } from '@/lib/i18n/settings-strings';
import { spacing } from '@/theme';

export default function PhoneNumberScreen() {
  const s = useSettingsStrings();
  const router = useRouter();
  const toast = useToast();
  const { session, updateSessionUser } = useAuth();
  const current = session?.user.phone ?? '';
  const [phone, setPhone] = useState(current);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = phone.trim();

  async function save() {
    if (!session || busy) return;
    if (next && (!/^\+?[\d\s().-]+$/.test(next) || next.replace(/\D/g, '').length < 8)) return setError(s.phoneInvalid);
    setError(null);
    setBusy(true);
    try {
      const updated = await api.users.updateProfile({ phone: next || null }, session.accessToken);
      updateSessionUser({ phone: updated.phone });
      toast.show(s.saved);
      router.back();
    } catch (err) {
      setError(accountError(err, s, s.phoneTaken));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AccountForm title={s.phoneTitle} intro={s.phoneIntro}>
      <TextField
        label={s.phone}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
        placeholder="+212 6XX XXX XXX"
      />
      {error && <View style={{ marginTop: -spacing.md, marginBottom: spacing.md }}><ErrorBanner message={error} /></View>}
      <Button label={s.save} onPress={save} loading={busy} disabled={next === current.trim()} />
    </AccountForm>
  );
}

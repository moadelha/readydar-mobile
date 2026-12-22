import { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Switch } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { Text } from '@/components/text';
import { ErrorBanner, LoadingScreen, Screen } from '@/components/ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { useHostAccess } from '@/lib/access';
import { api, MessagingSettings } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { useLanguage } from '@/lib/i18n/language-context';
import { useMessagesStrings } from '@/lib/i18n/messages-strings';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * The reply assistant's two switches, the same as the website's inbox. What
 * may leave without the host is decided on the server (channex/auto-reply.ts);
 * this page says it in plain words next to the switch.
 */
export default function AutoRepliesScreen() {
  const { session } = useAuth();
  const { t } = useLanguage();
  const { isManager } = useHostAccess();
  const m = useMessagesStrings();
  const toast = useToast();
  const token = session?.accessToken;
  const [settings, setSettings] = useState<MessagingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setSettings(await api.messaging.settings(token));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : m.actionError);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function change(key: 'autoReplies' | 'replyDrafts', next: boolean) {
    if (!token || !settings || saving) return;
    const before = settings;
    setSaving(true);
    setSettings({ ...settings, [key]: next });
    try {
      setSettings(await api.messaging.updateSettings({ [key]: next }, token));
      toast.show(key === 'autoReplies' ? (next ? m.auto.onToast : m.auto.offToast) : next ? m.auto.draftsOnToast : m.auto.draftsOffToast);
    } catch (err) {
      setSettings(before);
      toast.show(err instanceof ApiError ? err.message : m.actionError, 'error');
    } finally {
      setSaving(false);
    }
  }

  const header = <Stack.Screen options={{ headerShown: true, title: m.auto.title, headerBackTitle: t.common.back }} />;
  if (!settings && !error) {
    return (
      <>
        {header}
        <LoadingScreen />
      </>
    );
  }
  const offered = isManager && !!settings?.aiConfigured && settings.autoReplies !== undefined;

  return (
    <Screen edges={['bottom']}>
      {header}
      <ScrollView contentContainerStyle={styles.container}>
        {error && <ErrorBanner message={error} onRetry={load} />}
        {settings && !offered && <Text style={typography.bodyMuted}>{m.auto.unavailable}</Text>}
        {settings && offered && (
          <>
            <View style={styles.group}>
              <SwitchRow title={m.auto.title} desc={m.auto.replyDesc} value={!!settings.autoReplies} onChange={(v) => change('autoReplies', v)} />
              <View style={styles.divider} />
              <SwitchRow title={m.auto.drafts} desc={m.auto.draftsDesc} value={!!settings.replyDrafts} onChange={(v) => change('replyDrafts', v)} />
            </View>

            <Text style={styles.label}>{m.auto.howTitle}</Text>
            <View style={{ gap: spacing.sm }}>
              {m.auto.how.map((line, i) => (
                <View key={line} style={styles.step}>
                  <Text style={styles.stepNumber}>{i + 1}</Text>
                  <Text style={styles.stepText}>{line}</Text>
                </View>
              ))}
            </View>

            <Text style={styles.label}>{m.auto.leftTitle}</Text>
            <Text style={typography.body}>{m.auto.left}</Text>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function SwitchRow({ title, desc, value, onChange }: { title: string; desc: string; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.desc}>{desc}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.primary, false: colors.lineStrong }}
        thumbColor="#ffffff"
        accessibilityLabel={title}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, paddingTop: 20, paddingBottom: spacing.xl },
  group: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  divider: { height: 1, backgroundColor: colors.border },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink },
  desc: { fontSize: 13, lineHeight: 18, color: colors.inkMuted, marginTop: 2 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.inkMuted, marginTop: spacing.lg, marginBottom: spacing.sm },
  step: { flexDirection: 'row', gap: 12 },
  stepNumber: { ...typography.body, width: 14, fontWeight: '600', color: colors.primary },
  stepText: { ...typography.body, flex: 1 },
});

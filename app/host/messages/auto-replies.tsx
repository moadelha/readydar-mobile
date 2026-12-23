import { Fragment, useCallback, useRef, useState } from 'react';
import { View, StyleSheet, ScrollView, Switch, Pressable } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { Text } from '@/components/text';
import { ErrorBanner, LoadingScreen, Screen } from '@/components/ui';
import { PropertyThumb } from '@/components/host-ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { useHostAccess } from '@/lib/access';
import { api, AutoReplyProperty, MessagingSettings, propertyCoverUrl } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { useLanguage } from '@/lib/i18n/language-context';
import { useMessagesStrings } from '@/lib/i18n/messages-strings';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * The reply assistant's switches, the same as the website's inbox: automatic
 * replies property by property, and prepared replies for all of them. What may
 * leave without the host is decided on the server (channex/auto-reply.ts);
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
  const [properties, setProperties] = useState<AutoReplyProperty[]>([]);
  const [covers, setCovers] = useState<Record<string, string | null>>({});
  const [savingDrafts, setSavingDrafts] = useState(false);
  /** Properties being saved: several can be switched one after the other, each once at a time. */
  const saving = useRef(new Set<string>());

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [nextSettings, list] = await Promise.all([api.messaging.settings(token), api.messaging.autoReplyProperties(token)]);
      setSettings(nextSettings);
      setProperties(list);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : m.actionError);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useFocusEffect(
    useCallback(() => {
      void load();
      // Photos only help to recognise the property: the page works without them.
      if (token)
        api.properties
          .listMine(token)
          .then((all) => setCovers(Object.fromEntries(all.map((p) => [p.id, propertyCoverUrl(p, 60)]))))
          .catch(() => {});
    }, [load, token]),
  );

  /** Shown at once, and put back if the server refuses. */
  async function switchProperties(changed: AutoReplyProperty[], on: boolean) {
    if (!token || !changed.length || changed.some((p) => saving.current.has(p.id))) return;
    const ids = changed.map((p) => p.id);
    const show = (value: (p: AutoReplyProperty) => boolean) => setProperties((list) => list.map((p) => (ids.includes(p.id) ? { ...p, on: value(p) } : p)));
    ids.forEach((id) => saving.current.add(id));
    show(() => on);
    try {
      const saved = await api.messaging.setAutoReplies(ids, on, token);
      show((p) => saved.find((s) => s.id === p.id)?.on ?? on);
    } catch (err) {
      show(() => !on);
      toast.show(err instanceof ApiError ? err.message : m.actionError, 'error');
    } finally {
      ids.forEach((id) => saving.current.delete(id));
    }
  }

  async function switchDrafts(next: boolean) {
    if (!token || !settings || savingDrafts) return;
    setSavingDrafts(true);
    setSettings({ ...settings, replyDrafts: next });
    try {
      const saved = await api.messaging.updateSettings({ replyDrafts: next }, token);
      setSettings({ ...settings, ...saved });
      toast.show(next ? m.auto.draftsOnToast : m.auto.draftsOffToast);
    } catch (err) {
      setSettings(settings);
      toast.show(err instanceof ApiError ? err.message : m.actionError, 'error');
    } finally {
      setSavingDrafts(false);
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
  const offered = isManager && !!settings?.aiConfigured;
  const allOn = properties.length > 0 && properties.every((p) => p.on);

  return (
    <Screen edges={['bottom']}>
      {header}
      <ScrollView contentContainerStyle={styles.container}>
        {error && <ErrorBanner message={error} onRetry={load} />}
        {settings && !offered && <Text style={typography.bodyMuted}>{m.auto.unavailable}</Text>}
        {settings && offered && (
          <>
            <Text style={typography.body}>{m.auto.replyDesc}</Text>
            <View style={[styles.group, { marginTop: spacing.md }]}>
              {properties.length === 0 && <Text style={[typography.bodyMuted, { padding: spacing.md }]}>{m.auto.empty}</Text>}
              {properties.map((p, i) => (
                <Fragment key={p.id}>
                  {i > 0 && <View style={styles.divider} />}
                  <SwitchRow title={p.name} photoUrl={covers[p.id] ?? null} value={p.on} onChange={(v) => void switchProperties([p], v)} />
                </Fragment>
              ))}
            </View>
            {properties.length > 1 && (
              <Pressable
                onPress={() => void switchProperties(properties.filter((p) => p.on === allOn), !allOn)}
                style={({ pressed }) => [styles.all, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
              >
                <Text style={styles.allText}>{allOn ? m.auto.none : m.auto.all}</Text>
              </Pressable>
            )}

            <View style={[styles.group, { marginTop: properties.length > 1 ? spacing.sm : spacing.lg }]}>
              <SwitchRow title={m.auto.drafts} desc={m.auto.draftsDesc} value={!!settings.replyDrafts} onChange={(v) => void switchDrafts(v)} />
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

/** `photoUrl` is given for a property (null: no photo), left out for a plain setting. */
function SwitchRow({ title, desc, photoUrl, value, onChange }: { title: string; desc?: string; photoUrl?: string | null; value: boolean; onChange: (next: boolean) => void }) {
  return (
    <View style={styles.row}>
      {photoUrl !== undefined && <PropertyThumb photoUrl={photoUrl} size={40} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title} numberOfLines={2}>
          {title}
        </Text>
        {!!desc && <Text style={styles.desc}>{desc}</Text>}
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
  all: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  allText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.primary },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.inkMuted, marginTop: spacing.lg, marginBottom: spacing.sm },
  step: { flexDirection: 'row', gap: 12 },
  stepNumber: { ...typography.body, width: 14, fontWeight: '600', color: colors.primary },
  stepText: { ...typography.body, flex: 1 },
});

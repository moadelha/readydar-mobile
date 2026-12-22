import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, StyleSheet, ScrollView, Pressable, Linking } from 'react-native';
import { useFocusEffect, useRouter, Stack } from 'expo-router';
import Constants from 'expo-constants';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Screen } from '@/components/ui';
import { Button } from '@/components/Button';
import { StatusTag } from '@/components/host-ui';
import { DeleteAccountLink } from '@/components/delete-account';
import { useAuth } from '@/lib/auth-context';
import { api, WEB_URL } from '@/lib/api';
import { useHostAccess } from '@/lib/access';
import { setAppearancePref, type AppearancePref } from '@/lib/appearance';
import { pushState, pushSupported, registerPushForSession, turnOnPush, type PushState } from '@/lib/push';
import { useLanguage } from '@/lib/i18n/language-context';
import { useListStrings } from '@/lib/i18n/list-strings';
import { useSettingsStrings } from '@/lib/i18n/settings-strings';
import { NO_SELLING } from '@/lib/store-rules';
import { rtlFlip } from '@/lib/rtl';
import { appearancePref, colors, motion, radius, spacing, typography } from '@/theme';

/**
 * Settings: the account, this phone, and the way to what lives on the
 * website. Everything shown comes from the session, so the page (and Log
 * out) is there even with no network or for an account that is gone.
 */
export default function SettingsScreen() {
  const { session, logout, updateSessionUser } = useAuth();
  const { t, lang, setLang } = useLanguage();
  const s = useSettingsStrings();
  const ls = useListStrings();
  const router = useRouter();
  const { isOwner, isManager, has } = useHostAccess();
  const [places, setPlaces] = useState<number | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const [appearance, setAppearance] = useState<AppearancePref>(appearancePref);
  const [leaving, setLeaving] = useState(false);
  const user = session?.user;
  const token = session?.accessToken;
  const seesPlaces = has('CALENDAR');

  // Email or phone may have changed on the website or by the confirmation link.
  useFocusEffect(
    useCallback(() => {
      if (!token) return;
      let live = true;
      api.users
        .getMe(token)
        .then((me) => {
          if (live && (me.email !== user?.email || (me.phone ?? null) !== (user?.phone ?? null))) updateSessionUser({ email: me.email, phone: me.phone });
        })
        .catch(() => {});
      if (seesPlaces) {
        api.properties
          .listMine(token)
          .then((l) => live && setPlaces(l.length))
          .catch(() => {});
      }
      return () => {
        live = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token, seesPlaces]),
  );

  const prompt = { title: t.common.pushPromptTitle, body: t.common.pushPromptBody, allow: t.common.pushPromptAllow, notNow: t.common.pushPromptNotNow };
  // Read again when the host comes back from the phone's own settings.
  const lastPush = useRef<PushState | null>(null);
  const readPush = useCallback(async () => {
    const next = await pushState().catch(() => null);
    if (next === 'on' && lastPush.current && lastPush.current !== 'on' && token) void registerPushForSession(token, prompt).catch(() => {});
    lastPush.current = next;
    setPush(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  useEffect(() => {
    if (!pushSupported) return;
    void readPush();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void readPush();
    });
    return () => sub.remove();
  }, [readPush]);

  /** Off and never refused: the phone's own question. Otherwise only its settings can change it. */
  async function pressNotifications() {
    if (push === 'off' && token) {
      await turnOnPush(token, prompt).catch(() => false);
      await readPush();
      return;
    }
    void Linking.openSettings();
  }

  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || '';
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || fullName.slice(0, 1).toUpperCase();
  const role = isOwner ? ls.roleOwner : isManager ? ls.roleManager : ls.roleStaff;
  const web = (path: string) => () => void Linking.openURL(`${WEB_URL}${path}`);

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, title: s.title, headerBackTitle: t.common.back }} />
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.me}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={typography.h2} numberOfLines={1}>
              {fullName}
            </Text>
            <Text style={styles.sub}>{[role, places !== null ? ls.propertiesCount(places) : null].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>

        <Text style={styles.label}>{s.account}</Text>
        <View style={styles.group}>
          <Row first icon="mail-outline" title={s.email} sub={user?.email} onPress={() => router.push('/host/account/email' as any)} />
          <Row icon="call-outline" title={s.phone} sub={user?.phone || s.phoneNone} ltr={!!user?.phone} onPress={() => router.push('/host/account/phone' as any)} />
          <Row icon="lock-closed-outline" title={s.password} onPress={() => router.push('/host/account/password' as any)} />
        </View>

        <Text style={styles.label}>{s.thisPhone}</Text>
        <View style={styles.group}>
          {pushSupported && (
            <Row
              first
              icon="notifications-outline"
              title={s.notifications}
              sub={s.notificationsDesc}
              onPress={pressNotifications}
              end={push ? <StatusTag label={push === 'on' ? s.on : s.off} tone={push === 'on' ? 'success' : 'neutral'} /> : null}
            />
          )}
          <Choice
            first={!pushSupported}
            title={s.language}
            value={lang}
            onChange={setLang}
            options={[
              { value: 'EN', label: 'English' },
              { value: 'FR', label: 'Français' },
              { value: 'AR', label: 'العربية' },
            ]}
          />
          <Choice
            title={s.appearance}
            value={appearance}
            onChange={(next) => {
              setAppearance(next);
              // The palette is fixed per run, so this restarts the app: let the choice show first.
              setTimeout(() => setAppearancePref(next), motion.duration.base);
            }}
            options={[
              { value: 'system', label: t.common.appearanceSystem },
              { value: 'light', label: t.common.appearanceLight },
              { value: 'dark', label: t.common.appearanceDark },
            ]}
          />
        </View>

        {/* Not on iPhone: that page starts with the plan and its prices (see store-rules.ts). */}
        {isManager && !NO_SELLING && (
          <>
            <Text style={styles.label}>{s.website}</Text>
            <View style={styles.group}>
              <Row first external icon="people-outline" title={s.team} sub={s.teamDesc} onPress={web('/host/settings#team')} />
              <Row external icon="receipt-outline" title={s.invoices} sub={s.invoicesDesc} onPress={web('/host/settings#guests')} />
            </View>
          </>
        )}

        {/* On iPhone support is an email: the web console around that page shows plans too. */}
        <Text style={styles.label}>{s.help}</Text>
        <View style={styles.group}>
          <Row first external icon="help-circle-outline" title={s.helpCenter} sub={s.helpCenterDesc} onPress={web('/help')} />
          <Row external icon="chatbubble-outline" title={s.support} sub={s.supportDesc} onPress={NO_SELLING ? () => void Linking.openURL('mailto:support@readydar.com') : web('/host/support')} />
        </View>

        <Button
          label={t.common.logOut}
          variant="outline"
          loading={leaving}
          onPress={() => {
            setLeaving(true);
            void logout().finally(() => setLeaving(false));
          }}
          style={{ marginTop: spacing.lg }}
        />
        <DeleteAccountLink />

        <View style={styles.legal}>
          <Text style={styles.link} onPress={web('/privacy')} accessibilityRole="link">
            {s.privacy}
          </Text>
          <Text style={styles.link} onPress={web('/terms')} accessibilityRole="link">
            {s.terms}
          </Text>
          {Constants.expoConfig?.version ? <Text style={styles.sub}>{s.version(Constants.expoConfig.version)}</Text> : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

function Row({
  icon,
  title,
  sub,
  onPress,
  first,
  external,
  end,
  ltr,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  sub?: string;
  onPress: () => void;
  first?: boolean;
  /** Opens the browser. */
  external?: boolean;
  end?: React.ReactNode;
  /** A phone number keeps its + in front inside Arabic text. */
  ltr?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityRole={external ? 'link' : 'button'}
    >
      <Ionicons name={icon} size={20} color={colors.inkMuted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.title}>{title}</Text>
        {sub ? (
          <Text style={styles.sub} numberOfLines={1}>
            {ltr ? `\u2066${sub}\u2069` : sub}
          </Text>
        ) : null}
      </View>
      {end !== undefined ? end : <Ionicons name={external ? 'open-outline' : 'chevron-forward'} size={16} color={colors.inkFaint} style={rtlFlip} />}
    </Pressable>
  );
}

function Choice<T extends string>({
  title,
  options,
  value,
  onChange,
  first,
}: {
  title: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  first?: boolean;
}) {
  return (
    <View style={[styles.choice, !first && styles.divider]}>
      <Text style={styles.title}>{title}</Text>
      <View style={styles.segments} accessibilityRole="radiogroup" accessibilityLabel={title}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => !on && onChange(o.value)}
              style={({ pressed }) => [styles.segment, on && { backgroundColor: colors.primary }, pressed && !on && { opacity: 0.6 }]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
            >
              <Text style={[styles.segmentText, on && { color: colors.onPrimary, fontWeight: '600' }]} numberOfLines={1}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.md, paddingBottom: spacing.lg },
  me: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 2 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.onPrimary, fontSize: 18, fontWeight: '600' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.inkMuted, marginTop: 20, marginBottom: spacing.sm, marginHorizontal: 2 },
  group: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: spacing.md, paddingVertical: 10 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  title: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink },
  sub: { fontSize: 13, lineHeight: 18, color: colors.inkMuted },
  choice: { paddingHorizontal: spacing.md, paddingTop: 12, paddingBottom: 14, gap: spacing.sm },
  segments: { flexDirection: 'row', gap: 3, padding: 3, borderRadius: 8, backgroundColor: colors.surface2 },
  segment: { flex: 1, minHeight: 44, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  segmentText: { fontSize: 14, fontWeight: '500', color: colors.inkMuted },
  legal: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing.md, marginTop: spacing.xs },
  link: { fontSize: 13, lineHeight: 18, color: colors.green700, textDecorationLine: 'underline', paddingVertical: 12 },
});

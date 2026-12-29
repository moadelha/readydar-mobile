import { joinExtensions } from '@/lib/extend-stay';
import { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable } from 'react-native';
import { Text } from '@/components/text';
import { useRouter, useFocusEffect } from 'expo-router';
import { useAuth } from '@/lib/auth-context';
import { api, propertyCoverUrl } from '@/lib/api';
import { todayIso } from '@/lib/calendar-visuals';
import { useListStrings } from '@/lib/i18n/list-strings';
import { StatusTag, PropertyThumb, type Tone } from '@/components/host-ui';
import { Screen } from '@/components/ui';
import { colors, radius, spacing, typography } from '@/theme';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLanguage } from '@/lib/i18n/language-context';
import { useHostAccess } from '@/lib/access';
import { usePlanStrings } from '@/lib/i18n/plan-strings';
import { NO_SELLING } from '@/lib/store-rules';
import { usePlanConsole } from '@/lib/plan-console';
import { useMessagesStrings } from '@/lib/i18n/messages-strings';
import { useReviewsStrings } from '@/lib/i18n/reviews-strings';
import { useSetupStrings } from '@/lib/i18n/setup-strings';
import { useDeskStrings } from '@/lib/i18n/desk-strings';
import { rtlFlip } from '@/lib/rtl';
import { useNavStrings } from '@/lib/i18n/nav-strings';
import { useSettingsStrings } from '@/lib/i18n/settings-strings';
import { useGapStrings } from '@/lib/i18n/gap-strings';

type Entry = { icon: string; photo?: string | null; label: string; description: string; path: string; visible: boolean; badge?: { label: string; tone: Tone } | null };

/**
 * Everything that isn't a tab, as one grouped list — the way a phone's own
 * Settings reads — rather than a dozen separate cards each with an icon in
 * a tinted circle, which is the template look DESIGN.md §9 rules out.
 */
export default function MoreScreen() {
  const router = useRouter();
  const { t } = useLanguage();
  const { isOwner, isManager, has } = useHostAccess();
  const planStrings = usePlanStrings();
  const { canMessages, businessType, isPro } = usePlanConsole();
  const ms = useMessagesStrings();
  const rs = useReviewsStrings();
  const setup = useSetupStrings();
  const ds = useDeskStrings();
  const isHostel = businessType === 'HOSTEL';
  const { session } = useAuth();
  const ls = useListStrings();
  const ns = useNavStrings();
  const ss = useSettingsStrings();
  const gs = useGapStrings();
  /** Apartment hosts' places, for Your places (the Properties tab is gone). */
  const [places, setPlaces] = useState<{ id: string; name: string; photo: string | null }[]>([]);
  /** Counts for the header and the badges; each one is optional, so a failure just hides it. */
  const [stats, setStats] = useState<{ properties: number | null; checkouts: number; unanswered: number }>({ properties: null, checkouts: 0, unanswered: 0 });

  useFocusEffect(
    useCallback(() => {
      if (!session) return;
      const token = session.accessToken;
      const today = todayIso();
      let live = true;
      Promise.all([
        has('CALENDAR')
          ? api.properties
              .listMine(token)
              .then((l) => {
                if (live) setPlaces(l.map((p) => ({ id: p.id, name: p.name, photo: propertyCoverUrl(p, 80) })));
                return l.length;
              })
              .catch(() => null)
          : Promise.resolve(null),
        has('CALENDAR') && !isHostel
          ? api.properties
              .getCalendar(today, today, token)
              .then((ev) => joinExtensions(ev).filter((e) => e.kind === 'GUEST_STAY' && !e.isBlocked && e.endDate.slice(0, 10) === today).length)
              .catch(() => 0)
          : Promise.resolve(0),
        api.guestReviews
          .overview(token)
          .then((o) => o.reduce((n, x) => n + (x.unanswered ?? 0), 0))
          .catch(() => 0),
      ]).then(([properties, checkouts, unanswered]) => {
        if (live) setStats({ properties, checkouts, unanswered });
      });
      return () => {
        live = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session?.accessToken, isHostel]),
  );

  const user = session?.user;
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || '';
  const initials = ((user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')).toUpperCase() || fullName.slice(0, 1).toUpperCase();
  const roleLabel = isOwner ? ls.roleOwner : isManager ? ls.roleManager : ls.roleStaff;

  // Every entry's visibility mirrors the backend guard on the API it opens,
  // so a co-host is never shown a screen that would just fail with a 403:
  //   Guests        → guest-welcome controller, @RequireHostPermission('CHECKINS')
  //   Cleaning contacts / Rental contract → @MinHostRole('MANAGER')
  //   Connect Airbnb → @MinHostRole('OWNER') — see HospitableConnectController
  //     for why even a MANAGER can't use it. Only apartment hosts on Light use
  //     it: Pro and hostels connect their channels another way, on the website.
  // Hostels don't get the apartment tools: WhatsApp cleaner alerts (their
  // housekeeping is the Housekeeping tab) and the rental contract.
  const groups: { title: string; items: Entry[] }[] = [
    // Apartment hosts: the first three places, then the full list (where adding one lives too).
    {
      title: ns.yourPlaces,
      items: [
        ...places.slice(0, 3).map((p) => ({ icon: 'home-outline', photo: p.photo, label: p.name, description: ns.placeDesc, path: `/host/property/${p.id}`, visible: has('CALENDAR') && !isHostel })),
        { icon: 'business-outline', label: ns.allPlaces(places.length), description: '', path: '/host/places', visible: has('CALENDAR') && !isHostel },
      ],
    },
    {
      title: ls.everyDay,
      items: [
        // The cleaning contacts also open from inside this one.
        {
          icon: 'logo-whatsapp',
          label: setup.alerts.title,
          description: setup.alerts.intro,
          path: '/host/turnovers',
          visible: has('CALENDAR') && !isHostel,
          badge: stats.checkouts > 0 ? { label: ls.checkoutsToday(stats.checkouts), tone: 'danger' } : null,
        },
        { icon: 'people-outline', label: t.more.guests, description: t.more.guestsDesc, path: '/host/guests', visible: has('CHECKINS') && isHostel },
        // Reading reviews is open to every host (GuestReviewsController); replying is Pro, gated inside the screen.
        {
          icon: 'star-outline',
          label: rs.title,
          description: rs.menuDesc,
          path: '/host/reviews',
          visible: true,
          badge: stats.unanswered > 0 ? { label: ls.toAnswer(stats.unanswered), tone: 'accent' } : null,
        },
        // Hostels rent rooms: the few with a whole place open it from Automatic prices.
        { icon: 'moon-outline', label: gs.title, description: gs.menuDesc, path: '/host/gap-nights', visible: isManager && isPro && !isHostel },
        // On Pro (and for hostels) Expenses isn't a tab — see (host-tabs)/_layout.tsx.
        { icon: 'receipt-outline', label: t.tabsHost.expenses, description: ms.expensesDesc, path: '/expenses', visible: (canMessages || isHostel) && has('EXPENSES') },
        // Hostels: the same two open from the Desk's shortcuts (the bed plan is their Calendar tab).
        { icon: 'wallet-outline', label: ds.cash, description: ds.cashIntro, path: '/host/cash', visible: isHostel && has('CASH_DESK') },
        { icon: 'cafe-outline', label: ds.activities, description: ds.actIntro, path: '/host/activities', visible: isHostel && has('CALENDAR') },
      ],
    },
    {
      title: ls.setUpOnce,
      items: [
        // Cleaning contacts: @MinHostRole('MANAGER'). Hostels use the Housekeeping tab instead.
        { icon: 'brush-outline', label: ls.cleaners, description: ls.cleanersDesc, path: '/host/cleaning-contacts', visible: isManager && !isHostel },
        { icon: 'flash-outline', label: ms.templates.manage, description: ms.templates.manageDesc, path: '/host/messages/templates', visible: canMessages },
        { icon: 'document-text-outline', label: t.more.contract, description: t.more.contractDesc, path: '/host/contract', visible: isManager && !isHostel },
        { icon: 'link-outline', label: t.more.connectAirbnb, description: t.more.connectAirbnbDesc, path: '/host/hospitable', visible: isOwner && !isHostel && !isPro },
      ],
    },
    {
      title: ls.account,
      items: [
        { icon: 'card-outline', label: planStrings.title, description: planStrings.menuDesc, path: '/host/plan', visible: isManager && !NO_SELLING },
        { icon: 'settings-outline', label: ss.title, description: ss.menuDesc, path: '/host/profile', visible: true },
      ],
    },
  ];

  return (
    <Screen edges={['top']}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={typography.h1}>{t.more.title}</Text>
        <Pressable
          onPress={() => router.push('/host/profile' as any)}
          style={({ pressed }) => [styles.me, pressed && { backgroundColor: colors.surface2 }]}
          accessibilityRole="button"
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.label} numberOfLines={1}>
              {fullName}
            </Text>
            <Text style={styles.description} numberOfLines={1}>
              {[roleLabel, stats.properties != null ? ls.propertiesCount(stats.properties) : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
        </Pressable>

        {groups.map((group) => {
          const items = group.items.filter((item) => item.visible);
          if (items.length === 0) return null;
          return (
            <View key={group.title}>
              <Text style={styles.groupTitle}>{group.title}</Text>
              <View style={styles.group}>
                {items.map((item, i) => (
                  <Pressable
                    key={item.path}
                    onPress={() => router.push(item.path as any)}
                    style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface2 }]}
                    accessibilityRole="button"
                  >
                    {item.photo !== undefined ? (
                      <View style={styles.photo}>
                        <PropertyThumb photoUrl={item.photo} size={32} />
                      </View>
                    ) : (
                      <Ionicons name={item.icon as any} size={20} color={colors.inkMuted} style={styles.icon} />
                    )}
                    <View style={[styles.rowBody, i > 0 && styles.divider]}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.label}>{item.label}</Text>
                        {item.description ? (
                          <Text style={styles.description} numberOfLines={2}>
                            {item.description}
                          </Text>
                        ) : null}
                      </View>
                      {item.badge && <StatusTag label={item.badge.label} tone={item.badge.tone} />}
                      <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
                    </View>
                  </Pressable>
                ))}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl },
  me: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
  },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.onPrimary, fontSize: 16, fontWeight: '600' },
  groupTitle: { ...typography.label, marginTop: spacing.lg, marginBottom: spacing.sm },
  group: {
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', paddingStart: spacing.md },
  icon: { marginEnd: spacing.md },
  // A place's photo sits where the icon goes, a little wider: names alone get mixed up.
  photo: { marginStart: -6, marginEnd: spacing.md - 6 },
  // The divider starts after the icon, like a native grouped list.
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 60, paddingVertical: 10, paddingEnd: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  label: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink },
  description: { ...typography.caption, marginTop: 1 },
});

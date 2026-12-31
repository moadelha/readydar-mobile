import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, Pressable, Linking, Alert, Modal, Platform, TextInput, KeyboardAvoidingView } from 'react-native';
import { Text } from '@/components/text';
import { useRouter, Stack } from 'expo-router';
import { useFresh } from '@/lib/use-fresh';
import * as Clipboard from 'expo-clipboard';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, AllCheckIn, resolveCheckInUrl, resolveThumbnailUrl } from '@/lib/api';
import { PropertyThumb } from '@/components/host-ui';
import { Screen, LoadingScreen, TextField, ErrorBanner } from '@/components/ui';
import { Button } from '@/components/Button';
import { SendLinkOnChannel } from '@/components/send-link-on-channel';
import { useToast } from '@/lib/toast';
import { colors, fonts, radius, spacing, typography } from '@/theme';
import { AddButton } from '@/components/add-sheet';
import { useLanguage } from '@/lib/i18n/language-context';
import { useLinksStrings } from '@/lib/i18n/links-strings';
import { dateLocale } from '@/lib/calendar-visuals';
import { rtlFlip } from '@/lib/rtl';
import { checkInCopyMessage } from '@/lib/checkin-message';
import { deliveryOf, guestNameOf, idCount, linkViews, matchesSearch, needsHost, type SharedMap } from '@/lib/checkin-links';

type Tab = 'waiting' | 'filled' | 'expired';

/** The guest filled it in: their IDs and contract, kept even once the booking is cancelled (its status is then EXPIRED). */
const hasRecords = (c: AllCheckIn) => c.status === 'SUBMITTED' || !!c.submittedAt;
const STAYED_PAGE = 3;

/**
 * Every check-in link, in three tabs. Each tab starts with what needs the
 * host (a link that never reached the guest), then what is fine as it is,
 * as one-line rows. Tapping a guest opens a sheet with the link itself,
 * what happened to it, and every action.
 */
export function CheckInLinksScreen({ asTab = false }: { asTab?: boolean }) {
  const { session } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { t, lang } = useLanguage();
  const s = useLinksStrings();
  const fallback = t.propertyDetail.guestFallback;

  const [checkIns, setCheckIns] = useState<AllCheckIn[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('waiting');
  const [place, setPlace] = useState<string | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [stayedShown, setStayedShown] = useState(STAYED_PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Links shared by hand on this phone (WhatsApp, copy): the server can't know about those. */
  const [shared, setShared] = useState<SharedMap>({});
  const sharedKey = session ? `checkin-shared:${session.user.id}` : null;

  useEffect(() => {
    if (!sharedKey) return;
    AsyncStorage.getItem(sharedKey)
      .then((raw) => setShared(raw ? (JSON.parse(raw) as SharedMap) : {}))
      .catch(() => setShared({}));
  }, [sharedKey]);

  function markShared(id: string) {
    setShared((prev) => {
      if (prev[id]) return prev;
      const next = { ...prev, [id]: new Date().toISOString() };
      if (sharedKey) AsyncStorage.setItem(sharedKey, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }

  const load = useCallback(async () => {
    if (!session) return;
    setError(null);
    try {
      setCheckIns(await api.checkins.listAll(session.accessToken));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.guestsList.errorLoad);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  }, [session, t]);

  useFresh(load);

  const places = useMemo(() => {
    const m = new Map<string, { name: string; photoUrl: string | null }>();
    for (const c of checkIns) m.set(c.property.id, { name: c.property.name, photoUrl: c.property.photoUrl });
    return [...m].map(([id, p]) => ({ id, ...p })).sort((a, b) => a.name.localeCompare(b.name));
  }, [checkIns]);
  const placeName = places.find((p) => p.id === place)?.name;
  const placePhoto = places.find((p) => p.id === place)?.photoUrl ?? null;

  const views = useMemo(
    () => linkViews(place ? checkIns.filter((c) => c.property.id === place) : checkIns, shared),
    [checkIns, place, shared],
  );
  const open = openId ? (checkIns.find((c) => c.id === openId) ?? null) : null;

  // ---- formatting -------------------------------------------------------
  /** Stay dates are calendar days stored as UTC midnight. */
  function stayDay(iso: string, withToday = true) {
    const d = new Date(iso);
    const key = d.toISOString().slice(0, 10);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const tomorrowD = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrow = `${tomorrowD.getFullYear()}-${String(tomorrowD.getMonth() + 1).padStart(2, '0')}-${String(tomorrowD.getDate()).padStart(2, '0')}`;
    if (withToday && key === today) return s.today;
    if (withToday && key === tomorrow) return s.tomorrow;
    return d.toLocaleDateString(dateLocale(lang), {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  }
  /** A moment (sent, shared…), in the phone's own zone. */
  function momentDay(iso: string) {
    return new Date(iso).toLocaleDateString(dateLocale(lang), {
      day: 'numeric',
      month: 'short',
    });
  }
  function idsLine(c: AllCheckIn) {
    const got = idCount(c);
    return got < c.guestCount ? s.idsOf(got, c.guestCount) : s.ids(got);
  }

  // ---- actions ----------------------------------------------------------
  function shareMessage(c: AllCheckIn) {
    return checkInCopyMessage(t, lang, { propertyName: c.property.name, checkIn: c.expectedCheckIn }, resolveCheckInUrl(c.token));
  }

  async function copyLink(c: AllCheckIn) {
    await Clipboard.setStringAsync(shareMessage(c));
    markShared(c.id);
    toast.show(t.guestsList.checkInLinkCopiedToast);
  }

  async function sendWhatsApp(c: AllCheckIn) {
    // Naming the day matters for a guest with more than one booking. UTC: the
    // stay date is stored as UTC midnight (same note as dashboard.tsx).
    const arriving = new Date(c.expectedCheckIn).toLocaleDateString(dateLocale(lang), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    const text = t.propertyDetail.checkInShareMessage(c.property.name, arriving, resolveCheckInUrl(c.token));
    // Straight to the guest's number when known; wa.me/ alone opens the contact picker.
    const digits = c.guestPhone?.replace(/[^\d]/g, '');
    await Linking.openURL(`${digits ? `https://wa.me/${digits}` : 'https://wa.me/'}?text=${encodeURIComponent(text)}`);
    markShared(c.id);
  }

  function confirm(title: string, body: string, okLabel: string): Promise<boolean> {
    if (Platform.OS === 'web') {
      // RN-web's Alert does nothing.
      return Promise.resolve(typeof window !== 'undefined' && window.confirm(`${title}\n${body}`));
    }
    return new Promise((resolve) =>
      Alert.alert(
        title,
        body,
        [
          {
            text: t.common.cancel,
            style: 'cancel',
            onPress: () => resolve(false),
          },
          { text: okLabel, style: 'destructive', onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      ),
    );
  }

  /**
   * Deletes one link. Never offered on a filled-in check-in: that holds the
   * guest's ID photos and signed contract, the host's only copy.
   */
  async function deleteOne(c: AllCheckIn) {
    if (!session || hasRecords(c)) return;
    const ok = await confirm(
      t.propertyDetail.deleteCheckInTitle,
      t.guestsList.deleteCheckInMessage(guestNameOf(c, fallback), c.property.name),
      t.propertyDetail.deleteThisLink,
    );
    if (!ok) return;
    setBusy(true);
    try {
      await api.properties.deleteGuestCheckIn(c.id, session.accessToken);
      setCheckIns((prev) => prev.filter((x) => x.id !== c.id));
      setOpenId(null);
      toast.show(t.guestsList.checkInLinkDeletedToast);
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : t.propertyDetail.errorDeleteCheckIn, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function deleteExpired() {
    if (!session || busy) return;
    const list = views.expired.filter((c) => !hasRecords(c));
    if (!list.length) return;
    if (!(await confirm(s.deleteAllTitle(list.length), s.deleteAllBody, t.propertyDetail.deleteThisLink))) return;
    setBusy(true);
    const gone = new Set<string>();
    for (const c of list) {
      try {
        await api.properties.deleteGuestCheckIn(c.id, session.accessToken);
        gone.add(c.id);
      } catch {
        // Counted below; it stays on the list.
      }
    }
    setCheckIns((prev) => prev.filter((x) => !gone.has(x.id)));
    setBusy(false);
    toast.show(
      gone.size === list.length ? s.deleted(gone.size) : s.deletedSome(gone.size, list.length),
      gone.size === list.length ? undefined : 'error',
    );
  }

  // ---- rows -------------------------------------------------------------
  function deliveryLine(c: AllCheckIn): { text: string; color: string } {
    const d = deliveryOf(c, shared);
    if (d.kind === 'refused') return { text: s.whyRefused, color: colors.dangerStrong };
    if (d.kind === 'notSent') return { text: s.whyNotSent, color: colors.warning };
    if (d.kind === 'shared') return { text: s.sharedByYou(momentDay(d.at)), color: colors.inkMuted };
    return {
      text: d.reminderAt ? s.reminderPosted(momentDay(d.reminderAt)) : s.postedInChat(momentDay(d.at)),
      color: colors.inkMuted,
    };
  }

  function renderRow({
    c,
    meta,
    metaColor,
    reason,
    action,
    copy,
  }: {
    c: AllCheckIn;
    meta: string;
    metaColor?: string;
    reason?: { text: string; color: string };
    action?: { label: string; onPress: () => void };
    /** Copy button: always there while the guest still has to fill the link in. */
    copy?: boolean;
  }) {
    const name = guestNameOf(c, fallback);
    return (
      <View style={styles.row}>
        <Pressable
          onPress={() => setOpenId(c.id)}
          style={({ pressed }) => [styles.rowMain, pressed && { opacity: 0.6 }]}
          accessibilityRole="button"
          accessibilityLabel={`${name}, ${stayDay(c.expectedCheckIn)}`}
        >
          {/* The place's photo: names alone get mixed up. */}
          <PropertyThumb photoUrl={c.property.photoUrl ? resolveThumbnailUrl(c.property.photoUrl, 80) : null} size={40} />
          <View style={{ flex: 1, minWidth: 0 }}>
            {/* The guest's name gets the whole first line. */}
            <Text style={[styles.name, !reason && styles.nameCalm]} numberOfLines={1}>
              {name}
            </Text>
            <Text style={[styles.meta, metaColor ? { color: metaColor } : null]} numberOfLines={1}>
              {(() => {
                const day = stayDay(c.expectedCheckIn);
                const word = day === s.today || day === s.tomorrow;
                return <Text style={[styles.date, word && styles.dateWord]}>{day}</Text>;
              })()}
              {` · ${meta}`}
            </Text>
            {reason ? (
              <Text style={[styles.reason, { color: reason.color }]} numberOfLines={1}>
                {reason.text}
              </Text>
            ) : null}
          </View>
          {!action && !copy ? <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} /> : null}
        </Pressable>
        {copy ? (
          <Pressable
            onPress={() => copyLink(c)}
            style={({ pressed }) => [styles.send, styles.rowCopy, pressed && { backgroundColor: colors.surface2 }]}
            accessibilityRole="button"
            accessibilityLabel={`${t.guestsList.copyLink} · ${name}`}
          >
            <Ionicons name="copy-outline" size={18} color={colors.ink} />
          </Pressable>
        ) : null}
        {action ? (
          <Pressable
            onPress={action.onPress}
            style={({ pressed }) => [styles.send, pressed && { backgroundColor: colors.successBg }]}
            accessibilityRole="button"
            accessibilityLabel={`${action.label} · ${name}`}
          >
            <Ionicons name="logo-whatsapp" size={20} color={colors.success} />
          </Pressable>
        ) : null}
      </View>
    );
  }

  function renderGroup({
    title,
    count,
    alarm,
    hint,
    children,
  }: {
    title: string;
    count: number;
    alarm?: boolean;
    hint?: string;
    children: React.ReactNode;
  }) {
    return (
      <View>
        <View style={styles.groupHead}>
          <Text style={[styles.groupTitle, alarm && { color: colors.dangerStrong }]}>{title}</Text>
          <Text style={[styles.groupCount, alarm && { color: colors.dangerStrong }]}>{count}</Text>
        </View>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
        <View style={styles.card}>{children}</View>
      </View>
    );
  }

  function list(items: AllCheckIn[], render: (c: AllCheckIn) => React.ReactNode) {
    return items.map((c, i) => (
      <View key={c.id} style={i > 0 && styles.divider}>
        {render(c)}
      </View>
    ));
  }

  // ---- tabs -------------------------------------------------------------
  function renderWaiting() {
    return (
      <>
        {views.needs.length > 0 ? (
          renderGroup({
            title: s.needsYou,
            count: views.needs.length,
            alarm: true,
            children: (
              <>
                {list(views.needs, (c) =>
                  renderRow({
                    c: c,
                    meta: [t.common.guestsCount(c.guestCount), c.property.name].join(' · '),
                    reason: deliveryLine(c),
                    // Without the guest's number WhatsApp can't open their chat: copying is the way.
                    action: c.guestPhone ? { label: s.send, onPress: () => sendWhatsApp(c) } : undefined,
                    copy: true,
                  }),
                )}
              </>
            ),
          })
        ) : views.sent.length > 0 ? (
          <Text style={[styles.hint, { marginTop: spacing.md }]}>{s.needsYouNone}</Text>
        ) : null}
        {views.sent.length > 0
          ? renderGroup({
              title: s.sent,
              count: views.sent.length,
              hint: s.sentHint,
              children: (
                <>
                  {list(views.sent, (c) =>
                    renderRow({
                      c: c,
                      meta: `${c.property.name} · ${deliveryLine(c).text}`,
                      copy: true,
                    }),
                  )}
                </>
              ),
            })
          : null}
        {!views.needs.length && !views.sent.length ? (
          <Text style={[styles.hint, { marginTop: spacing.lg }]}>{t.guestsList.nothingHere}</Text>
        ) : null}
      </>
    );
  }

  function filledMeta(c: AllCheckIn) {
    return [c.property.name, idsLine(c), c.contract?.signedAt ? s.contract : null, c.welcomeWhatsappSent ? s.welcomeSent : null]
      .filter(Boolean)
      .join(' · ');
  }

  function renderFilled() {
    const coming = views.coming.filter((c) => matchesSearch(c, search, fallback));
    const stayed = views.stayed.filter((c) => matchesSearch(c, search, fallback));
    const shownStayed = search ? stayed : stayed.slice(0, stayedShown);
    return (
      <>
        {views.coming.length + views.stayed.length > 6 ? (
          <View style={styles.search}>
            <Ionicons name="search" size={17} color={colors.inkMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder={s.searchGuest}
              placeholderTextColor={colors.inkFaint}
              style={styles.searchInput}
              accessibilityLabel={s.searchGuest}
              autoCorrect={false}
            />
          </View>
        ) : null}
        {search && !coming.length && !stayed.length ? <Text style={[styles.hint, { marginTop: spacing.md }]}>{s.noMatch}</Text> : null}
        {coming.length > 0
          ? renderGroup({
              title: s.comingUp,
              count: coming.length,
              children: (
                <>
                  {list(coming, (c) =>
                    renderRow({
                      c: c,
                      meta: filledMeta(c),
                      metaColor: idCount(c) < c.guestCount ? colors.warning : undefined,
                    }),
                  )}
                </>
              ),
            })
          : null}
        {stayed.length > 0
          ? renderGroup({
              title: s.alreadyStayed,
              count: stayed.length,
              children: (
                <>
                  {list(shownStayed, (c) =>
                    renderRow({
                      c: c,
                      meta: [c.property.name, idsLine(c), c.contract?.signedAt ? s.contract : null].filter(Boolean).join(' · '),
                    }),
                  )}
                </>
              ),
            })
          : null}
        {!search && stayed.length > shownStayed.length ? (
          <Pressable onPress={() => setStayedShown((n) => n + 20)} style={styles.more} accessibilityRole="button">
            <Text style={styles.moreText}>{s.showMore(Math.min(20, stayed.length - shownStayed.length))}</Text>
          </Pressable>
        ) : null}
        {!views.coming.length && !views.stayed.length ? (
          <Text style={[styles.hint, { marginTop: spacing.lg }]}>{t.guestsList.nothingHere}</Text>
        ) : null}
      </>
    );
  }

  function renderExpired() {
    if (!views.expired.length) return <Text style={[styles.hint, { marginTop: spacing.lg }]}>{s.nothingExpired}</Text>;
    const deletable = views.expired.filter((c) => !hasRecords(c)).length;
    return (
      <>
        <Text style={[styles.hint, { marginTop: spacing.md }]}>{s.expiredHint}</Text>
        {deletable ? (
          <Button
            label={busy ? '…' : s.deleteAll(deletable)}
            variant="outline"
            onPress={deleteExpired}
            loading={busy}
            style={{ marginTop: spacing.sm }}
          />
        ) : null}
        <View style={[styles.card, { marginTop: spacing.md }]}>
          {list(views.expired, (c) => renderRow({ c: c, meta: c.property.name }))}
        </View>
      </>
    );
  }

  if (isLoading) return <LoadingScreen />;

  const tabs: { key: Tab; label: string }[] = [
    { key: 'waiting', label: s.tabWaiting(views.counts.UPCOMING) },
    { key: 'filled', label: s.tabFilled(views.counts.SUBMITTED) },
    { key: 'expired', label: s.tabExpired(views.counts.EXPIRED) },
  ];

  return (
    <Screen edges={asTab ? ['top'] : undefined}>
      {asTab ? (
        // A tab has no stack header: the title, the same + as Today (here it makes a link), the place picker under them.
        <View style={styles.tabHeader}>
          <View style={styles.tabTitleRow}>
            <Text style={[typography.h1, { flex: 1 }]} numberOfLines={2}>
              {s.title}
            </Text>
            <AddButton onPress={() => router.push('/host/checkin/new')} label={s.newLink} />
          </View>
          {places.length > 1 ? (
            <Pressable
              onPress={() => setPlaceOpen(true)}
              style={[styles.placeBtn, styles.tabPlaceBtn]}
              accessibilityRole="button"
              accessibilityLabel={s.choosePlace}
            >
              {place ? <PropertyThumb photoUrl={placePhoto ? resolveThumbnailUrl(placePhoto, 60) : null} size={24} /> : null}
              <Text style={styles.placeText} numberOfLines={1}>
                {placeName ?? s.allPlaces}
              </Text>
              <Ionicons name="chevron-down" size={14} color={colors.inkMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : (
        <Stack.Screen
          options={{
            headerShown: true,
            title: s.title,
            headerBackTitle: t.guestsList.headerBack,
            headerRight: () => (
              <View style={styles.headerRight}>
                {places.length > 1 ? (
                  <Pressable
                    onPress={() => setPlaceOpen(true)}
                    style={styles.placeBtn}
                    accessibilityRole="button"
                    accessibilityLabel={s.choosePlace}
                  >
                    <Text style={styles.placeText} numberOfLines={1}>
                      {placeName ?? s.allPlaces}
                    </Text>
                    <Ionicons name="chevron-down" size={14} color={colors.inkMuted} />
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => router.push('/host/checkin/new')}
                  hitSlop={8}
                  style={styles.plus}
                  accessibilityRole="button"
                  accessibilityLabel={s.newLink}
                >
                  <Ionicons name="add" size={26} color={colors.primary} />
                </Pressable>
              </View>
            ),
          }}
        />
      )}
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor={colors.primary}
          />
        }
      >
        {error ? <ErrorBanner message={error} onRetry={load} /> : null}

        <View style={styles.tabs} accessibilityRole="tablist">
          {tabs.map((x) => {
            const on = tab === x.key;
            return (
              <Pressable
                key={x.key}
                onPress={() => setTab(x.key)}
                style={[styles.tab, on && styles.tabOn]}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]} numberOfLines={1}>
                  {x.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {tab === 'waiting' ? renderWaiting() : tab === 'filled' ? renderFilled() : renderExpired()}
      </ScrollView>

      {placeOpen ? (
        <PlacePicker
          title={s.choosePlace}
          allLabel={s.allPlaces}
          places={places}
          value={place}
          onPick={(id) => {
            setPlace(id);
            setPlaceOpen(false);
          }}
          onClose={() => setPlaceOpen(false)}
        />
      ) : null}

      {open ? (
        <LinkSheet
          c={open}
          shared={shared}
          busy={busy}
          stayDay={stayDay}
          momentDay={momentDay}
          idsLine={idsLine}
          shareMessage={shareMessage}
          onClose={() => setOpenId(null)}
          onCopy={() => copyLink(open)}
          onWhatsApp={() => sendWhatsApp(open)}
          onDelete={() => deleteOne(open)}
          onDetails={() => {
            setOpenId(null);
            router.push({
              pathname: '/host/checkin/[id]',
              params: { id: open.id, propertyId: open.property.id },
            });
          }}
          onProperty={() => {
            setOpenId(null);
            router.push(`/host/property/${open.property.id}`);
          }}
          onChanged={load}
        />
      ) : null}
    </Screen>
  );
}

function PlacePicker({
  title,
  allLabel,
  places,
  value,
  onPick,
  onClose,
}: {
  title: string;
  allLabel: string;
  places: { id: string; name: string; photoUrl: string | null }[];
  value: string | null;
  onPick: (id: string | null) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const options = [{ id: null as string | null, name: allLabel, photoUrl: null as string | null }, ...places];
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
          <View style={styles.grabber} />
          <Text style={typography.h3}>{title}</Text>
          <View style={styles.card}>
            {options.map((p, i) => {
              const on = p.id === value;
              return (
                <Pressable
                  key={p.id ?? 'all'}
                  onPress={() => onPick(p.id)}
                  style={[styles.pickRow, i > 0 && styles.divider]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on }}
                >
                  {p.id ? (
                    <PropertyThumb photoUrl={p.photoUrl ? resolveThumbnailUrl(p.photoUrl, 80) : null} size={36} />
                  ) : (
                    <PropertyThumb size={36} icon="albums-outline" />
                  )}
                  <Text style={[styles.pickText, on && { fontWeight: '600' }]} numberOfLines={1}>
                    {p.name}
                  </Text>
                  {on ? <Ionicons name="checkmark" size={20} color={colors.primary} /> : null}
                </Pressable>
              );
            })}
          </View>
        </View>
      </Pressable>
    </Modal>
  );
}

/** One link: what happened to it, the link itself, and every action. */
function LinkSheet({
  c,
  shared,
  busy,
  stayDay,
  momentDay,
  idsLine,
  shareMessage,
  onClose,
  onCopy,
  onWhatsApp,
  onDelete,
  onDetails,
  onProperty,
  onChanged,
}: {
  c: AllCheckIn;
  shared: SharedMap;
  busy: boolean;
  stayDay: (iso: string, withToday?: boolean) => string;
  momentDay: (iso: string) => string;
  idsLine: (c: AllCheckIn) => string;
  shareMessage: (c: AllCheckIn) => string;
  onClose: () => void;
  onCopy: () => void;
  onWhatsApp: () => void;
  onDelete: () => void;
  onDetails: () => void;
  onProperty: () => void;
  onChanged: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { t } = useLanguage();
  const s = useLinksStrings();
  const filled = c.status === 'SUBMITTED';
  const d = deliveryOf(c, shared);
  const url = resolveCheckInUrl(c.token);
  const nights = Math.max(1, Math.round((new Date(c.expectedCheckOut).getTime() - new Date(c.expectedCheckIn).getTime()) / 86_400_000));

  const steps: { at: string; text: string; color?: string }[] = [{ at: momentDay(c.createdAt), text: s.made }];
  if (c.checkInLinkSentAt) steps.push({ at: momentDay(c.checkInLinkSentAt), text: s.stepPosted });
  if (c.checkInLinkSendError && !c.checkInLinkSentAt) steps.push({ at: '', text: s.refused, color: colors.dangerStrong });
  if (c.checkInReminderSentAt)
    steps.push({
      at: momentDay(c.checkInReminderSentAt),
      text: s.stepReminder,
    });
  if (shared[c.id]) steps.push({ at: momentDay(shared[c.id]), text: s.stepShared });
  steps.push(
    filled && c.submittedAt
      ? {
          at: momentDay(c.submittedAt),
          text: s.filledIn(idsLine(c)),
          color: colors.success,
        }
      : { at: '—', text: s.waitingGuest, color: colors.inkMuted },
  );

  // Welcome message (filled check-ins): the same three states as before.
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [preview, setPreview] = useState('');
  const [welcomeBusy, setWelcomeBusy] = useState(false);
  const [welcomeError, setWelcomeError] = useState<string | null>(null);

  async function openWelcome() {
    if (!session) return;
    if (welcomeOpen) return setWelcomeOpen(false);
    setWelcomeOpen(true);
    setWelcomeError(null);
    setWelcomeBusy(true);
    try {
      setPreview((await api.guestWelcome.preview(c.id, session.accessToken)).text);
    } catch (err) {
      setWelcomeError(err instanceof ApiError ? err.message : t.propertyDetail.errorPreview);
    } finally {
      setWelcomeBusy(false);
    }
  }

  async function sendWelcome() {
    if (!session) return;
    setWelcomeBusy(true);
    setWelcomeError(null);
    try {
      const { whatsapp } = await api.guestWelcome.send(c.id, preview, session.accessToken);
      if (!whatsapp.sent && whatsapp.waLink) {
        await Linking.openURL(whatsapp.waLink);
        await api.guestWelcome.acknowledge(c.id, session.accessToken);
      }
      setWelcomeOpen(false);
      onChanged();
    } catch (err) {
      setWelcomeError(err instanceof ApiError ? err.message : t.propertyDetail.errorSendWelcome);
    } finally {
      setWelcomeBusy(false);
    }
  }

  async function openReadyWelcome() {
    if (!session || !c.welcomeWaLink) return;
    setWelcomeBusy(true);
    try {
      await Linking.openURL(c.welcomeWaLink);
      await api.guestWelcome.acknowledge(c.id, session.accessToken);
      onChanged();
    } catch (err) {
      setWelcomeError(err instanceof ApiError ? err.message : t.propertyDetail.errorOpenWhatsApp);
    } finally {
      setWelcomeBusy(false);
    }
  }

  const name = guestNameOf(c, t.propertyDetail.guestFallback);

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      {/* The welcome message is typed here: keep it above the keyboard. */}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={s.close}>
        <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
          <View style={styles.grabber} />
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing.md }} keyboardShouldPersistTaps="handled">
            <View style={styles.sheetHead}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={typography.h2} numberOfLines={2}>
                  {name}
                </Text>
                <Text style={typography.bodyMuted} numberOfLines={2}>
                  {[
                    c.property.name,
                    `${stayDay(c.expectedCheckIn, false)} – ${stayDay(c.expectedCheckOut, false)}`,
                    t.calendarHost.nightsCount(nights),
                    t.common.guestsCount(c.guestCount),
                  ].join(' · ')}
                </Text>
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={s.close}>
                <Ionicons name="close" size={22} color={colors.inkMuted} />
              </Pressable>
            </View>

            {!filled && d.kind === 'refused' ? (
              <View style={styles.banner}>
                <Text style={styles.bannerText}>{s.refusedBanner}</Text>
              </View>
            ) : null}

            <View>
              <Text style={styles.sheetLabel}>{s.whatHappened}</Text>
              <View style={{ gap: 6 }}>
                {steps.map((st, i) => (
                  <View key={i} style={styles.step}>
                    <Text style={styles.stepAt}>{st.at}</Text>
                    <Text style={[styles.stepText, st.color ? { color: st.color } : null]}>{st.text}</Text>
                  </View>
                ))}
              </View>
            </View>

            {filled ? (
              <>
                <Button label={s.seeDetails} onPress={onDetails} variant={welcomeOpen ? 'outline' : 'primary'} />
                {c.welcomeWhatsappSent ? (
                  <View style={styles.inline}>
                    <Ionicons name="checkmark-circle" size={16} color={colors.success} />
                    <Text style={typography.caption}>{t.propertyDetail.welcomeMessageSent}</Text>
                  </View>
                ) : c.welcomeNotifiedAt && c.welcomeWaLink ? (
                  <Button
                    label={t.propertyDetail.openWhatsAppWelcomeReady}
                    variant="outline"
                    onPress={openReadyWelcome}
                    loading={welcomeBusy}
                  />
                ) : (
                  <>
                    <Button
                      label={welcomeOpen ? t.propertyDetail.hideWelcomeMessage : t.propertyDetail.sendWelcomeMessage}
                      variant="outline"
                      onPress={openWelcome}
                    />
                    {welcomeOpen ? (
                      welcomeBusy && !preview ? (
                        <Text style={typography.bodyMuted}>{t.propertyDetail.loadingPreview}</Text>
                      ) : (
                        <>
                          <TextField
                            label={t.propertyDetail.messageEditLabel}
                            value={preview}
                            onChangeText={setPreview}
                            multiline
                            numberOfLines={6}
                          />
                          <Button label={t.propertyDetail.sendViaWhatsApp} onPress={sendWelcome} loading={welcomeBusy} />
                        </>
                      )
                    ) : null}
                  </>
                )}
                {welcomeError ? <ErrorBanner message={welcomeError} /> : null}
              </>
            ) : (
              <>
                {c.status !== 'EXPIRED' && new Date(c.expectedCheckOut).getTime() + 86_400_000 > Date.now() ? (
                  <>
                    {!c.guestPhone ? <Text style={typography.bodyMuted}>{s.noPhone}</Text> : null}
                    <View style={styles.linkBox}>
                      <Text style={styles.linkText} numberOfLines={1}>
                        {url.replace(/^https?:\/\//, '')}
                      </Text>
                    </View>
                    <Button label={t.guestsList.copyLink} onPress={onCopy} variant={!c.guestPhone && needsHost(d) ? 'primary' : 'outline'} />
                    <Button label={s.sendWhatsApp} onPress={onWhatsApp} variant={c.guestPhone && needsHost(d) ? 'primary' : 'outline'} />
                    <SendLinkOnChannel reservationId={c.externalReservationId} message={shareMessage(c)} />
                  </>
                ) : null}
              </>
            )}

            <View style={styles.pills}>
              {c.guestPhone ? (
                <Pill icon="call-outline" label={s.call} onPress={() => Linking.openURL(`tel:${c.guestPhone!.replace(/[^\d+]/g, '')}`)} />
              ) : null}
              <Pill icon="home-outline" label={s.openProperty} onPress={onProperty} />
            </View>

            {!hasRecords(c) ? (
              <Pressable onPress={onDelete} disabled={busy} style={styles.delete} accessibilityRole="button">
                <Ionicons name="trash-outline" size={15} color={colors.danger} />
                <Text style={styles.deleteText}>{t.propertyDetail.deleteThisLink}</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Pill({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.pill, pressed && { backgroundColor: colors.surface2 }]}
      accessibilityRole="button"
    >
      <Ionicons name={icon} size={16} color={colors.green700} />
      <Text style={styles.pillText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, paddingBottom: spacing.xl },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  tabHeader: { gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.xs },
  tabTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  tabPlaceBtn: { alignSelf: 'flex-start', maxWidth: '100%', minHeight: 44 },
  placeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: 130,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.white,
  },
  placeText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.ink,
    flexShrink: 1,
  },
  plus: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },

  tabs: {
    flexDirection: 'row',
    gap: 3,
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tab: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    paddingHorizontal: 4,
  },
  tabOn: { backgroundColor: colors.white },
  tabText: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  tabTextOn: { fontWeight: '600', color: colors.ink },

  groupHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: spacing.lg,
    marginBottom: 6,
    paddingHorizontal: 2,
  },
  groupTitle: { fontSize: 13, fontWeight: '600', color: colors.ink },
  groupCount: { fontSize: 13, fontWeight: '500', color: colors.inkMuted },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkMuted,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  card: {
    backgroundColor: colors.white,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingEnd: spacing.md,
  },
  rowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 12,
    paddingStart: spacing.md,
    minHeight: 56,
  },
  date: { fontFamily: fonts.mono, fontSize: 12, color: colors.inkMuted },
  dateWord: { fontFamily: undefined, fontWeight: '600', color: colors.ink },
  name: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.ink },
  nameCalm: { fontWeight: '500' },
  meta: { fontSize: 12, lineHeight: 16, color: colors.inkMuted },
  reason: { fontSize: 12, lineHeight: 16, fontWeight: '500', marginTop: 2 },
  // Icon only, so the guest's name keeps the room; the label is read out.
  send: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.success,
  },
  rowCopy: { borderColor: colors.lineStrong },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    marginTop: spacing.md,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.lineStrong,
    backgroundColor: colors.white,
  },
  searchInput: { flex: 1, fontSize: 14, color: colors.ink, paddingVertical: 8 },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 13, fontWeight: '600', color: colors.green700 },

  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: colors.overlay,
  },
  sheet: {
    maxHeight: '90%',
    backgroundColor: colors.sand,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  sheetLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    marginBottom: 6,
  },
  banner: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerBg,
  },
  bannerText: { fontSize: 13, lineHeight: 18, color: colors.dangerStrong },
  step: { flexDirection: 'row', gap: spacing.md },
  stepAt: {
    width: 56,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkMuted,
  },
  stepText: { flex: 1, fontSize: 13, lineHeight: 18, color: colors.ink },
  linkBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingStart: 12,
    paddingEnd: 6,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface2,
  },
  linkText: {
    flex: 1,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
  },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
  },
  pillText: { fontSize: 13, fontWeight: '600', color: colors.green700 },
  delete: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
  },
  deleteText: { fontSize: 14, fontWeight: '600', color: colors.danger },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 50,
    paddingHorizontal: spacing.md,
  },
  pickText: { flex: 1, fontSize: 15, color: colors.ink },
});

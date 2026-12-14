import { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Pressable, Modal, Alert, KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { Chip, TextField, ErrorBanner } from '@/components/ui';
import { SectionHeader } from '@/components/host-ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, ChannelRequest, ChannelRequestAnswer, DeclineReason } from '@/lib/api';
import { usePlanConsole } from '@/lib/plan-console';
import { useLanguage } from '@/lib/i18n/language-context';
import { useRequestsStrings } from '@/lib/i18n/requests-strings';
import { formatDay } from '@/lib/dates';
import { parseDateOnly } from '@/lib/calendar-visuals';
import { useToast } from '@/lib/toast';
import { rtlFlip } from '@/lib/rtl';
import { addDismissed, clearDismissed, pruneDismissed, readDismissed, DISMISSED_REQUESTS_KEY } from '@/lib/dismissed';
import { colors, radius, spacing, typography } from '@/theme';

const DECLINE_REASONS: DeclineReason[] = ['dates_not_available', 'not_a_good_fit', 'waiting_for_better_reservation', 'not_comfortable'];

type R = ReturnType<typeof useRequestsStrings>;

/** "5 h" / "40 min" until `iso`, or null once it has passed. */
function timeLeft(iso: string | null, r: R): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return null;
  return ms >= 3_600_000 ? r.hours(Math.floor(ms / 3_600_000)) : r.minutes(Math.max(1, Math.round(ms / 60_000)));
}

/**
 * Home, Pro plans: Airbnb requests waiting for an answer — inquiries to
 * pre-approve (or answer with a special offer), requests to book and changes
 * of dates to accept or decline. Renders nothing when there's nothing to
 * answer, or for a host (or staff member) without the guest inbox.
 */
export function ChannelRequestsCard() {
  const { session } = useAuth();
  const { canMessages } = usePlanConsole();
  const r = useRequestsStrings();
  const { lang } = useLanguage();
  const [requests, setRequests] = useState<ChannelRequest[]>([]);
  const [open, setOpen] = useState<ChannelRequest | null>(null);
  // Hidden on this phone only: Airbnb isn't told, the request just leaves Home.
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const toast = useToast();
  const [, tick] = useState(0);

  const load = useCallback(() => {
    if (!session || !canMessages) {
      setRequests([]);
      return;
    }
    readDismissed(DISMISSED_REQUESTS_KEY).then(setHiddenIds);
    api.channelOps
      .pendingRequests(session.accessToken)
      .then((list) => {
        setRequests(list);
        // Answered or expired requests leave the list; forget them too.
        pruneDismissed(list.map((q) => q.id), DISMISSED_REQUESTS_KEY).then(setHiddenIds);
      })
      .catch(() => setRequests([]));
  }, [session, canMessages]);

  async function hide(q: ChannelRequest) {
    setOpen(null);
    setHiddenIds(await addDismissed(q.id, DISMISSED_REQUESTS_KEY));
    toast.show(r.hidden, 'info');
  }

  async function showHidden() {
    setHiddenIds(await clearDismissed(DISMISSED_REQUESTS_KEY));
    toast.show(r.shown, 'info');
  }

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // The "answer within" labels count down.
  useEffect(() => {
    if (!requests.length) return;
    const id = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, [requests.length]);

  const open_ = requests.filter((q) => q.answers.length > 0 && (!q.expiresAt || timeLeft(q.expiresAt, r) !== null));
  const live = open_.filter((q) => !hiddenIds.includes(q.id));
  const hiddenCount = open_.length - live.length;
  if (!open_.length) return null;

  const restore = hiddenCount > 0 && (
    <Pressable onPress={showHidden} style={styles.restoreRow} accessibilityRole="button">
      <Ionicons name="eye-outline" size={15} color={colors.inkMuted} />
      <Text style={styles.restoreText}>{r.showHidden(hiddenCount)}</Text>
    </Pressable>
  );
  if (!live.length) return <View style={{ marginBottom: spacing.md }}>{restore}</View>;

  const day = (iso: string) => formatDay(parseDateOnly(iso), lang, { weekday: false });

  return (
    <View>
      <SectionHeader icon="mail-unread-outline" title={r.title} subtitle={r.subtitle(live.length)} />
      <View style={styles.box}>
        {live.map((q, i) => {
          const left = timeLeft(q.expiresAt, r);
          return (
            // The ✕ sits beside the row's button, not inside it (no button in a button).
            <View key={q.id} style={i > 0 && styles.divider}>
              <Pressable
              onPress={() => setOpen(q)}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
              accessibilityRole="button"
            >
              <View style={[styles.kindDot, q.kind === 'INQUIRY' ? styles.kindInquiry : styles.kindBooking]}>
                <Ionicons name={q.kind === 'INQUIRY' ? 'chatbubble-ellipses-outline' : q.kind === 'ALTERATION_REQUEST' ? 'swap-horizontal' : 'calendar-outline'} size={17} color={colors.ink} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.name} numberOfLines={1}>
                  {r.kinds[q.kind]} · {q.guestName || r.guest}
                </Text>
                <Text style={typography.caption} numberOfLines={1}>
                  {q.property.name}
                  {q.checkIn && q.checkOut ? ` · ${day(q.checkIn)} – ${day(q.checkOut)}` : ''}
                  {q.guests != null ? ` · ${r.guests(q.guests)}` : ''}
                </Text>
                {left && <Text style={styles.deadline}>{r.answerWithin(left)}</Text>}
              </View>
              {q.answers.includes('preapprove') ? (
                <View style={styles.pill}>
                  <Text style={styles.pillText}>{r.preapprove}</Text>
                </View>
              ) : (
                <Ionicons name="chevron-forward" size={16} color={colors.inkFaint} style={rtlFlip} />
              )}
              </Pressable>
              <Pressable onPress={() => hide(q)} hitSlop={12} style={styles.dismiss} accessibilityRole="button" accessibilityLabel={r.hide}>
                <Ionicons name="close" size={15} color={colors.inkFaint} />
              </Pressable>
            </View>
          );
        })}
      </View>
      {restore}
      <RequestSheet
        request={open}
        onClose={() => setOpen(null)}
        onHide={hide}
        onAnswered={(updated) => {
          setOpen(null);
          setRequests((prev) => prev.filter((x) => x.id !== updated.id));
          load();
        }}
      />
    </View>
  );
}

/** One request with the answers it still takes. Answers are final on Airbnb's side, so each is confirmed first. */
function RequestSheet({
  request,
  onClose,
  onAnswered,
  onHide,
}: {
  request: ChannelRequest | null;
  onClose: () => void;
  onAnswered: (r: ChannelRequest) => void;
  onHide: (r: ChannelRequest) => void;
}) {
  const { session } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const r = useRequestsStrings();
  const { lang } = useLanguage();
  const [panel, setPanel] = useState<'decline' | 'offer' | null>(null);
  const [reason, setReason] = useState<DeclineReason>('dates_not_available');
  const [message, setMessage] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPanel(null);
    setReason('dates_not_available');
    setMessage('');
    // Not prefilled: the payout shown is the host's, an offer is the guest's total.
    setPrice('');
    setError(null);
  }, [request?.id]);

  if (!request) return null;
  const q = request;
  const name = q.guestName || r.guest;
  const isChange = q.kind === 'ALTERATION_REQUEST';
  const left = timeLeft(q.expiresAt, r);
  const day = (iso: string) => formatDay(parseDateOnly(iso), lang);

  async function send(answer: ChannelRequestAnswer) {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.channelOps.answerRequest(q.id, answer, session.accessToken);
      toast.show(r.answered, 'success');
      onAnswered(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : r.answerError);
    } finally {
      setBusy(false);
    }
  }

  function confirmThen(title: string, body: string | undefined, label: string, answer: ChannelRequestAnswer, destructive = false) {
    Alert.alert(title, body, [
      { text: r.cancel, style: 'cancel' },
      { text: label, style: destructive ? 'destructive' : 'default', onPress: () => send(answer) },
    ]);
  }

  function sendOffer() {
    const total = Number(price.replace(',', '.').replace(/\s/g, ''));
    if (!(total >= 1)) return setError(r.offerInvalid);
    confirmThen(r.offerTitle, `${total.toLocaleString()} ${q.currency ?? ''} · ${r.offerHint}`, r.offerSend, { action: 'special_offer', totalPrice: Math.round(total * 100) / 100 });
  }

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={r.cancel}>
          <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]} onStartShouldSetResponder={() => true}>
            <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
              <View style={styles.head}>
                <View style={{ flex: 1 }}>
                  <Text style={typography.caption}>{r.kinds[q.kind]}</Text>
                  <Text style={typography.h2}>{name}</Text>
                  <Text style={typography.bodyMuted}>{q.property.name}</Text>
                </View>
                <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={r.cancel}>
                  <Ionicons name="close" size={22} color={colors.inkMuted} />
                </Pressable>
              </View>

              <View style={styles.facts}>
                {q.checkIn && q.checkOut && (
                  <View style={styles.fact}>
                    <Ionicons name="calendar-outline" size={16} color={colors.inkMuted} />
                    <Text style={typography.body}>
                      {day(q.checkIn)} → {day(q.checkOut)}
                    </Text>
                  </View>
                )}
                {q.guests != null && (
                  <View style={styles.fact}>
                    <Ionicons name="people-outline" size={16} color={colors.inkMuted} />
                    <Text style={typography.body}>{r.guests(q.guests)}</Text>
                  </View>
                )}
                {q.amount != null && q.currency && (
                  <View style={styles.fact}>
                    <Ionicons name="cash-outline" size={16} color={colors.inkMuted} />
                    <Text style={typography.body}>
                      {r.payout}: {q.amount.toLocaleString()} {q.currency}
                    </Text>
                  </View>
                )}
                {left && <Text style={styles.deadline}>{r.answerWithin(left)}</Text>}
              </View>

              {error && <ErrorBanner message={error} />}

              {panel === null && (
                <View style={{ gap: spacing.sm }}>
                  {q.answers.includes('preapprove') && (
                    <>
                      <Button
                        label={r.preapprove}
                        loading={busy}
                        onPress={() => confirmThen(r.preapproveTitle(name), r.preapproveConfirm, r.preapprove, { action: 'preapprove' })}
                      />
                      <Text style={[typography.caption, { textAlign: 'center' }]}>{r.preapproveHint}</Text>
                    </>
                  )}
                  {q.answers.includes('special_offer') && <Button label={r.specialOffer} variant="outline" disabled={busy} onPress={() => setPanel('offer')} />}
                  {q.answers.includes('accept') && (
                    <Button
                      label={isChange ? r.acceptChange : r.accept}
                      loading={busy}
                      onPress={() =>
                        confirmThen(isChange ? r.acceptChange : r.accept, isChange ? r.acceptChangeConfirm(name) : r.acceptConfirm(name), isChange ? r.acceptChange : r.accept, {
                          action: 'accept',
                        })
                      }
                    />
                  )}
                  {q.answers.includes('decline') &&
                    (isChange ? (
                      <Button
                        label={r.declineChange}
                        variant="outline"
                        disabled={busy}
                        onPress={() => confirmThen(r.declineChange, r.declineChangeConfirm, r.declineChange, { action: 'decline', reason: 'not_comfortable' }, true)}
                      />
                    ) : (
                      <Button label={r.decline} variant="outline" disabled={busy} onPress={() => setPanel('decline')} />
                    ))}
                  {q.threadId && (
                    <Pressable
                      onPress={() => {
                        onClose();
                        router.push(`/host/messages/${q.threadId}`);
                      }}
                      style={styles.linkRow}
                      accessibilityRole="button"
                    >
                      <Ionicons name="chatbubbles-outline" size={16} color={colors.green700} />
                      <Text style={styles.link}>{r.openConversation}</Text>
                    </Pressable>
                  )}
                  <Pressable onPress={() => onHide(q)} style={[styles.linkRow, { paddingTop: 0 }]} accessibilityRole="button" accessibilityHint={r.hideHint}>
                    <Ionicons name="eye-off-outline" size={16} color={colors.inkMuted} />
                    <Text style={[styles.link, { color: colors.inkMuted }]}>{r.hide}</Text>
                  </Pressable>
                  <Text style={[typography.caption, { textAlign: 'center', marginTop: -spacing.sm }]}>{r.hideHint}</Text>
                </View>
              )}

              {panel === 'offer' && (
                <View>
                  <Text style={[typography.h3, { marginBottom: spacing.sm }]}>{r.offerTitle}</Text>
                  <TextField label={r.offerPrice(q.currency ?? '')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" autoFocus />
                  <Text style={[typography.caption, { marginTop: -spacing.sm, marginBottom: spacing.md }]}>{r.offerHint}</Text>
                  <Button label={r.offerSend} loading={busy} onPress={sendOffer} />
                  <Button label={r.back} variant="outline" disabled={busy} onPress={() => setPanel(null)} style={{ marginTop: spacing.sm }} />
                </View>
              )}

              {panel === 'decline' && (
                <View>
                  <Text style={[typography.h3, { marginBottom: spacing.sm }]}>{r.declineTitle}</Text>
                  <View style={styles.wrap}>
                    {DECLINE_REASONS.map((k) => (
                      <Chip key={k} label={r.reasons[k]} active={reason === k} onPress={() => setReason(k)} />
                    ))}
                  </View>
                  <Text style={[typography.caption, { marginVertical: spacing.sm }]}>{r.declineHint}</Text>
                  <TextField label={r.declineMessage} value={message} onChangeText={setMessage} multiline maxLength={1000} autoCapitalize="sentences" />
                  <Button
                    label={r.decline}
                    variant="danger"
                    loading={busy}
                    onPress={() =>
                      confirmThen(r.declineTitle, r.reasons[reason], r.decline, { action: 'decline', reason, ...(message.trim() ? { messageToGuest: message.trim() } : {}) }, true)
                    }
                  />
                  <Button label={r.back} variant="outline" disabled={busy} onPress={() => setPanel(null)} style={{ marginTop: spacing.sm }} />
                </View>
              )}
            </ScrollView>
          </View>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, marginBottom: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, paddingEnd: spacing.xl, minHeight: 64 },
  dismiss: { position: 'absolute', top: 8, end: 8 },
  restoreRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: spacing.sm, marginTop: -spacing.sm, marginBottom: spacing.md },
  restoreText: { ...typography.caption, color: colors.inkMuted, fontWeight: '600' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  kindDot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  kindInquiry: { backgroundColor: colors.warningBg },
  kindBooking: { backgroundColor: colors.surface2 },
  name: { ...typography.body, fontWeight: '600' },
  deadline: { ...typography.caption, color: colors.warning, fontWeight: '600' },
  pill: { backgroundColor: colors.primary, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6 },
  pillText: { color: colors.onPrimary, fontWeight: '600', fontSize: 13 },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    maxHeight: '90%',
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, marginBottom: spacing.md },
  facts: { gap: spacing.sm, marginBottom: spacing.lg },
  fact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: spacing.md },
  link: { color: colors.green700, fontWeight: '600', fontSize: 14 },
});

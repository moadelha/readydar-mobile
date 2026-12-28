import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  Alert,
  Linking,
  ActivityIndicator,
  Keyboard,
  Platform,
} from 'react-native';
import { Text, TextInput } from '@/components/text';
import { useLocalSearchParams, Stack } from 'expo-router';
import { usePolling } from '@/lib/use-fresh';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Screen, LoadingScreen, ErrorBanner, PhotoViewerModal } from '@/components/ui';
import { ChannelMark } from '@/components/channel-mark';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, GuestMessage, GuestThread, MessageTranslation, RenderedMessageTemplate, ReplyDraft } from '@/lib/api';
import { usePlanConsole } from '@/lib/plan-console';
import { useToast } from '@/lib/toast';
import { useMessagesStrings, providerName } from '@/lib/i18n/messages-strings';
import { colors, radius, spacing, typography } from '@/theme';
import { useLanguage } from '@/lib/i18n/language-context';
import { dateLocale } from '@/lib/calendar-visuals';

/** While the conversation is open — no push yet, so a guest's reply appears within this. */
const THREAD_POLL_MS = 10_000;
/** Same limit as the API (ChannexMessagingService.MAX_ATTACHMENT_BYTES). */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/**
 * One guest conversation. Opening it marks it read on the server (the GET
 * does that), so the unread badge is refreshed right after each load.
 */
export default function ConversationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const toast = useToast();
  const m = useMessagesStrings();
  const { refreshUnread } = usePlanConsole();
  const token = session?.accessToken;

  const [thread, setThread] = useState<GuestThread | null>(null);
  const [messages, setMessages] = useState<GuestMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isActing, setIsActing] = useState(false);
  const [quickReplies, setQuickReplies] = useState<RenderedMessageTemplate[] | null>(null);
  const [showQuick, setShowQuick] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  // Reply assistant: a suggested answer to the guest's latest message. Only one with a `sendAt` leaves by itself (automatic replies).
  const [aiAvailable, setAiAvailable] = useState(false);
  const [aiDraft, setAiDraft] = useState<ReplyDraft | null>(null);
  const [aiHiddenFor, setAiHiddenFor] = useState<string | null>(null);
  const [isSuggesting, setIsSuggesting] = useState(false);
  /** The `sendAt` of the automatic reply already stopped, so each one is stopped once. */
  const stoppedFor = useRef<string | null>(null);
  const [translateAvailable, setTranslateAvailable] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  /** How many messages the screen last moved down for, and when. */
  const shown = useRef({ count: 0, at: 0 });
  /**
   * The keyboard and the composer. The usual KeyboardAvoidingView misses
   * here: on iPhone it doesn't count the header above it, and on Android the
   * app draws edge to edge, so the window never shrinks for the keyboard.
   * Measuring the composer on screen came up short on Android too (the
   * position it reports leaves out the status bar). So the lift comes from
   * the keyboard's own height: the composer sits just above the bottom
   * safe-area strip (home indicator / navigation bar), and
   *  - iPhone reports a height that includes that strip → height − strip;
   *  - Android reports a height without the navigation bar → height.
   * The thread screen has no tab bar under it, so nothing else is in between.
   */
  const insets = useSafeAreaInsets();
  const bottomInsetRef = useRef(insets.bottom);
  bottomInsetRef.current = insets.bottom;
  const [keyboardLift, setKeyboardLift] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const apply = (height: number) => {
      const lift = Platform.OS === 'ios' ? height - bottomInsetRef.current : height;
      setKeyboardLift(Math.max(0, Math.round(lift)));
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    };
    const subs = [
      Keyboard.addListener(showEvent, (e) => apply(e.endCoordinates.height)),
      // The keyboard changing size while open (emoji panel, suggestions bar).
      Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidChangeFrame', (e) => {
        if (Keyboard.isVisible()) apply(e.endCoordinates.height);
      }),
      Keyboard.addListener(hideEvent, () => setKeyboardLift(0)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  const load = useCallback(async () => {
    if (!token || !id) return;
    try {
      const res = await api.messaging.getThread(id, token);
      setThread(res.thread);
      // A translation shown a moment ago stays if the reload raced its save.
      setMessages((prev) => {
        const kept = new Map(prev.filter((x) => x.translation).map((x) => [x.id, x.translation]));
        return res.messages.map((x) => (x.translation || !kept.has(x.id) ? x : { ...x, translation: kept.get(x.id) }));
      });
      // Still pending here means an earlier stop didn't get through: let it be tried again.
      stoppedFor.current = null;
      // A draft prepared when the guest wrote (host setting), while it still answers their latest message.
      setAiDraft((prev) => res.draft ?? (prev && res.messages[res.messages.length - 1]?.id === prev.forMessageId ? prev : null));
      setError(null);
      refreshUnread();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : m.loadError);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, id]);

  usePolling(load, THREAD_POLL_MS);

  useEffect(() => {
    if (!token) return;
    api.messaging
      .settings(token)
      .then((s) => {
        setAiAvailable(!!s.aiAvailable);
        setTranslateAvailable(!!s.translateAvailable);
      })
      .catch(() => setAiAvailable(false));
  }, [token]);

  async function suggestReply() {
    if (!token || !id || isSuggesting) return;
    setIsSuggesting(true);
    try {
      // They want another one: this one mustn't leave while it's being written.
      if (!(await stopAutoReply(true))) return;
      setAiDraft(await api.messaging.suggestReply(id, token));
      setAiHiddenFor(null);
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : m.ai.error, 'error');
    } finally {
      setIsSuggesting(false);
    }
  }

  async function translateMessage(messageId: string): Promise<MessageTranslation | null> {
    if (!token || !id) return null;
    try {
      const t = await api.messaging.translateMessage(id, messageId, lang, token);
      // Kept on the message, so it shows again if the screen re-renders.
      setMessages((prev) => prev.map((x) => (x.id === messageId ? { ...x, translation: t } : x)));
      return t;
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : m.tr.error, 'error');
      return null;
    }
  }

  /** The host takes over: the automatic reply must not leave while they write. False when it couldn't be stopped. */
  async function stopAutoReply(quiet: boolean): Promise<boolean> {
    if (!aiDraft?.sendAt || !token || !id) return true;
    const pending = aiDraft;
    setAiDraft({ ...pending, sendAt: null });
    try {
      const { stopped } = await api.messaging.cancelAutoReply(id, token);
      if (!stopped) await load(); // it has just left: show it
      else if (!quiet) toast.show(m.auto.stopped);
      return stopped;
    } catch (err) {
      setAiDraft(pending);
      toast.show(err instanceof ApiError ? err.message : m.actionError, 'error');
      return false;
    }
  }

  // A reply gets its time while the host is already writing (or hid it): stop it.
  useEffect(() => {
    if (!aiDraft?.sendAt || stoppedFor.current === aiDraft.sendAt) return;
    if (!draft.trim() && aiHiddenFor !== aiDraft.forMessageId) return;
    stoppedFor.current = aiDraft.sendAt;
    void stopAutoReply(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiDraft, draft, aiHiddenFor]);

  async function hideAiDraft() {
    if (!aiDraft) return;
    // Hidden from view, it mustn't leave unseen: it stays on screen if it can't be stopped.
    if (await stopAutoReply(false)) setAiHiddenFor(aiDraft.forMessageId);
  }

  async function applyAiDraft() {
    if (!aiDraft || !(await stopAutoReply(true))) return;
    // Into the message box: the host reads it, can change it, and sends it themselves.
    setDraft(aiDraft.reply);
    setAiHiddenFor(aiDraft.forMessageId);
  }

  const { lang } = useLanguage();
  const dayLocale = dateLocale(lang);
  const groups = useMemo(() => groupByDay(messages, dayLocale), [messages, dayLocale]);

  async function send() {
    const text = draft.trim();
    if (!text || isSending || !token || !id) return;
    setIsSending(true);
    try {
      const sent = await api.messaging.send(id, text, token);
      setMessages((prev) => (prev.some((x) => x.id === sent.id) ? prev : [...prev, sent]));
      // Anything typed while it was leaving stays in the box.
      setDraft((now) => (now.trim() === text ? '' : now));
      setAiDraft(null);
    } catch (err) {
      // The connection dropped: it may have left all the same, so show the conversation as it is.
      if (!(err instanceof ApiError)) void load();
      toast.show(err instanceof ApiError ? err.message : m.sendError, 'error');
    } finally {
      setIsSending(false);
    }
  }

  async function sendPhoto(source: 'camera' | 'library') {
    if (!token || !id) return;
    let result: ImagePicker.ImagePickerResult;
    try {
      // iOS never asks for the camera by itself: without this the camera just fails.
      if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert(m.photoAccessTitle, m.photoAccessBody);
        return;
      }
      result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ quality: 0.7 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    } catch {
      Alert.alert(m.photoAccessTitle, m.photoAccessBody);
      return;
    }
    const asset = result.assets?.[0];
    if (result.canceled || !asset) return;
    if (asset.fileSize && asset.fileSize > MAX_ATTACHMENT_BYTES) {
      toast.show(m.attachSizeError, 'error');
      return;
    }
    setIsUploading(true);
    try {
      if (!(await stopAutoReply(true))) return;
      const sent = await api.messaging.sendAttachment(
        id,
        { uri: asset.uri, name: asset.fileName ?? 'photo.jpg', type: asset.mimeType ?? 'image/jpeg' },
        token,
      );
      setMessages((prev) => [...prev, sent]);
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : m.sendError, 'error');
    } finally {
      setIsUploading(false);
    }
  }

  function chooseAttachment() {
    Alert.alert(m.attach, undefined, [
      { text: m.takePhoto, onPress: () => sendPhoto('camera') },
      { text: m.choosePhoto, onPress: () => sendPhoto('library') },
      { text: m.cancel, style: 'cancel' },
    ]);
  }

  async function toggleQuickReplies() {
    if (showQuick) {
      setShowQuick(false);
      return;
    }
    if (!token || !id) return;
    setShowQuick(true);
    setQuickReplies(null);
    try {
      // Re-rendered each time: the check-in link or Wi-Fi may have changed.
      setQuickReplies(await api.messaging.renderedTemplates(id, token));
    } catch (err) {
      setShowQuick(false);
      toast.show(err instanceof ApiError ? err.message : m.loadError, 'error');
    }
  }

  function applyQuickReply(reply: RenderedMessageTemplate) {
    setDraft((prev) => (prev.trim() ? `${prev.trimEnd()}\n${reply.text}` : reply.text));
    setShowQuick(false);
    if (reply.missing.length) {
      const names = reply.missing.map((k) => m.templates.placeholders[k as keyof typeof m.templates.placeholders] ?? k);
      toast.show(m.templates.missingToast(names.join(', ')), 'info');
    }
  }

  async function act(kind: 'close' | 'noReply') {
    if (!token || !id) return;
    setIsActing(true);
    try {
      // "No reply needed" doesn't stop it on the server.
      if (!(await stopAutoReply(true))) return;
      if (kind === 'close') await api.messaging.close(id, token);
      else await api.messaging.noReplyNeeded(id, token);
      toast.show(kind === 'close' ? m.closedToast : m.noReplyToast);
      await load();
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : m.actionError, 'error');
    } finally {
      setIsActing(false);
    }
  }

  function openActions() {
    if (!thread || thread.isClosed) return;
    const buttons: { text: string; style?: 'cancel' | 'destructive'; onPress?: () => void }[] = [];
    if (thread.provider === 'BOOKING_COM') buttons.push({ text: m.noReplyNeeded, onPress: () => act('noReply') });
    buttons.push({
      text: m.close,
      style: 'destructive',
      onPress: () =>
        Alert.alert(m.closeConfirm, undefined, [
          { text: m.cancel, style: 'cancel' },
          { text: m.close, style: 'destructive', onPress: () => act('close') },
        ]),
    });
    buttons.push({ text: m.cancel, style: 'cancel' });
    Alert.alert(m.actions, thread.provider === 'BOOKING_COM' ? m.noReplyHint : undefined, buttons);
  }

  const guestSpokeLast = messages.length > 0 && messages[messages.length - 1].sender === 'GUEST';
  const showAiDraft = !!aiDraft && aiHiddenFor !== aiDraft.forMessageId;

  if (!thread) {
    if (error) {
      return (
        <Screen>
          <Stack.Screen options={{ headerShown: true, title: m.title }} />
          <View style={{ padding: spacing.lg }}>
            <ErrorBanner message={error} onRetry={load} />
          </View>
        </Screen>
      );
    }
    return <LoadingScreen />;
  }

  return (
    <Screen avoidKeyboard={false}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: thread.guestName || m.guest,
          headerRight: thread.isClosed
            ? undefined
            : () => (
                <Pressable onPress={openActions} disabled={isActing} hitSlop={8} accessibilityRole="button" accessibilityLabel={m.actions}>
                  {isActing ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Ionicons name="ellipsis-horizontal-circle-outline" size={24} color={colors.primary} />
                  )}
                </Pressable>
              ),
        }}
      />

      <View style={styles.contextBar}>
        <ChannelMark provider={thread.provider} size={28} />
        <Text style={[typography.caption, { flex: 1 }]} numberOfLines={2}>
          {providerName(thread.provider)} · {thread.property.name}
          {thread.reservation ? ` · ${fmtDay(thread.reservation.checkIn, dayLocale)} – ${fmtDay(thread.reservation.checkOut, dayLocale)}` : ''}
          {thread.reservation?.reservationCode ? ` · #${thread.reservation.reservationCode}` : ''}
        </Text>
        {thread.isInquiry && <Text style={styles.inquiryTag}>{m.inquiry}</Text>}
      </View>

      <ScrollView
        ref={scrollRef}
        style={{ flex: 1, backgroundColor: colors.sand }}
        contentContainerStyle={styles.messages}
        // Only for a new message (and its photo loading): translating an old one mustn't jump to the end.
        onContentSizeChange={() => {
          if (messages.length !== shown.current.count) shown.current = { count: messages.length, at: Date.now() };
          if (Date.now() - shown.current.at < 2000) scrollRef.current?.scrollToEnd({ animated: false });
        }}
        keyboardShouldPersistTaps="handled"
      >
        {error && <ErrorBanner message={error} onRetry={load} />}
        {messages.length === 0 && <Text style={[typography.bodyMuted, styles.centered]}>{m.noMessages}</Text>}
        {groups.map((group) => (
          <View key={group.day} style={{ gap: spacing.sm }}>
            <Text style={[typography.caption, styles.centered]}>{group.label}</Text>
            {group.messages.map((msg) => (
              <Bubble key={msg.id} msg={msg} onOpenImage={setViewerUrl} canTranslate={translateAvailable} onTranslate={translateMessage} />
            ))}
          </View>
        ))}
      </ScrollView>

      <View style={[styles.footer, keyboardLift > 0 && { marginBottom: keyboardLift }]}>
        {thread.isClosed && <Text style={[typography.caption, { marginBottom: spacing.xs }]}>{m.closedNote}</Text>}
        {showAiDraft && aiDraft && (
          <View style={styles.aiCard} accessibilityLabel={m.ai.title}>
            <View style={styles.aiHead}>
              <Ionicons name="sparkles-outline" size={14} color={colors.primary} />
              <Text style={styles.aiTitle}>
                {aiDraft.sendAt ? m.auto.leavesAt(new Date(aiDraft.sendAt).toLocaleTimeString(dayLocale, { hour: '2-digit', minute: '2-digit' })) : m.ai.title}
              </Text>
              <Pressable onPress={hideAiDraft} hitSlop={10} accessibilityRole="button" accessibilityLabel={m.ai.dismiss}>
                <Ionicons name="close" size={16} color={colors.inkFaint} />
              </Pressable>
            </View>
            {!!aiDraft.needsHost && (
              <View style={styles.aiWarn}>
                <Ionicons name="alert-circle-outline" size={14} color={colors.warning} />
                <Text style={styles.aiWarnText}>
                  <Text style={{ fontWeight: '700', color: colors.warning }}>{m.ai.checkYourself}: </Text>
                  {aiDraft.needsHost}
                </Text>
              </View>
            )}
            <ScrollView style={{ maxHeight: 130 }} nestedScrollEnabled>
              <Text style={styles.aiReply}>{aiDraft.reply}</Text>
            </ScrollView>
            <View style={styles.aiActions}>
              {!!aiDraft.sendAt && (
                <Pressable onPress={() => void stopAutoReply(false)} style={styles.aiAnother} accessibilityRole="button">
                  <Text style={styles.aiAnotherText}>{m.auto.dontSend}</Text>
                </Pressable>
              )}
              <Pressable onPress={applyAiDraft} style={styles.aiUse} accessibilityRole="button">
                <Text style={styles.aiUseText}>{m.ai.use}</Text>
              </Pressable>
              <Pressable onPress={suggestReply} disabled={isSuggesting} style={[styles.aiAnother, isSuggesting && { opacity: 0.5 }]} accessibilityRole="button">
                {isSuggesting && <ActivityIndicator size="small" color={colors.inkMuted} />}
                <Text style={styles.aiAnotherText}>{isSuggesting ? m.ai.suggesting : m.ai.another}</Text>
              </Pressable>
            </View>
            <Text style={styles.aiNote}>{aiDraft.sendAt ? m.auto.leavesNote : m.ai.note}</Text>
          </View>
        )}
        {aiAvailable && !thread.isClosed && guestSpokeLast && !showAiDraft && !draft.trim() && (
          <Pressable onPress={suggestReply} disabled={isSuggesting} style={[styles.aiSuggest, isSuggesting && { opacity: 0.6 }]} accessibilityRole="button">
            {isSuggesting ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="sparkles-outline" size={14} color={colors.primary} />}
            <Text style={styles.aiSuggestText}>{isSuggesting ? m.ai.suggesting : m.ai.suggest}</Text>
          </Pressable>
        )}
        {showQuick && (
          <View style={styles.quickPanel}>
            <ScrollView keyboardShouldPersistTaps="handled">
              {!quickReplies && <ActivityIndicator style={{ padding: spacing.md }} color={colors.primary} />}
              {quickReplies?.length === 0 && <Text style={[typography.caption, { padding: spacing.sm }]}>{m.templates.empty}</Text>}
              {quickReplies?.map((r) => (
                <Pressable key={r.id} onPress={() => applyQuickReply(r)} style={({ pressed }) => [styles.quickItem, pressed && { opacity: 0.6 }]}>
                  <Text style={styles.quickTitle}>
                    {r.title}
                    {r.missing.length > 0 && <Text style={styles.quickMissing}>{`  · ${m.templates.incomplete}`}</Text>}
                  </Text>
                  <Text style={typography.caption} numberOfLines={2}>
                    {r.text}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}
        <View style={styles.composer}>
          <Pressable onPress={chooseAttachment} disabled={isUploading} style={styles.roundButton} accessibilityRole="button" accessibilityLabel={m.attach}>
            {isUploading ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="image-outline" size={19} color={colors.inkMuted} />}
          </Pressable>
          <Pressable
            onPress={toggleQuickReplies}
            style={[styles.roundButton, showQuick && styles.roundButtonActive]}
            accessibilityRole="button" accessibilityLabel={m.templates.quickReplies}
          >
            <Ionicons name="flash-outline" size={18} color={showQuick ? colors.primary : colors.inkMuted} />
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={m.composerPlaceholder(providerName(thread.provider))}
            placeholderTextColor={colors.inkFaint}
            multiline
            maxLength={5000}
            style={styles.input}
          />
          <Pressable
            onPress={send}
            disabled={!draft.trim() || isSending}
            style={[styles.sendButton, (!draft.trim() || isSending) && { opacity: 0.4 }]}
            accessibilityRole="button" accessibilityLabel={m.send}
          >
            {isSending ? <ActivityIndicator size="small" color={colors.onPrimary} /> : <Ionicons name="send" size={17} color={colors.onPrimary} />}
          </Pressable>
        </View>
      </View>

      <PhotoViewerModal uri={viewerUrl} onClose={() => setViewerUrl(null)} />
    </Screen>
  );
}

function Bubble({
  msg,
  onOpenImage,
  canTranslate,
  onTranslate,
}: {
  msg: GuestMessage;
  onOpenImage: (url: string) => void;
  canTranslate: boolean;
  onTranslate: (messageId: string) => Promise<MessageTranslation | null>;
}) {
  const m = useMessagesStrings();
  const { lang } = useLanguage();
  const locale = dateLocale(lang);
  const [showTranslation, setShowTranslation] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  // A translation into the language the app is shown in (saved earlier, or just made).
  const saved = msg.translation && msg.translation.language === lang ? msg.translation : null;
  if (msg.sender === 'SYSTEM') {
    return <Text style={styles.systemBubble}>{msg.body}</Text>;
  }
  const mine = msg.sender === 'HOST';
  return (
    <View style={[styles.bubbleRow, mine ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' }]}>
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
        {!!msg.body && <Text style={[styles.bubbleText, mine && { color: colors.onPrimary }]}>{msg.body}</Text>}
        {msg.attachments.map((url) =>
          /\.(png|jpe?g|gif|webp)(\?|$)/i.test(url) ? (
            <Pressable key={url} onPress={() => onOpenImage(url)}>
              <Image source={{ uri: url }} style={styles.attachmentImage} />
            </Pressable>
          ) : (
            <Pressable key={url} onPress={() => Linking.openURL(url)} style={styles.attachmentLink}>
              <Ionicons name="attach" size={13} color={mine ? colors.onPrimary : colors.primary} />
              <Text style={[styles.attachmentText, mine && { color: colors.onPrimary }]}>{m.attachment}</Text>
            </Pressable>
          ),
        )}
        {showTranslation && saved && (
          <View style={styles.translation}>
            {saved.same ? (
              <Text style={styles.translationLabel}>{m.tr.same}</Text>
            ) : (
              <>
                <Text style={styles.translationLabel}>{m.tr.label}</Text>
                <Text style={styles.translationText}>{saved.text}</Text>
              </>
            )}
          </View>
        )}
        <Text style={[styles.bubbleMeta, mine && { color: 'rgba(255,255,255,0.75)' }]}>
          {mine && msg.sentByAssistant ? `${m.auto.assistant} · ` : mine && msg.sentByName ? `${msg.sentByName} · ` : ''}
          {new Date(msg.sentAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
        </Text>
        {msg.sender === 'GUEST' && !!msg.body?.trim() && (saved || canTranslate) && (
          <Pressable
            onPress={async () => {
              if (showTranslation) return setShowTranslation(false);
              if (saved) return setShowTranslation(true);
              setIsTranslating(true);
              const t = await onTranslate(msg.id);
              setIsTranslating(false);
              if (t) setShowTranslation(true);
            }}
            disabled={isTranslating}
            hitSlop={8}
            style={styles.translateLink}
            accessibilityRole="button"
          >
            {isTranslating ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name="language-outline" size={13} color={colors.primary} />}
            <Text style={styles.translateLinkText}>{isTranslating ? m.tr.translating : showTranslation ? m.tr.hide : saved ? m.tr.see : m.tr.translate}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Calendar date of a stay — stored as UTC midnight, so formatted in UTC. */
function fmtDay(iso: string, locale: string) {
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function groupByDay(messages: GuestMessage[], locale: string) {
  const groups: { day: string; label: string; messages: GuestMessage[] }[] = [];
  for (const msg of messages) {
    const d = new Date(msg.sentAt);
    const day = d.toDateString();
    let group = groups[groups.length - 1];
    if (!group || group.day !== day) {
      group = { day, label: d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }), messages: [] };
      groups.push(group);
    }
    group.messages.push(msg);
  }
  return groups;
}

const styles = StyleSheet.create({
  contextBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.white,
  },
  inquiryTag: {
    fontSize: 10,
    fontWeight: '700',
    color: colors.warning,
    backgroundColor: colors.accentBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  messages: { padding: spacing.md, gap: spacing.md },
  centered: { textAlign: 'center' },
  systemBubble: {
    alignSelf: 'center',
    maxWidth: '85%',
    textAlign: 'center',
    fontSize: 12,
    color: colors.inkMuted,
    backgroundColor: colors.surface2,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    overflow: 'hidden',
  },
  bubbleRow: { flexDirection: 'row' },
  bubble: { maxWidth: '82%', borderRadius: radius.md, paddingHorizontal: 13, paddingVertical: 8, gap: 6 },
  bubbleMine: { backgroundColor: colors.primary, borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.white, borderBottomLeftRadius: 6, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  bubbleText: { fontSize: 15, lineHeight: 20, color: colors.ink },
  translation: { marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border, gap: 2 },
  translationLabel: { fontSize: 11, fontWeight: '600', color: colors.inkMuted },
  translationText: { fontSize: 15, lineHeight: 20, color: colors.ink },
  translateLink: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4, alignSelf: 'flex-start', minHeight: 24 },
  translateLinkText: { fontSize: 12, fontWeight: '600', color: colors.primary },
  bubbleMeta: { fontSize: 10, color: colors.inkFaint, alignSelf: 'flex-end' },
  attachmentImage: { width: 200, height: 150, borderRadius: radius.sm, backgroundColor: colors.border },
  attachmentLink: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  attachmentText: { fontSize: 13, fontWeight: '600', color: colors.primary, textDecorationLine: 'underline' },
  footer: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.white,
  },
  quickPanel: {
    maxHeight: 220,
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.white,
    padding: 4,
  },
  aiCard: {
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    backgroundColor: colors.successBg,
    padding: spacing.sm + 2,
    gap: spacing.sm,
  },
  aiHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  aiTitle: { flex: 1, fontSize: 12, fontWeight: '700', color: colors.primary },
  aiWarn: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, backgroundColor: colors.accentBg, borderRadius: radius.sm, padding: 8 },
  aiWarnText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.ink },
  aiReply: { fontSize: 14, lineHeight: 20, color: colors.ink },
  aiActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  aiUse: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  aiUseText: { fontSize: 13, fontWeight: '700', color: colors.onPrimary },
  aiAnother: { minHeight: 36, paddingHorizontal: 12, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white, flexDirection: 'row', alignItems: 'center', gap: 6 },
  aiAnotherText: { fontSize: 13, fontWeight: '600', color: colors.ink },
  aiNote: { fontSize: 10, lineHeight: 14, color: colors.inkMuted },
  aiSuggest: {
    alignSelf: 'flex-start',
    marginBottom: spacing.sm,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: colors.primaryLight,
    backgroundColor: colors.successBg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  aiSuggestText: { fontSize: 13, fontWeight: '600', color: colors.primary },
  quickItem: { paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: radius.sm },
  quickTitle: { fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 2 },
  quickMissing: { fontSize: 11, fontWeight: '500', color: colors.warning },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  roundButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundButtonActive: { backgroundColor: colors.successBg, borderColor: colors.primaryLight },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.sand,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    color: colors.ink,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

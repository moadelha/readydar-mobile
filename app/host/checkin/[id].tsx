import { useCallback, useState } from 'react';
import { View, StyleSheet, ScrollView, Pressable, Image, Linking } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Text } from '@/components/text';
import { Button } from '@/components/Button';
import { Screen, LoadingScreen, ErrorBanner, PhotoViewerModal } from '@/components/ui';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api, GuestCheckIn, resolveUploadUrl, resolveThumbnailUrl, checkInPdfUrl, contractPdfUrl } from '@/lib/api';
import { downloadAndShare } from '@/lib/files';
import { formatDay } from '@/lib/dates';
import { useLanguage } from '@/lib/i18n/language-context';
import { useCheckinStatusStrings } from '@/lib/i18n/checkin-status-strings';
import { colors, radius, spacing, typography } from '@/theme';

/** Older ID photos are full URLs; newer ones are private and need a short-lived signed link (see the property page). */
function isAbsolutePhotoUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

/**
 * One check-in the guest has filled in, opened from "View" on Home: who is
 * coming, their IDs (hidden until tapped), the arrival time they asked for,
 * and the PDFs. Read-only — the same details as the property page.
 */
export default function FilledCheckInScreen() {
  const { id, propertyId } = useLocalSearchParams<{ id: string; propertyId: string }>();
  const { session } = useAuth();
  const router = useRouter();
  const { lang } = useLanguage();
  const c = useCheckinStatusStrings();
  const [checkIn, setCheckIn] = useState<GuestCheckIn | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<'pdf' | 'contract' | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!session || !propertyId || !id) return;
      let cancelled = false;
      api.checkins
        .listForProperty(propertyId, session.accessToken)
        .then((list) => {
          if (cancelled) return;
          const found = list.find((x) => x.id === id) ?? null;
          // Only a filled check-in has guests and IDs to show.
          setCheckIn(found?.status === 'SUBMITTED' ? found : null);
          setError(!found ? c.notFound : found.status !== 'SUBMITTED' ? c.notFilled : null);
        })
        .catch((err) => !cancelled && setError(err instanceof ApiError ? err.message : c.error))
        .finally(() => !cancelled && setLoading(false));
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, propertyId, id]),
  );

  async function showPhoto(guestId: string) {
    if (!session || !checkIn || photoBusy) return;
    setPhotoBusy(guestId);
    try {
      const { url } = await api.checkins.guestPhotoUrl(checkIn.id, guestId, session.accessToken);
      setViewerUrl(url);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : c.error);
    } finally {
      setPhotoBusy(null);
    }
  }

  async function download(kind: 'pdf' | 'contract') {
    if (!session || !checkIn || pdfBusy) return;
    setPdfBusy(kind);
    try {
      const url = kind === 'pdf' ? checkInPdfUrl(checkIn.id) : contractPdfUrl(checkIn.id);
      await downloadAndShare(url, `${kind === 'pdf' ? 'checkin' : 'contract'}-${checkIn.id}.pdf`, 'application/pdf', {
        Authorization: `Bearer ${session.accessToken}`,
      });
    } catch {
      setError(c.error);
    } finally {
      setPdfBusy(null);
    }
  }

  if (loading) return <LoadingScreen />;

  const name =
    (checkIn && [checkIn.guestFirstName, checkIn.guestLastName].filter(Boolean).join(' ').trim()) || checkIn?.guestNameHint?.trim() || '';
  const day = (iso: string) => formatDay(iso, lang, { utc: true });
  const filledWhen = checkIn?.submittedAt
    ? new Date(checkIn.submittedAt).toLocaleString(lang === 'FR' ? 'fr-FR' : lang === 'AR' ? 'ar-MA' : 'en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  // One entry per guest; older submissions only had the single legacy photo.
  const people: { key: string; guestId: string; name: string; line: string; photo: string | null }[] = checkIn
    ? checkIn.guests && checkIn.guests.length > 0
      ? [...checkIn.guests]
          .sort((a, b) => a.order - b.order)
          .map((g) => ({
            key: g.id,
            guestId: g.id,
            name: `${g.firstName} ${g.lastName}`.trim(),
            line: [g.nationality, g.idType === 'passport' ? c.passport : c.nationalId, g.idNumber].filter(Boolean).join(' · '),
            photo: g.idPhotoUrl || null,
          }))
      : [
          {
            key: checkIn.id,
            guestId: 'legacy',
            name,
            line: [checkIn.nationality, checkIn.idType === 'passport' ? c.passport : c.nationalId, checkIn.idNumber].filter(Boolean).join(' · '),
            photo: checkIn.idPhotoUrl || null,
          },
        ]
    : [];

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ headerShown: true, title: name ? c.screenTitle(name) : '' }} />
      <ScrollView contentContainerStyle={styles.body}>
        {error && <ErrorBanner message={error} />}
        {checkIn && (
          <>
            <Text style={typography.bodyMuted}>
              {day(checkIn.expectedCheckIn)} → {day(checkIn.expectedCheckOut)}
            </Text>
            <View style={styles.chips}>
              {filledWhen && (
                <View style={[styles.chip, styles.chipOk]}>
                  <Ionicons name="checkmark" size={13} color={colors.success} />
                  <Text style={[styles.chipText, { color: colors.success }]}>{c.filledAt(filledWhen)}</Text>
                </View>
              )}
              {checkIn.contract && (
                <View style={[styles.chip, styles.chipOk]}>
                  <Text style={[styles.chipText, { color: colors.success }]}>{c.contractSigned}</Text>
                </View>
              )}
            </View>

            <Text style={styles.cap}>{c.arrival}</Text>
            <View style={styles.box}>
              <View style={styles.row}>
                <Ionicons name="time-outline" size={18} color={colors.inkMuted} />
                <Text style={[typography.body, { flex: 1 }]}>
                  {[
                    checkIn.earlyCheckInTime ? `${c.arrivesAround(checkIn.earlyCheckInTime)} · ${c.earlyAsked}` : null,
                    checkIn.lateCheckOutTime ? c.lateAsked(checkIn.lateCheckOutTime) : null,
                  ]
                    .filter(Boolean)
                    .join('\n') || c.usualTimes}
                </Text>
              </View>
              {(checkIn.guestPhone || checkIn.guestEmail) && (
                <View style={[styles.row, styles.divider]}>
                  <Ionicons name="call-outline" size={18} color={colors.inkMuted} />
                  <View style={{ flex: 1 }}>
                    {checkIn.guestPhone && <Text style={typography.body}>{checkIn.guestPhone}</Text>}
                    {checkIn.guestEmail && <Text style={typography.caption}>{checkIn.guestEmail}</Text>}
                  </View>
                  {checkIn.guestPhone && (
                    <Pressable
                      onPress={() => Linking.openURL(`https://wa.me/${checkIn.guestPhone!.replace(/[^\d]/g, '')}`)}
                      hitSlop={8}
                      style={styles.wa}
                      accessibilityRole="button"
                      accessibilityLabel="WhatsApp"
                    >
                      <Ionicons name="logo-whatsapp" size={16} color={colors.primary} />
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            <Text style={styles.cap}>{c.guests(people.length)}</Text>
            <View style={styles.box}>
              {people.map((p, i) => (
                <View key={p.key} style={[styles.person, i > 0 && styles.divider]}>
                  <Text style={[typography.body, { fontWeight: '600' }]}>{p.name}</Text>
                  {!!p.line && <Text style={typography.caption}>{p.line}</Text>}
                  {p.photo &&
                    (isAbsolutePhotoUrl(p.photo) ? (
                      <Pressable onPress={() => setViewerUrl(resolveUploadUrl(p.photo!))} accessibilityRole="imagebutton">
                        <Image source={{ uri: resolveThumbnailUrl(p.photo, 300) }} style={styles.idPhoto} />
                      </Pressable>
                    ) : (
                      <Pressable
                        onPress={() => showPhoto(p.guestId)}
                        disabled={!!photoBusy}
                        style={[styles.idPhoto, styles.idLocked]}
                        accessibilityRole="button"
                      >
                        <Ionicons name={photoBusy === p.guestId ? 'hourglass-outline' : 'eye-outline'} size={18} color={colors.inkMuted} />
                        <Text style={styles.idLockedText}>{photoBusy === p.guestId ? c.opening : c.showId}</Text>
                      </Pressable>
                    ))}
                </View>
              ))}
            </View>
            <Text style={[typography.caption, { marginTop: spacing.sm }]}>{c.idsHidden}</Text>

            <View style={{ gap: spacing.sm, marginTop: spacing.lg }}>
              <Button label={c.pdf} variant="outline" loading={pdfBusy === 'pdf'} onPress={() => download('pdf')} />
              {checkIn.contract && (
                <Button label={c.contractPdf} variant="outline" loading={pdfBusy === 'contract'} onPress={() => download('contract')} />
              )}
              <Button label={c.openProperty} onPress={() => router.push(`/host/property/${checkIn.propertyId}`)} />
            </View>
          </>
        )}
      </ScrollView>
      <PhotoViewerModal uri={viewerUrl} onClose={() => setViewerUrl(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  chipOk: { backgroundColor: colors.successBg ?? colors.surface2 },
  chipText: { fontSize: 12, fontWeight: '600' },
  cap: { ...typography.caption, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, marginTop: spacing.lg, marginBottom: spacing.sm },
  box: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  person: { padding: spacing.md, gap: 4 },
  idPhoto: { marginTop: spacing.sm, width: '100%', height: 120, borderRadius: radius.sm, backgroundColor: colors.surface2 },
  idLocked: { alignItems: 'center', justifyContent: 'center', gap: 6, flexDirection: 'row' },
  idLockedText: { ...typography.caption, fontWeight: '600' },
  wa: { width: 34, height: 34, borderRadius: 17, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
});

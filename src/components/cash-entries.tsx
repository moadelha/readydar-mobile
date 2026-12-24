import { useState } from 'react';
import { View, StyleSheet, Pressable } from 'react-native';
import { Text } from '@/components/text';
import { Chip, ErrorBanner, TextField } from '@/components/ui';
import { Button } from '@/components/Button';
import { api, ApiError, type CashMethod } from '@/lib/api';
import { useLanguage } from '@/lib/i18n/language-context';
import { formatMad, useDeskStrings } from '@/lib/i18n/desk-strings';
import { useToast } from '@/lib/toast';
import { colors, radius, spacing, typography } from '@/theme';

export interface EntryRow {
  id: string;
  title: string;
  meta: string;
  direction: 'IN' | 'OUT';
  method: CashMethod;
  amount: number;
  /** "Cancelled by Sara: wrong amount" — crossed out. */
  cancelled?: string | null;
  canCancel?: boolean;
}

/**
 * Money recorded at the desk, with a way to cancel a mistake. The server
 * decides who may (their own entries, or a manager; day and shift still open)
 * and says so per entry; the reason is required and stays on the day's report.
 */
export function CashEntries({ entries, token, cancelLabel, onCancelled }: { entries: EntryRow[]; token: string; cancelLabel: string; onCancelled: () => void }) {
  const s = useDeskStrings();
  const { lang } = useLanguage();
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function open(id: string | null) {
    setOpenId(id);
    setReason('');
    setError(null);
  }

  async function cancel(id: string) {
    if (busy) return;
    if (reason.trim().length < 2) {
      setError(s.cancelWhy);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.cashDesk.voidEntry(id, reason.trim(), token);
      toast.show(s.entryCancelled);
      open(null);
      onCancelled();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : s.cashActionError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      {entries.map((e, i) => (
        <View key={e.id} style={[styles.row, i > 0 && styles.divider]}>
          <View style={styles.top}>
            <Text style={[styles.title, !!e.cancelled && styles.struck]} numberOfLines={2}>
              {e.title}
            </Text>
            <Text style={[styles.amount, !!e.cancelled && styles.struck]}>{`${e.direction === 'OUT' ? '−' : '+'} ${formatMad(e.amount, lang)}`}</Text>
          </View>
          <Text style={typography.caption}>{e.meta}</Text>
          {e.cancelled ? <Text style={[typography.caption, { marginTop: 2 }]}>{e.cancelled}</Text> : null}

          {e.canCancel && openId !== e.id ? (
            <Pressable onPress={() => open(e.id)} style={styles.link} disabled={busy} accessibilityRole="button" accessibilityLabel={`${cancelLabel}: ${e.title}, ${formatMad(e.amount, lang)}`}>
              <Text style={styles.linkText}>{cancelLabel}</Text>
            </Pressable>
          ) : null}

          {openId === e.id ? (
            <View style={styles.box}>
              <Text style={styles.boxTitle}>{s.cancelWhy}</Text>
              <View style={styles.chips}>
                {s.cancelReasons.map((r) => (
                  <Chip key={r} label={r} active={reason === r} onPress={() => setReason(r)} />
                ))}
              </View>
              <TextField label={s.cancelReasonOther} value={s.cancelReasons.includes(reason) ? '' : reason} onChangeText={setReason} maxLength={200} autoCapitalize="sentences" />
              <Text style={[typography.caption, { marginBottom: spacing.md }]}>{s.cancelHint}</Text>
              {error && <ErrorBanner message={error} />}
              <View style={styles.buttons}>
                <Button label={s.keepIt} variant="outline" onPress={() => open(null)} disabled={busy} style={{ flex: 1 }} />
                <Button label={s.cancelConfirm} variant="danger" onPress={() => cancel(e.id)} loading={busy} style={{ flex: 1 }} />
              </View>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { paddingHorizontal: spacing.md, paddingVertical: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  top: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm },
  title: { fontSize: 15, lineHeight: 21, fontWeight: '500', color: colors.ink, flexShrink: 1 },
  amount: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.ink, fontVariant: ['tabular-nums'] },
  struck: { textDecorationLine: 'line-through', color: colors.inkMuted },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', marginBottom: -10 },
  linkText: { fontSize: 14, fontWeight: '600', color: colors.dangerStrong },
  box: { marginTop: spacing.sm, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  boxTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.ink, marginBottom: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  buttons: { flexDirection: 'row', gap: spacing.sm },
});

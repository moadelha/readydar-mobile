import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Button } from '@/components/Button';
import { useAuth, ApiError } from '@/lib/auth-context';
import { api } from '@/lib/api';
import { usePlanConsole } from '@/lib/plan-console';
import { providerName } from '@/lib/i18n/messages-strings';
import { useRequestsStrings } from '@/lib/i18n/requests-strings';
import { useToast } from '@/lib/toast';

/**
 * Sends the check-in link in the booking's own Airbnb / Booking.com
 * conversation, so the guest gets it where they already talk to the host.
 * Shows nothing when the stay has no conversation (direct or iCal bookings,
 * Light plans, staff without the guest inbox).
 */
export function SendLinkOnChannel({ reservationId, message, style }: { reservationId?: string | null; message: string; style?: object }) {
  const { session } = useAuth();
  const { canMessages } = usePlanConsole();
  const r = useRequestsStrings();
  const toast = useToast();
  const [thread, setThread] = useState<{ id: string; provider: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setThread(null);
    if (!session || !canMessages || !reservationId) return;
    let cancelled = false;
    (async () => {
      try {
        const { threadId } = await api.messaging.threadForReservation(reservationId, session.accessToken);
        if (!threadId || cancelled) return;
        setThread({ id: threadId, provider: null });
        // Which site it is, for the button's label (best effort).
        const threads = await api.messaging.listThreads('all', session.accessToken).catch(() => []);
        const provider = threads.find((t) => t.id === threadId)?.provider ?? null;
        if (!cancelled && provider) setThread({ id: threadId, provider });
      } catch {
        // No conversation we can use: the button just doesn't show.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session, canMessages, reservationId]);

  if (!thread) return null;
  const channel = thread.provider ? providerName(thread.provider) : null;

  function confirmSend() {
    if (!thread) return;
    Alert.alert(channel ? r.sendTitle(channel) : r.sendInChat, message, [
      { text: r.cancel, style: 'cancel' },
      { text: r.send, onPress: send },
    ]);
  }

  async function send() {
    if (!session || !thread) return;
    setBusy(true);
    try {
      await api.messaging.send(thread.id, message, session.accessToken);
      toast.show(r.sentOn(channel ?? 'Airbnb / Booking.com'), 'success');
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : r.sendError, 'error');
    } finally {
      setBusy(false);
    }
  }

  return <Button label={channel ? r.sendOn(channel) : r.sendInChat} onPress={confirmSend} loading={busy} variant="outline" style={style} />;
}

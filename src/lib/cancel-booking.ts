import { Alert } from 'react-native';
import { api, type CalendarEvent, type HostTeamPermission } from '@/lib/api';

/**
 * A booking made in ReadyDar (taken outside, or a direct one kept as a check-in
 * link): the host can cancel it here. A channel's booking is cancelled on the
 * channel, and a block is unblocked.
 */
export function canCancelBooking(e: CalendarEvent, today: string, has: (p: HostTeamPermission) => boolean): boolean {
  if (e.kind !== 'GUEST_STAY' || e.isBlocked || (e.endDate || e.date).slice(0, 10) <= today) return false;
  if (e.source === 'MANUAL') return !!e.reservationId && has('CALENDAR');
  return e.source === 'DIRECT' && !!e.checkInId && has('CHECKINS');
}

/** Its nights open again. A form the guest filled in is kept (their ID, the signed contract). */
export async function cancelBooking(e: CalendarEvent, token: string): Promise<void> {
  if (e.reservationId) await api.properties.deleteReservation(e.reservationId, token);
  else if (e.checkInId) await api.properties.deleteGuestCheckIn(e.checkInId, token, true);
}

interface CancelStrings {
  deleteConfirm: string;
  deleteBooking: string;
  keepBooking: string;
  cancelNights: string;
  cancelLinkDies: string;
  cancelKeepsForm: string;
  cancelPageEmail: string;
}

/** Asks first, saying what goes and what stays. */
export function confirmCancelBooking(e: CalendarEvent, who: string, s: CancelStrings, onConfirm: () => void) {
  const body = [
    who,
    [
      s.cancelNights,
      e.checkInStatus === 'SUBMITTED' ? s.cancelKeepsForm : e.checkInId ? s.cancelLinkDies : null,
      e.source === 'MANUAL' && !e.walkIn && !e.extensionOf ? s.cancelPageEmail : null,
    ]
      .filter(Boolean)
      .join(' '),
  ].join('\n\n');
  Alert.alert(s.deleteConfirm, body, [
    { text: s.keepBooking, style: 'cancel' },
    { text: s.deleteBooking, style: 'destructive', onPress: onConfirm },
  ]);
}

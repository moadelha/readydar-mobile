import type { CalendarEvent, HostTeamPermission } from '@/lib/api';

/** The day the guest really leaves: the extra nights booked directly after a channel stay included. */
export const leavesOn = (e: CalendarEvent) => (e.extendedTo ?? e.endDate ?? e.date).slice(0, 10);

/** Its dates belong to Airbnb, Booking.com…: extra nights become a direct booking of their own. */
export const isChannelStay = (e: CalendarEvent) => !!e.source && e.source !== 'MANUAL' && e.source !== 'DIRECT';

export function canExtendStay(e: CalendarEvent, today: string, has: (p: HostTeamPermission) => boolean): boolean {
  return e.kind === 'GUEST_STAY' && !e.isBlocked && !e.checkedOutAt && !!(e.reservationId || e.checkInId) && leavesOn(e) >= today && has('CALENDAR');
}

/**
 * For lists of who comes and goes: a channel stay and its extra nights are one
 * guest, who neither leaves nor arrives in between. The calendar shows both bars.
 */
export function joinExtensions(events: CalendarEvent[]): CalendarEvent[] {
  const joined = new Set(events.map((e) => e.extendedBy).filter(Boolean));
  if (!joined.size) return events;
  return events.filter((e) => !(e.reservationId && joined.has(e.reservationId))).map((e) => (e.extendedTo ? { ...e, endDate: e.extendedTo } : e));
}

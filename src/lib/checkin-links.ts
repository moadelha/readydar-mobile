import type { GuestCheckIn } from './api';
import { bucketOf, type CheckInBucket } from './checkin-groups';

/**
 * Check-in links screen: which links need the host, which were sent, and
 * how filled ones are split. Pure, so it can be tested on its own.
 */

/** Links the host shared themselves (WhatsApp, copy) on this phone: id → ISO time. */
export type SharedMap = Record<string, string>;

const DAY = 86_400_000;

/** How the link reached the guest, if it did. */
export type Delivery =
  { kind: 'refused' } | { kind: 'notSent' } | { kind: 'posted'; at: string; reminderAt: string | null } | { kind: 'shared'; at: string };

export function deliveryOf(c: GuestCheckIn, shared: SharedMap): Delivery {
  // Shared by hand after a refusal still counts: the guest has it.
  if (shared[c.id]) return { kind: 'shared', at: shared[c.id] };
  if (c.checkInLinkSentAt)
    return {
      kind: 'posted',
      at: c.checkInLinkSentAt,
      reminderAt: c.checkInReminderSentAt ?? null,
    };
  if (c.checkInLinkSendError) return { kind: 'refused' };
  return { kind: 'notSent' };
}

export function needsHost(d: Delivery) {
  return d.kind === 'refused' || d.kind === 'notSent';
}

/** IDs the guest sent: one per guest entry with a photo, else the single-guest photo. Same rule as Home. */
export function idCount(c: GuestCheckIn) {
  return c.guests && c.guests.length > 0 ? c.guests.filter((g) => g.idPhotoUrl).length : c.idPhotoUrl ? 1 : 0;
}

/** Still to come or staying now: the checkout day isn't over. */
export function isComingUp(c: GuestCheckIn, now = Date.now()) {
  return new Date(c.expectedCheckOut).getTime() + DAY > now;
}

export function byArrival<T extends GuestCheckIn>(list: T[], newestFirst = false) {
  return [...list].sort((a, b) => {
    const d = new Date(a.expectedCheckIn).getTime() - new Date(b.expectedCheckIn).getTime();
    return newestFirst ? -d : d;
  });
}

export function guestNameOf(c: GuestCheckIn, fallback: string) {
  if (c.guestFirstName) return `${c.guestFirstName} ${c.guestLastName ?? ''}`.trim();
  return c.guestNameHint?.trim() || fallback;
}

/** Accent-blind, case-blind match on the guest's name. */
export function matchesSearch(c: GuestCheckIn, q: string, fallback: string) {
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const query = norm(q.trim());
  return !query || norm(guestNameOf(c, fallback)).includes(query);
}

export interface LinkViews<T extends GuestCheckIn> {
  counts: Record<CheckInBucket, number>;
  needs: T[];
  sent: T[];
  coming: T[];
  stayed: T[];
  expired: T[];
}

export function linkViews<T extends GuestCheckIn>(list: T[], shared: SharedMap, now = Date.now()): LinkViews<T> {
  const by: Record<CheckInBucket, T[]> = {
    UPCOMING: [],
    SUBMITTED: [],
    EXPIRED: [],
  };
  for (const c of list) by[bucketOf(c, now)].push(c);
  const waiting = byArrival(by.UPCOMING);
  return {
    counts: {
      UPCOMING: by.UPCOMING.length,
      SUBMITTED: by.SUBMITTED.length,
      EXPIRED: by.EXPIRED.length,
    },
    needs: waiting.filter((c) => needsHost(deliveryOf(c, shared))),
    sent: waiting.filter((c) => !needsHost(deliveryOf(c, shared))),
    coming: byArrival(by.SUBMITTED.filter((c) => isComingUp(c, now))),
    stayed: byArrival(
      by.SUBMITTED.filter((c) => !isComingUp(c, now)),
      true,
    ),
    expired: byArrival(by.EXPIRED, true),
  };
}

import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CalendarEvent, HousekeepingBoard, Property } from '@/lib/api';

/**
 * The hostel Desk's last list, kept on the phone so today's guests still show
 * when the Wi-Fi drops or the app is reopened without it. One entry per
 * account, only used on the day it was saved, wiped on sign-out with the
 * session. Only what the list draws is kept: no phone numbers, emails, check-in
 * links, notes, prices or door codes, and never what a guest owes (an old
 * balance could send someone away unpaid).
 */
const PREFIX = 'desk-cache:';

/**
 * A list of what's kept, not of what's dropped: the server sends more than the
 * app's types say (the guest's phone and email, payment details).
 */
const KEPT = [
  'id', 'kind', 'propertyId', 'propertyName', 'title', 'date', 'endDate', 'status', 'source', 'channelName', 'walkIn', 'isBlocked',
  'reservationId', 'checkInId', 'checkInStatus', 'guestCount', 'roomTypeId', 'roomTypeName', 'roomTypeKind', 'roomUnits', 'groupKey',
  'checkedInAt', 'checkedOutAt', 'arrivalTime', 'earlyCheckInRequested', 'earlyCheckInTime', 'lateCheckOutRequested', 'lateCheckOutTime',
] as const satisfies readonly (keyof CalendarEvent)[];

export interface DeskSnapshot {
  properties: Property[];
  events: CalendarEvent[];
  board: HousekeepingBoard | null;
}

export async function readDeskCache(userId: string, day: string): Promise<(DeskSnapshot & { savedAt: number }) | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + userId);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { day?: string; savedAt?: number; data?: DeskSnapshot };
    return saved.day === day && saved.savedAt && saved.data ? { ...saved.data, savedAt: saved.savedAt } : null;
  } catch {
    return null;
  }
}

export async function writeDeskCache(userId: string, day: string, savedAt: number, d: DeskSnapshot): Promise<void> {
  const data: DeskSnapshot = {
    properties: d.properties.map((p) => ({ id: p.id, name: p.name, timezone: p.timezone }) as Property),
    events: d.events
      .filter((e) => e.kind === 'GUEST_STAY' && !e.isBlocked)
      .map((e) => Object.fromEntries(KEPT.filter((k) => e[k] !== undefined).map((k) => [k, e[k]])) as unknown as CalendarEvent),
    board: d.board && { ...d.board, properties: d.board.properties.map((p) => ({ ...p, units: p.units.map((u) => ({ ...u, by: null, note: null })) })) },
  };
  try {
    await AsyncStorage.setItem(PREFIX + userId, JSON.stringify({ day, savedAt, data }));
  } catch {
    // A full disk only costs the saved copy.
  }
}

export async function clearDeskCache(): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing to do: the next sign-in's account id keys its own entry.
  }
}

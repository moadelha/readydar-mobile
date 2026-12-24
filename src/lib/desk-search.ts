import type { CalendarEvent } from '@/lib/api';
import { guestNameOf } from '@/lib/hostel';

/** Lower case, no accents or Arabic vowel marks, Western digits: "José" finds "jose", "أحمد" finds "احمد". */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064b-\u0655]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .toLowerCase();
}

/**
 * The stays matching every word typed, by guest name, room type or bed. A
 * number must be the whole bed number ("1" is bed 1, not beds 10 to 19).
 */
export function findStays(stays: CalendarEvent[], query: string, roomsOf: (e: CalendarEvent) => string): CalendarEvent[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (e: CalendarEvent) => (e.checkedOutAt ? 2 : e.checkedInAt ? 0 : 1);
  return stays
    .filter((e) => {
      const text = plain([guestNameOf(e), roomsOf(e), ...(e.roomUnits ?? [])].join(' '));
      // Bed and room numbers only: the "6" of "6-bed dorm" isn't bed 6.
      const numbers: string[] = plain((e.roomUnits ?? []).join(' ')).match(/\d+/g) ?? [];
      return words.every((w) => (/^\d+$/.test(w) ? numbers.includes(w) : text.includes(w)));
    })
    .sort((a, b) => rank(a) - rank(b) || guestNameOf(a).localeCompare(guestNameOf(b)));
}

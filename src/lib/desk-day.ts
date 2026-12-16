import type { CalendarEvent, HousekeepingBoard } from './api';

/**
 * Hostels: how today's arrivals and departures are grouped on the Desk, and
 * what each one still needs. Pure functions (tested in isolation), fed by
 * the calendar, the housekeeping board and the desk balances.
 */

/** Minutes after midnight of the first clock time in a guest's text ("14:00 - 15:00", "14h30"), or null. */
export function clockMinutes(text: string | null | undefined): number | null {
  const m = text?.match(/(\d{1,2})\s*[:hH.]\s*(\d{2})/) ?? text?.match(/^\s*(\d{1,2})\s*[hH]?\s*$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** "14:05" from minutes. */
export function clockText(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Minutes after midnight now, in a property's zone. */
export function nowMinutes(timeZone?: string | null, at = new Date()): number {
  const read = (tz: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return get('hour') * 60 + get('minute');
  };
  try {
    return read(timeZone || 'Africa/Casablanca');
  } catch {
    return at.getHours() * 60 + at.getMinutes();
  }
}

/** When the guest said they'd come: the channel's arrival time, else the early check-in they asked for. */
export function arrivalMinutes(e: CalendarEvent): number | null {
  return clockMinutes(e.arrivalTime) ?? (e.earlyCheckInRequested ? clockMinutes(e.earlyCheckInTime) : null);
}

/** Late once half an hour past the time they gave. */
export const LATE_AFTER_MIN = 30;
/** "Next 2 hours". */
export const SOON_WITHIN_MIN = 120;

export type ArrivalGroup = 'late' | 'soon' | 'later' | 'noTime';
export const ARRIVAL_GROUPS: ArrivalGroup[] = ['late', 'soon', 'later', 'noTime'];

export function arrivalGroup(e: CalendarEvent, now: number): ArrivalGroup {
  const at = arrivalMinutes(e);
  if (at === null) return 'noTime';
  if (at + LATE_AFTER_MIN < now) return 'late';
  if (at <= now + SOON_WITHIN_MIN) return 'soon';
  return 'later';
}

export type DepartureGroup = 'owes' | 'late' | 'ready';
export const DEPARTURE_GROUPS: DepartureGroup[] = ['owes', 'late', 'ready'];

/** `due` unknown (no money access, or not loaded): never "ready", so it can't be checked out in bulk. */
export function departureGroup(e: CalendarEvent, due: number | undefined): DepartureGroup | 'unknown' {
  if (due !== undefined && due > 0) return 'owes';
  if (e.lateCheckOutRequested) return 'late';
  return due === undefined ? 'unknown' : 'ready';
}

/** The beds of an arrival, from the housekeeping board. `unknown`: the board doesn't model them. */
export type BedState = { kind: 'ready' | 'making' | 'none' | 'unknown'; made: number; total: number };

export function bedStateOf(e: CalendarEvent, board: HousekeepingBoard | null): BedState {
  const unknown: BedState = { kind: 'unknown', made: 0, total: 0 };
  if (!board || !e.roomTypeId) return unknown;
  const property = board.properties.find((p) => p.propertyId === e.propertyId);
  const typeUnits = property?.units.filter((u) => u.roomTypeId === e.roomTypeId) ?? [];
  if (!typeUnits.length) return unknown;
  const unplaced = e.unplacedUnits ?? (e.roomUnits?.length ? 0 : 1);
  if (unplaced > 0) return { kind: 'none', made: 0, total: e.groupSize ?? 1 };
  const names = new Set(e.roomUnits ?? []);
  const units = typeUnits.filter((u) => names.has(u.name));
  if (!units.length) return unknown;
  const made = units.filter((u) => u.status === 'CLEAN' || u.status === 'INSPECTED').length;
  return { kind: made === units.length ? 'ready' : 'making', made, total: units.length };
}

/** The one thing to do next for a stay, shown as its button. */
export type NextStep = { kind: 'pickBed' } | { kind: 'pay'; amount: number } | { kind: 'checkIn' } | { kind: 'checkOut' };

export function nextArrivalStep(bed: BedState, due: number | undefined, canPay: boolean): NextStep {
  if (bed.kind === 'none') return { kind: 'pickBed' };
  if (canPay && due !== undefined && due > 0) return { kind: 'pay', amount: due };
  return { kind: 'checkIn' };
}

export function nextDepartureStep(due: number | undefined, canPay: boolean): NextStep {
  if (canPay && due !== undefined && due > 0) return { kind: 'pay', amount: due };
  return { kind: 'checkOut' };
}

/** The desk's key for a stay (matches the balances endpoint). */
export function stayKey(e: CalendarEvent): string {
  return (e.reservationId ?? e.checkInId ?? e.id) as string;
}

/** Mornings are for check-outs: open on them before noon while anyone is still to leave. */
export function defaultMode(now: number, openDepartures: number): 'in' | 'out' {
  return now < 12 * 60 && openDepartures > 0 ? 'out' : 'in';
}

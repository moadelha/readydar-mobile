import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { storeSafeMessage } from './store-rules';
import { clearHomeCache } from './home-cache';
import { clearDeskCache } from './desk-cache';
import { clearPlanCache } from './plan-cache';

const API_URL =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string) ??
  'http://localhost:4000/api/v1';

/** Base URL of the web app — used to build the guest-facing online check-in link and the Terms & Conditions link. */
export const WEB_URL =
  process.env.EXPO_PUBLIC_WEB_URL ??
  (Constants.expoConfig?.extra?.webUrl as string) ??
  'http://localhost:3000';

/**
 * The host-only PDF export for one guest check-in — full details plus
 * every guest's uploaded ID photo, laid out for printing/filing. Requires
 * a bearer token (see `downloadAndShare` in `src/lib/files.ts`), so this
 * just builds the URL rather than fetching it directly.
 */
export function checkInPdfUrl(checkInId: string) {
  return `${API_URL}/checkins/${checkInId}/pdf`;
}

/**
 * The host-only PDF export of a guest's *signed rental contract* — the
 * contract text as it read at signing time, plus the drawn signature.
 * Only ever resolves to something real once the guest has actually signed
 * one during online check-in (see GuestCheckIn.contract on the backend) —
 * callers should only surface a download action when `GuestCheckIn.contract`
 * is present. Same auth-header pattern as `checkInPdfUrl` above.
 */
export function contractPdfUrl(checkInId: string) {
  return `${API_URL}/checkins/${checkInId}/contract-pdf`;
}

/**
 * The host-only PDF export of a cleaning report — every photo grouped by
 * area, with timestamps/GPS and the QR verification code. Same auth-header
 * pattern as checkInPdfUrl above.
 */
export function cleaningReportPdfUrl(reportId: string) {
  return `${API_URL}/cleaning-reports/${reportId}/pdf`;
}

/** The public, no-login page anyone with the report's QR code or link can open to confirm it's authentic — mirrors CleaningReportsService#verificationUrlFor on the backend. */
export function resolveCleaningReportVerificationUrl(verificationCode: string) {
  return `${WEB_URL}/verify/cleaning-report/${verificationCode}`;
}

const SESSION_KEY = 'darclean_session';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The API's own error code when it sends one ("NO_SHIFT", "SIGNUPS_CLOSED"…). */
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type HostAccessRole = 'OWNER' | 'MANAGER' | 'STAFF';

/** Mirrors the backend's HostTeamPermission enum — what a STAFF co-host has been granted. */
export type HostTeamPermission = 'REPORTS' | 'CALENDAR' | 'CHECKINS' | 'EXPENSES' | 'CLEANING_REPORTS' | 'MESSAGES' | 'REVIEWS' | 'INVOICES' | 'CASH_DESK' | 'ACTIVITIES';

export interface AuthUser {
  id: string;
  email: string;
  role: 'HOST' | 'CLEANER' | 'ADMIN' | 'SUPPORT';
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  preferredLanguage?: 'EN' | 'FR' | 'AR';
  /** Only meaningful for role === 'HOST' — null means no host-business standing at all. */
  hostRole?: HostAccessRole | null;
  /**
   * What a STAFF co-host was granted. Always sent by the API at login and
   * refresh; ignored for OWNER/MANAGER, who have everything implicitly.
   * See useHostAccess() in lib/access.ts — nothing should read this raw.
   */
  hostPermissions?: HostTeamPermission[];
}

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

// --- Secure session storage -------------------------------------------------

/** Signing in gives a session, or says what's missing first. */
export type LoginAnswer =
  | StoredSession
  | { requiresEmailVerification: true }
  /** Admin accounts: they use the website. */
  | { requiresTwoFactor: true }
  | { requiresTwoFactorSetup: true };

/**
 * The session as last read or saved. The iPhone's keychain can't be read or
 * written while the phone is locked: a refresh at that moment used to find
 * "no session" and sign the host out.
 */
let heldSession: StoredSession | null = null;
/** Saving it failed (locked phone): tried again when the app comes back, see saveHeldSession. */
let unsaved = false;

export async function readStoredSession(): Promise<StoredSession | null> {
  if (heldSession) return heldSession;
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Partial<StoredSession> | null;
    // Sign-up used to save the API's "confirm your email" answer here as if
    // it were a session, and the app then crashed on every start (on iPhone
    // even after reinstalling: the keychain outlives the app). Anything
    // without a user and tokens isn't a session — drop it, start signed out.
    if (!stored?.accessToken || !stored.refreshToken || !stored.user?.id) {
      await SecureStore.deleteItemAsync(SESSION_KEY);
      return null;
    }
    noteToken(stored.accessToken, false);
    heldSession = stored as StoredSession;
    return heldSession;
  } catch {
    return null;
  }
}

export async function writeStoredSession(session: StoredSession) {
  noteToken(session.accessToken, true);
  heldSession = session;
  try {
    await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
    unsaved = false;
  } catch {
    // Kept in memory: the server has already replaced the old refresh token.
    unsaved = true;
  }
}

/** Saves a session that couldn't be written while the phone was locked. */
export async function saveHeldSession() {
  if (unsaved && heldSession) await writeStoredSession(heldSession);
}

export async function clearStoredSession() {
  latestToken = null;
  heldSession = null;
  unsaved = false;
  await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => {});
  await clearHomeCache();
  await clearDeskCache();
  await clearPlanCache();
}

// --- Access token freshness ----------------------------------------------------

/**
 * The newest access token this app holds. `receivedAt` is when it arrived
 * (null when it was read back from storage). Screens keep the token they were
 * mounted with; requests swap in this one, so a refresh doesn't have to
 * reload every screen to hand out the new token.
 */
let latestToken: { token: string; receivedAt: number | null } | null = null;

function noteToken(token: string, fresh: boolean) {
  if (latestToken?.token === token) return;
  latestToken = { token, receivedAt: fresh ? Date.now() : null };
}

function tokenTimes(token: string): { iat: number | null; exp: number } | null {
  try {
    const part = token.split('.')[1];
    if (!part || typeof atob !== 'function') return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    if (typeof payload.exp !== 'number') return null;
    return { iat: typeof payload.iat === 'number' ? payload.iat : null, exp: payload.exp };
  } catch {
    return null;
  }
}

/**
 * Under a minute left? Counted from when the token arrived when we know it
 * (a phone clock that's off would otherwise refresh on every request), else
 * by the phone's clock — at most once, since the refreshed token's arrival
 * is known.
 */
function tokenExpiresSoon(token: string): boolean {
  const times = tokenTimes(token);
  if (!times) return false;
  const MARGIN_S = 60;
  if (latestToken?.token === token && latestToken.receivedAt !== null && times.iat !== null) {
    return Date.now() > latestToken.receivedAt + (times.exp - times.iat - MARGIN_S) * 1000;
  }
  return Date.now() / 1000 > times.exp - MARGIN_S;
}

/**
 * The token to send: the newest one held, refreshed first if it's about to
 * expire. Asking before the API says no saves a rejected round trip for
 * every call a screen makes when the app opens after 15 minutes.
 */
export async function freshToken(token: string): Promise<string> {
  const current = latestToken?.token ?? token;
  if (!tokenExpiresSoon(current)) return current;
  const refreshed = await refreshAccessToken();
  // Couldn't refresh: send what we have; a 401 still takes the old path.
  return refreshed.token ?? current;
}

// --- Requests that can't hang ----------------------------------------------------

/** A phone that moved from Wi-Fi to a dead signal can leave a request open for minutes. */
const READ_TIMEOUT_MS = 25_000;
/** Longer: saving can wait on Airbnb or Booking.com. */
const WRITE_TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 180_000;

/** fetch, given up after `ms`. Fails like "no network" does, so screens show their own message. */
async function fetchWithin(ms: number, url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) throw new RequestTimeout();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

class RequestTimeout extends TypeError {
  constructor() {
    super('Network request timed out');
  }
}

/** The server is being restarted (an update going live), not refusing. */
const RESTARTING = [502, 503, 504];
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A read is tried once more when the connection drops (the first request
 * after the phone wakes often does) or the server is restarting. Never a
 * save: the first one may have gone through.
 */
async function send(url: string, init: RequestInit): Promise<Response> {
  if (init.method !== 'GET') return fetchWithin(WRITE_TIMEOUT_MS, url, init);
  try {
    const res = await fetchWithin(READ_TIMEOUT_MS, url, init);
    if (!RESTARTING.includes(res.status)) return res;
    await wait(1500);
  } catch (err) {
    if (err instanceof RequestTimeout) throw err;
    await wait(500);
  }
  return fetchWithin(READ_TIMEOUT_MS, url, init);
}

// --- Silent token refresh ----------------------------------------------------

/** `rejected`: the API said the refresh token is no good, so the session is over. Neither: it couldn't be asked. */
type RefreshResult = { token: string | null; rejected: boolean };
let refreshInFlight: Promise<RefreshResult> | null = null;
let onForceLogout: (() => void) | null = null;
let onSessionRefreshed: ((session: StoredSession) => void) | null = null;

/** Called once by AuthProvider so the API layer can trigger a clean logout. */
export function registerForceLogoutHandler(handler: () => void) {
  onForceLogout = handler;
}

/**
 * Called once by AuthProvider so a *silent*, 401-triggered refresh (below)
 * can push the rotated token pair into React state, not just SecureStore.
 *
 * Without this, every screen keeps reading the stale `session.accessToken`
 * it was mounted with — `request()` still recovers on that screen's own
 * next 401 (it always re-reads SecureStore fresh), but every other
 * concurrent or subsequent call made with the stale token pays for its own
 * redundant 401-then-refresh round trip, and a `Promise.all` of several
 * such calls (property/checkins/status-overview firing together — see the
 * property page's `load()`) can race the backend's refresh-token rotation:
 * more than one of them reads the *same* now-stale refresh token before
 * either has written the rotated one back, so only the first actually
 * succeeds and the rest fail outright instead of quietly retrying. That
 * race is what made changing a property's status back to "Ready" seem to
 * randomly error — the status write itself succeeded; the reload right
 * after it was the one that lost the race.
 */
export function registerSessionRefreshHandler(handler: (session: StoredSession) => void) {
  onSessionRefreshed = handler;
}

async function refreshAccessToken(): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    const stored = await readStoredSession();
    if (!stored?.refreshToken) return { token: null, rejected: true };

    try {
      const res = await fetchWithin(READ_TIMEOUT_MS, `${API_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: stored.refreshToken }),
      });
      // Only a 4xx about the token itself ends the session. A 5xx (an API
      // restart while deploying) or a 429 used to sign the host out.
      if (!res.ok) return { token: null, rejected: [400, 401, 403].includes(res.status) };

      const data = await res.json();
      // Signed out (or someone else signed in) while this was on its way: don't bring it back.
      if (heldSession?.refreshToken !== stored.refreshToken) return { token: null, rejected: false };
      const next: StoredSession = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        user: data.user,
      };
      await writeStoredSession(next);
      onSessionRefreshed?.(next);
      return { token: next.accessToken, rejected: false };
    } catch {
      return { token: null, rejected: false };
    }
  })();

  const result = await refreshInFlight;
  refreshInFlight = null;
  return result;
}

// --- Core request helpers ----------------------------------------------------

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string | null;
}

async function request<T>(path: string, options: RequestOptions = {}, isRetry = false): Promise<T> {
  if (options.token && !isRetry && !path.startsWith('/auth/')) {
    options = { ...options, token: await freshToken(options.token) };
  }
  const res = await send(`${API_URL}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && options.token && !isRetry && !path.startsWith('/auth/')) {
    const refreshed = await refreshAccessToken();
    if (refreshed.token) {
      return request<T>(path, { ...options, token: refreshed.token }, true);
    }
    // Couldn't ask (API restarting, no network): stay signed in. Not an
    // ApiError, so screens show their own "couldn't load" line.
    if (!refreshed.rejected) throw new TypeError('Network request failed');
    await clearStoredSession();
    onForceLogout?.();
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const message = data?.message ?? res.statusText ?? 'Something went wrong';
    const code = typeof data?.code === 'string' ? data.code : undefined;
    throw new ApiError(res.status, storeSafeMessage(Array.isArray(message) ? message.join(', ') : message, code), code);
  }

  return data as T;
}

/** A file picked via expo-image-picker, ready to attach to a multipart request. */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}

async function requestForm<T>(
  path: string,
  fields: Record<string, string>,
  files: Record<string, PickedFile>,
  options: { method?: 'POST' | 'PATCH'; token?: string | null } = {},
  isRetry = false,
): Promise<T> {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  for (const [key, file] of Object.entries(files)) {
    // React Native's fetch/FormData accepts this shape directly.
    formData.append(key, { uri: file.uri, name: file.name, type: file.type } as any);
  }
  if (options.token && !isRetry) options = { ...options, token: await freshToken(options.token) };

  const res = await fetchWithin(UPLOAD_TIMEOUT_MS, `${API_URL}${path}`, {
    method: options.method ?? 'POST',
    headers: {
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: formData,
  });

  if (res.status === 401 && options.token && !isRetry) {
    const refreshed = await refreshAccessToken();
    if (refreshed.token) {
      return requestForm<T>(path, fields, files, { ...options, token: refreshed.token }, true);
    }
    // Couldn't ask (API restarting, no network): stay signed in. Not an
    // ApiError, so screens show their own "couldn't load" line.
    if (!refreshed.rejected) throw new TypeError('Network request failed');
    await clearStoredSession();
    onForceLogout?.();
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : null;

  if (!res.ok) {
    const message = data?.message ?? res.statusText ?? 'Something went wrong';
    const code = typeof data?.code === 'string' ? data.code : undefined;
    throw new ApiError(res.status, storeSafeMessage(Array.isArray(message) ? message.join(', ') : message, code), code);
  }

  return data as T;
}

export function resolveUploadUrl(path: string) {
  // Uploaded photos (door photos, job before/after photos, guest ID
  // photos) are stored on Cloudinary/S3 now and already come back as full
  // `https://...` URLs — pass those through untouched, except for scheme:
  // property cover photos synced from Hospitable/Airbnb store whatever
  // scheme Airbnb's own API happens to hand back, and unlike a browser
  // (which loads plain http:// images without complaint), both iOS's App
  // Transport Security and Android's default network security config
  // silently refuse to load a plain http:// image in a native app — the
  // request never even leaves the device, so it fails with no visible
  // error. Upgrading to https:// here is safe (every host this app talks
  // to serves the same asset over both) and doesn't touch already-https
  // URLs or relative paths.
  if (/^http:\/\//i.test(path)) return path.replace(/^http:\/\//i, 'https://');
  if (/^https:\/\//i.test(path)) return path;
  // A protocol-relative URL (`//images.muscache.com/...`) is valid in a
  // browser, which fills in the current page's scheme — there is no such
  // context here, so left alone it gets misread as a relative path below
  // and mangled into `${apiOrigin}//images.muscache.com/...`, a
  // nonsensical address on our own API host.
  if (/^\/\//.test(path)) return `https:${path}`;
  const apiOrigin = API_URL.replace(/\/api\/v1\/?$/, '');
  return `${apiOrigin}${path}`;
}

/**
 * Options for a larger image than a list thumbnail — the property page's
 * cover photo being the only current caller. Defaults reproduce the
 * original thumbnail behaviour exactly, so existing call sites are
 * unaffected.
 */
export interface ThumbnailOptions {
  /**
   * Target height in real device pixels. Only meaningful with a cropping
   * mode; `limit` ignores it and scales by width alone.
   */
  height?: number;
  /**
   * `limit` (default) — scale down to fit the width, never up, keep the
   * whole image. Right for a thumbnail whose container crops it anyway.
   *
   * `lfill` — crop to exactly width×height, but **never upscale** past the
   * original. Right for a fixed-size hero: the server delivers precisely
   * the pixels the view needs instead of a wider image the device has to
   * downscale itself, which is what makes a large photo look soft.
   * Deliberately `lfill` rather than `fill`: plain `fill` happily upscales
   * a small original server-side, so you download a bigger file that is
   * no sharper.
   */
  crop?: 'limit' | 'lfill';
  /** Cloudinary quality. `auto` (default) is fine for thumbnails; `auto:good` is worth it on a hero. */
  quality?: string;
}

/**
 * A resized/optimized version of a photo URL, for use at a known display
 * size. Photo grids (property door photos, job before/after photos, guest
 * ID photos) were rendering `resolveUploadUrl()`'s full original — often
 * several MB straight from a phone camera — at ~64-84 logical px, which is
 * a real, avoidable source of slowness on any screen with more than a
 * couple of photos. Use `resolveUploadUrl` (full resolution) for the
 * full-screen photo viewer.
 *
 * **`width` is in real device pixels, not logical points.** A 170pt-tall
 * hero on a 3x phone needs ~1030px of image; asking for 340 and letting
 * the device stretch it is exactly how a big photo ends up looking worse
 * than a small one.
 *
 * Two different hosts turn up here, and they're handled separately:
 * - **Cloudinary** (anything a host uploaded) — a transformation segment is
 *   spliced into the delivery URL.
 * - **Airbnb/muscache** (a cover photo imported by the Hospitable sync,
 *   which stores Airbnb's own CDN URL verbatim rather than re-uploading —
 *   see HospitablePropertySyncService#syncCoverPhoto). Cloudinary
 *   transformations mean nothing there. An arbitrary `im_w` pixel width
 *   doesn't either — confirmed against the live CDN, it isn't silently
 *   ignored, it 404s the whole request even on a URL that 200s fine
 *   without it, which was the actual cause of the cover photo going
 *   missing on mobile (web never appended it). What this CDN *does* honour
 *   is `aki_policy`, a small set of **named** size presets rather than a
 *   pixel value — also confirmed live: `x_small`/`small`/`medium`/`large`/
 *   `x_large` all 200, each visibly bigger than the last (2.6KB up to
 *   95KB on the same photo), while made-up combinations 404. Hospitable's
 *   own URL already carries one (typically `x_small`, chosen for Airbnb's
 *   own thumbnail use), which is why passing the URL through untouched
 *   fixed the blank photo but left it looking soft at hero size — swap
 *   that preset for one sized to how the photo is actually being drawn
 *   instead of leaving Hospitable's small default in place.
 *
 * Anything else (a leftover local-disk path) is returned untouched.
 */
export function resolveThumbnailUrl(path: string, width = 200, opts: ThumbnailOptions = {}) {
  const url = resolveUploadUrl(path);

  const marker = '/image/upload/';
  const idx = url.indexOf(marker);
  if (idx !== -1) {
    const { height, crop = 'limit', quality = 'auto' } = opts;
    const transform = [`w_${Math.round(width)}`];
    if (height && crop !== 'limit') transform.push(`h_${Math.round(height)}`);
    transform.push(`c_${crop}`, `q_${quality}`, 'f_auto');
    const insertAt = idx + marker.length;
    return `${url.slice(0, insertAt)}${transform.join(',')}/${url.slice(insertAt)}`;
  }

  if (url.includes('muscache.com')) {
    // Only these five are real (see the doc comment above) — picking the
    // smallest one that comfortably covers the requested width, rather
    // than always reaching for x_large, keeps a 64px list thumbnail from
    // downloading a 95KB image it'll throw most of away.
    const policy =
      width <= 240 ? 'small' : width <= 720 ? 'medium' : width <= 1080 ? 'large' : 'x_large';
    return /[?&]aki_policy=/.test(url)
      ? url.replace(/([?&]aki_policy=)[^&]*/, `$1${policy}`)
      : `${url}${url.includes('?') ? '&' : '?'}aki_policy=${policy}`;
  }

  return url;
}

/**
 * A property's cover photo at thumbnail size, or `null` when it has none.
 *
 * Every host-facing property endpoint now returns the most recent
 * `PROPERTY_PHOTO` — `GET /properties/mine`, `/properties/status-overview`
 * and `/properties/:id` alike (the last of which returns *all* photo types,
 * hence the explicit filter rather than just taking `photos[0]`). Most of
 * these photos are Hospitable's own hosted Airbnb image URLs, which pass
 * through `resolveThumbnailUrl` untouched; a photo the host uploaded by hand
 * goes through Cloudinary and does get resized.
 *
 * Kept here next to the other URL resolvers so no screen re-derives "which
 * photo is the cover" for itself.
 */
export function propertyCoverUrl(
  property: { photos?: PropertyPhoto[] | null } | null | undefined,
  width = 130,
  opts?: ThumbnailOptions,
): string | null {
  const cover = property?.photos?.find((p) => p.type === 'PROPERTY_PHOTO');
  return cover ? resolveThumbnailUrl(cover.url, width, opts) : null;
}

/** The guest-facing online check-in form for a given check-in link's token. */
export function resolveCheckInUrl(token: string) {
  return `${WEB_URL}/checkin/${token}`;
}

// --- Domain types --------------------------------------------------------------

export interface City {
  id: string;
  name: string;
  nameFr?: string | null;
  nameAr?: string | null;
  latitude: number;
  longitude: number;
  isActive?: boolean;
}

export interface PropertyPhoto {
  id: string;
  type: 'PROPERTY_PHOTO' | 'DOOR_PHOTO' | 'OTHER' | string;
  url: string;
  createdAt: string;
}

/** PropertyType — matches the backend's Prisma enum. */
export type PropertyType = 'APARTMENT' | 'VILLA' | 'RIAD' | 'STUDIO' | 'HOUSE' | 'OTHER';

/** OFF: manual, host does everything by hand. MANUAL_CONFIRM: system prepares, host reviews/sends. AUTO: sent immediately. */
export type AutomationMode = 'OFF' | 'MANUAL_CONFIRM' | 'AUTO';

export type CleaningContactType = 'EXTERNAL' | 'COMPANY_ACCOUNT';

/** A host's cleaning crew contact — their own staff (EXTERNAL) or an enrolled ReadyDar cleaner company account. */
export interface CleaningContact {
  id: string;
  name: string;
  whatsappNumber: string;
  type: CleaningContactType;
  messageTemplate?: string | null;
  cleanerProfileId?: string | null;
  cleanerProfile?: { user?: { firstName: string; lastName: string } | null } | null;
  createdAt?: string;
}

export type CleaningReportStatus = 'IN_PROGRESS' | 'COMPLETED';

/** One photo captured during a cleaning-report walkthrough. `capturedAt` is the device's own clock at the moment of the shot; `receivedAt` is this server's clock at upload, which is what the PDF's authenticity statement actually relies on. `url` is a signed, directly-fetchable S3 URL — only present on the detail endpoint (CleaningReportsService#getDetail resolves it fresh on every call), never on the upload response. */
export interface CleaningReportPhoto {
  id: string;
  section: string;
  url?: string;
  /** A ~600px preview copy for grid tiles (signed URL, like `url`). Null until the server has made one — fall back to `url`. */
  thumbUrl?: string | null;
  capturedAt: string;
  receivedAt: string;
  latitude: number;
  longitude: number;
  locationAccuracyM?: number | null;
}

/** A camera-verified proof-of-cleaning walkthrough for one property — see property/[id].tsx's "Cleaning reports" action. `_count` and `property` are only present on the list/detail endpoints respectively — see CleaningReportsService#listForProperty vs #getDetail on the backend. */
export interface CleaningReport {
  id: string;
  propertyId: string;
  status: CleaningReportStatus;
  verificationCode: string;
  startedAt: string;
  completedAt?: string | null;
  photos?: CleaningReportPhoto[];
  _count?: { photos: number };
  property?: { id: string; name: string; addressLine: string; city?: { name: string } | null };
}

export interface Property {
  /** Pro: the check-in link goes out by itself in the booking chat (checkInLinkDaysBefore days before arrival, 0 = as soon as booked). */
  checkInLinkAuto?: boolean;
  checkInLinkDaysBefore?: number;
  id: string;
  name: string;
  /** IANA zone the property's day is counted in (hostels' front desk). Africa/Casablanca by default. */
  timezone?: string | null;
  type?: string;
  addressLine: string;
  latitude?: number;
  longitude?: number;
  city: City;
  bedrooms: number;
  bathrooms: number;
  maxGuests: number;
  createdAt?: string;
  nightlyRate?: string | null;
  /** Currency of `nightlyRate` (and the rates calendar); recorded money (stays, expenses) stays in MAD. */
  currency?: string | null;
  manualStatusOverride?: string | null;
  accessInstructions?: string | null;
  cleaningNotes?: string | null;
  wifiInfo?: string | null;
  googleMapsUrl?: string | null;
  gateCode?: string | null;
  apartmentNumber?: string | null;
  floor?: string | null;
  doorAccessCode?: string | null;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  houseRules?: string | null;
  photos?: PropertyPhoto[];
  guestWelcomeMode?: AutomationMode;
  guestWelcomeTemplate?: string | null;
  automationMode?: AutomationMode;
  defaultCleaningContactId?: string | null;
  defaultCleaningContact?: CleaningContact | null;
  defaultServiceType?: string | null;
  /** Set only when this property was imported from an Airbnb listing via Hospitable Connect — see HospitablePropertySyncService on the backend. Name/address/room counts on a synced property are overwritten on every re-sync, so they should be edited on Airbnb, not here. */
  hospitableListingId?: string | null;
  /** Set when the property is connected to Airbnb/Booking.com through ReadyDar: blocks close there within minutes. */
  channexPropertyId?: string | null;
}

/**
 * One Airbnb listing as Hospitable Connect reports it — the raw shape
 * returned by GET /integrations/hospitable/listings, used purely for the
 * "here's what we found on Airbnb" preview panel. The actual Property
 * records come from POST /integrations/hospitable/sync, not from this.
 */
export interface HospitableListing {
  id: string;
  public_name?: string;
  private_name?: string;
  picture?: string;
  address?: { city?: string; street?: string };
}

export type CheckInLanguage = 'EN' | 'FR' | 'AR';
export type CheckInStatus = 'PENDING' | 'SUBMITTED' | 'EXPIRED';

export interface CheckInGuestEntry {
  id: string;
  firstName: string;
  lastName: string;
  nationality: string;
  idType: string;
  idNumber: string;
  idPhotoUrl: string;
  order: number;
}

export interface GuestCheckIn {
  id: string;
  propertyId: string;
  token: string;
  status: CheckInStatus;
  expectedCheckIn: string;
  expectedCheckOut: string;
  guestNameHint?: string | null;
  guestCount: number;
  language: CheckInLanguage;
  guestFirstName?: string | null;
  guestLastName?: string | null;
  guestEmail?: string | null;
  guestPhone?: string | null;
  nationality?: string | null;
  idType?: string | null;
  idNumber?: string | null;
  idPhotoUrl?: string | null;
  guests?: CheckInGuestEntry[];
  /** The guest asked to arrive before the property's standard check-in time (or the host flagged it for them). */
  earlyCheckInRequested?: boolean;
  /** The guest asked to leave after the standard checkout time. */
  lateCheckOutRequested?: boolean;
  /** Free text attached to either timing request — "flight lands 11am", etc. */
  timingRequestNote?: string | null;
  /** The time the guest asked for, "HH:mm" in the property's local time (null = none). */
  earlyCheckInTime?: string | null;
  lateCheckOutTime?: string | null;
  submittedAt?: string | null;
  /** Set when the link was posted automatically in the Airbnb/Booking.com chat (Pro). */
  checkInLinkSentAt?: string | null;
  checkInLinkSendError?: string | null;
  /** Automatic sends tried so far; the server stops at 144 (a day of retries) or when the stay has no channel chat. */
  checkInLinkAttempts?: number;
  /** The day-before reminder posted in the same chat (Pro), when the guest still hadn't filled it in. */
  checkInReminderSentAt?: string | null;
  expiresAt?: string | null;
  nightlyRate?: string | null;
  createdAt: string;
  /** Set when this check-in link was auto-created from a synced Airbnb/Booking.com reservation (Hospitable Connect or iCal) rather than by the host — see HospitableReservationSyncService#createCheckInLink on the backend. */
  externalReservationId?: string | null;
  welcomeNotifiedAt?: string | null;
  welcomeWaLink?: string | null;
  welcomeWhatsappSent?: boolean;
  welcomeMessageText?: string | null;
  /** Present only when the guest signed the rental contract as part of this check-in (host turned contract signing on — see api.properties.getContract). Use contractPdfUrl(id) to download it once this is set. */
  contract?: { signedAt: string } | null;
}

export interface CreateCheckInLinkPayload {
  expectedCheckIn: string;
  expectedCheckOut: string;
  guestNameHint?: string;
  guestCount?: number;
  language?: CheckInLanguage;
  nightlyRate?: number;
}

/** PATCH /properties/:id/details */
export type PropertyDetailsPayload = Partial<
  Record<'checkInTime' | 'checkOutTime' | 'googleMapsUrl' | 'apartmentNumber' | 'floor' | 'gateCode' | 'doorAccessCode' | 'accessInstructions' | 'wifiInfo' | 'houseRules', string>
>;

/** A submitted online check-in awaiting (or ready for) its WhatsApp welcome/access-info message. */
export interface PendingWelcomeItem {
  id: string;
  expectedCheckIn: string;
  expectedCheckOut: string;
  guestFirstName?: string | null;
  guestLastName?: string | null;
  guestNameHint?: string | null;
  guestPhone?: string | null;
  welcomeWaLink?: string | null;
  welcomeMessageText?: string | null;
  property: Property;
}

export interface PendingWelcomeMessages {
  needsConfirmation: PendingWelcomeItem[];
  readyToSend: PendingWelcomeItem[];
}

/**
 * A single check-in, as returned by `checkins.listAll` — every guest
 * check-in across all of the host's properties (60 days back to any time
 * ahead), with just enough of the parent property attached to group and
 * show a cover photo without a second round-trip. Mirrors the web app's
 * `AllCheckIn` type (`apps/web/src/lib/api.ts`) that powers the Check-ins
 * page this screen is modeled on.
 */
/** An AI-suggested answer to the guest's latest message (the reply assistant). */
export interface ReplyDraft {
  reply: string;
  /** Something the AI couldn't know and the host should check before sending. */
  needsHost: string | null;
  forMessageId: string;
  at: string;
  /** Automatic replies: when it goes to the guest by itself, unless stopped. */
  sendAt?: string | null;
}

export type AllCheckIn = GuestCheckIn & {
  property: { id: string; name: string; photoUrl: string | null };
};

/**
 * A still-actionable check-in link, as returned by `checkins.listPendingForHost`
 * (`GET /checkins/pending`). Deliberately narrower than `AllCheckIn`: the
 * backend only returns rows that are still `PENDING` **and** not past their
 * `expiresAt`, soonest expected check-in first, capped at 100.
 *
 * That server-side expiry filter is the whole point of using this endpoint
 * over `listAll` for the Home screen. Nothing ever flips a row's status from
 * PENDING to EXPIRED (expiry is only enforced at submission time), so every
 * link ever auto-created for a synced reservation — including the years of
 * past stays a pre-fix Hospitable backfill imported — sits at PENDING
 * forever. `listAll` would hand all of that to the Home screen to filter
 * client-side; this endpoint never sends it in the first place.
 */
export interface PendingCheckIn {
  id: string;
  propertyId: string;
  token: string;
  status: CheckInStatus;
  expectedCheckIn: string;
  expectedCheckOut: string;
  guestNameHint?: string | null;
  guestCount: number;
  expiresAt?: string | null;
  externalReservationId?: string | null;
  earlyCheckInRequested?: boolean;
  lateCheckOutRequested?: boolean;
  timingRequestNote?: string | null;
  /** The time the guest asked for, "HH:mm" in the property's local time (null = none). */
  earlyCheckInTime?: string | null;
  lateCheckOutTime?: string | null;
  /** Backfilled from Hospitable/Airbnb's own reservation data as soon as a booking syncs — present even before the guest has filled in the online check-in form. See HospitableReservationSyncService. */
  guestPhone?: string | null;
  /** Set when the link was posted automatically in the Airbnb/Booking.com chat (Pro). */
  checkInLinkSentAt?: string | null;
  /** Why the channel refused that automatic message, if it did. */
  checkInLinkSendError?: string | null;
  /** Automatic sends tried so far; the server stops at 144 (a day of retries) or when the stay has no channel chat. */
  checkInLinkAttempts?: number;
  /** The day-before reminder posted in the same chat (Pro), when the guest still hadn't filled it in. */
  checkInReminderSentAt?: string | null;
  property: { id: string; name: string };
}

/** One stay from GET /turnovers/tomorrow — only the fields the app reads. */
export interface TomorrowReminderItem {
  id: string;
  propertyId: string;
  property: { defaultCleaningContact: { id: string; name: string; whatsappNumber: string } | null };
}

export interface TomorrowReminders {
  guestCheckIns: TomorrowReminderItem[];
  externalReservations: TomorrowReminderItem[];
}

export interface WhatsappSendResult {
  /** True only if actually delivered via the WhatsApp Cloud API — otherwise the client must open `waLink`. */
  sent: boolean;
  waLink: string;
}

/**
 * A pending cleaning-crew turnover alert — either a guest check-in (has
 * `expectedCheckOut`/`guestFirstName`) or an iCal-synced Airbnb/Booking.com
 * reservation (has `checkOut`/`source` instead). Both shapes are flattened
 * into this one type since the UI treats them the same way.
 */
export interface PendingTurnoverItem {
  id: string;
  guestFirstName?: string | null;
  guestLastName?: string | null;
  expectedCheckOut?: string | null;
  checkOut?: string | null;
  source?: 'AIRBNB' | 'BOOKING_COM' | null;
  turnoverWaLink?: string | null;
  property: Property;
}

export interface PendingTurnovers {
  needsConfirmation: { guestCheckIns: PendingTurnoverItem[]; externalReservations: PendingTurnoverItem[] };
  readyToSend: { guestCheckIns: PendingTurnoverItem[]; externalReservations: PendingTurnoverItem[] };
}

export type ExpenseCategory =
  | 'ELECTRICITY'
  | 'WATER'
  | 'CLEANING_PRODUCTS'
  | 'CLEANING_SERVICE'
  | 'MAINTENANCE'
  | 'OTHER';

export interface Expense {
  id: string;
  category: ExpenseCategory;
  amount: string;
  date: string;
  note?: string | null;
  propertyId?: string | null;
  property?: Property | null;
  isAutoGenerated: boolean;
  bookingId?: string | null;
  createdAt: string;
}

export interface CreateExpensePayload {
  category: ExpenseCategory;
  amount: number;
  date: string;
  propertyId: string | null;
  note?: string;
}

export interface PropertyStatusItem {
  property: Property;
  status: 'OCCUPIED' | 'READY' | 'NEEDS_CLEANING' | 'IN_PROGRESS';
  activeBooking: Booking | null;
  notifiedForCleaning: boolean;
}

/**
 * One entry in the combined calendar feed — GET /properties/calendar.
 * `kind: 'CLEANING'` entries are single-day (date === endDate) and come from
 * `Booking`; `kind: 'GUEST_STAY'` entries span `date` (check-in) to
 * `endDate` (check-out) and come from either a `GuestCheckIn` (source
 * DIRECT — online check-in flow) or a synced `ExternalReservation`
 * (source AIRBNB / BOOKING_COM, via iCal).
 */
export type ChannelRequestKind = 'RESERVATION_REQUEST' | 'INQUIRY' | 'ALTERATION_REQUEST';
export type ChannelRequestStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'PREAPPROVED' | 'OFFER_SENT' | 'ANSWERED_ELSEWHERE' | 'EXPIRED';
export type DeclineReason = 'dates_not_available' | 'not_a_good_fit' | 'waiting_for_better_reservation' | 'not_comfortable';
export type ChannelRequestAnswer =
  | { action: 'accept' }
  | { action: 'decline'; reason: DeclineReason; messageToGuest?: string }
  | { action: 'preapprove' }
  | { action: 'special_offer'; totalPrice: number };

/** An Airbnb request waiting for the host — mirrors the server's ChannelRequestsService view. */
export interface ChannelRequest {
  id: string;
  kind: ChannelRequestKind;
  status: ChannelRequestStatus;
  guestName: string | null;
  checkIn: string | null;
  checkOut: string | null;
  guests: number | null;
  /** The host's payout, not the guest's total. */
  amount: number | null;
  currency: string | null;
  expiresAt: string | null;
  receivedAt: string;
  property: { id: string; name: string };
  /** The guest conversation in ReadyDar, when there is one. */
  threadId: string | null;
  /** What can still be answered (empty once answered). */
  answers: ChannelRequestAnswer['action'][];
}

export interface CalendarEvent {
  id: string;
  kind: 'CLEANING' | 'GUEST_STAY';
  propertyId: string;
  propertyName: string;
  /** Guest name / "Guest stay" for stays, the service name for cleanings. */
  title: string;
  date: string;
  endDate: string;
  /** BookingStatus for CLEANING, CheckInStatus ('PENDING'|'SUBMITTED'|'EXPIRED') for a DIRECT stay, else 'CONFIRMED'. */
  status: string;
  bookingId?: string;
  /**
   * Where a guest stay came from. `MANUAL` covers both a host's own
   * "offline booking" (a guest taken outside Airbnb/Booking.com) and a
   * manually blocked date range — `isBlocked` is what separates those two,
   * not the source. Absent entirely on CLEANING events.
   */
  source?: 'DIRECT' | 'AIRBNB' | 'BOOKING_COM' | 'MANUAL';
  checkInId?: string;
  guestCount?: number;
  reservationId?: string;
  /** CLEANING only — the job's real scheduled start ("14:00"), when one was set. */
  scheduledTime?: string | null;
  /** CLEANING only — the service's estimated duration, for showing an honest end time rather than inventing one. */
  estMinutes?: number | null;
  /** GUEST_STAY only — per-night rate (real payout figure for a Hospitable-synced stay, otherwise the property's default). */
  nightlyRate?: string | number | null;
  /** Channel bookings: what the channel sent for the whole booking. */
  price?: BookingPrice | null;
  /** GUEST_STAY only — free-text note the host attached to a manual reservation/block. */
  note?: string | null;
  /** True for a night the host blocked on Airbnb/Booking.com themselves — not a real guest stay. Render distinctly from an actual reservation. */
  isBlocked?: boolean;
  /** The check-in link auto-created for a synced reservation, if any — lets the calendar offer "share check-in link" without a second lookup. */
  checkInToken?: string | null;
  checkInStatus?: string | null;
  /** GUEST_STAY only — whether this stay's guest asked for an earlier-than-standard check-in or a later-than-standard checkout, plus any free-text note about timing. Used on Home's tomorrow's-checkouts card. */
  earlyCheckInRequested?: boolean;
  lateCheckOutRequested?: boolean;
  timingRequestNote?: string | null;
  /** The time the guest asked for, "HH:mm" in the property's local time (null = none). */
  earlyCheckInTime?: string | null;
  lateCheckOutTime?: string | null;
  /** Hostels: the room type this stay takes (one room or dorm bed per row). */
  roomTypeName?: string | null;
  roomTypeId?: string | null;
  roomTypeKind?: 'PRIVATE' | 'DORM' | null;
  /** Hostels: the room / bed names this stay sleeps in, in order. */
  roomUnits?: string[];
  /** Hostels: shared by the rows (one per room/bed) of one multi-room booking — see collapseRoomGroups. */
  groupKey?: string | null;
  /** Set on a collapsed booking (src/lib/hostel.ts), not by the API: how many rooms/beds it holds. */
  groupSize?: number;
  /** Set on a collapsed booking, not by the API: how many of its rooms/beds have none placed yet. */
  unplacedUnits?: number;
  /** Front desk: when the guest was marked arrived / gone (null = not yet). */
  checkedInAt?: string | null;
  checkedOutAt?: string | null;
  /** Channel bookings: the arrival time the guest gave ("14:00", "14:00 - 15:00"), as sent. */
  arrivalTime?: string | null;
  /** Registered at the desk as a walk-in. */
  walkIn?: boolean;
  /** Channel name for bookings that came through the channel manager ("Hostelworld"…). */
  channelName?: string | null;
  /** A channel stay whose guest stays on: the direct booking with the extra nights, and the day they really leave. */
  extendedBy?: string | null;
  extendedTo?: string | null;
  /** That direct booking: the channel stay it follows. */
  extensionOf?: string | null;
}

export type HousekeepingStatus = 'CLEAN' | 'DIRTY' | 'INSPECTED' | 'OUT_OF_ORDER';

/** GET /housekeeping — hostels: every room / bed, its status, and what happens in it today. */
export interface HousekeepingBoard {
  /** The server's today (YYYY-MM-DD), in the property's zone. */
  today: string;
  properties: {
    propertyId: string;
    propertyName: string;
    roomTypes: { id: string; name: string; kind: 'PRIVATE' | 'DORM' }[];
    units: HousekeepingUnit[];
    counts: Record<HousekeepingStatus, number>;
  }[];
}

export interface HousekeepingUnit {
  id: string;
  name: string;
  roomTypeId: string;
  status: HousekeepingStatus;
  /** Who last changed the status, and when. */
  by: string | null;
  at: string | null;
  note: string | null;
  outOfOrderUntil: string | null;
  today: { departure: string | null; departed: boolean; arrival: string | null; arrived: boolean; stayover: boolean };
}

export type StayRef = { reservationId: string } | { checkInId: string };

/** GET /room-units/grid — every room / bed and which stay sleeps in it, night by night. */
export interface RoomGrid {
  units: { id: string; propertyId: string; roomTypeId: string; name: string; sortOrder: number; hkStatus: HousekeepingStatus; outOfOrderUntil: string | null }[];
  /** startDate..endDate (end = the morning they leave), per room / bed. */
  assignments: { id: string; reservationId: string; roomUnitId: string; startDate: string; endDate: string }[];
}

/** GET /room-units/move-quote — moving to another room type: both prices for the moved nights. */
export type MoveQuote =
  | { typeChange: false }
  | { typeChange: true; from: string; fromTypeName: string; toTypeName: string; backToBooked: boolean; nights: number; bookedPerNight: number; newPerNight: number; difference: number; currency: string };

/** GET /insights/:propertyId/auto — automatic pricing: settings and what it changed. */
export interface AutoPricingState {
  enabled: boolean;
  minStays: boolean;
  /** No room types: the limits are for the whole place, and minimum stays can be fixed. */
  wholePlace: boolean;
  limits: { roomTypeId: string | null; name: string | null; price: number | null; min: number | null; max: number | null }[];
  lastRunAt: string | null;
  lastError: string | null;
  prices: { roomTypeId: string | null; roomTypeName: string | null; from: string; to: string; nights: number; basePrice: number; price: number; reasons: { code: string; events?: string[] }[] }[];
  restored?: number;
}

/** Gap nights: free nights between two stays, too few for the minimum stay. */
export type GapMode = 'OFF' | 'ASK' | 'AUTO';
export interface GapItem {
  /** The gap's own first night: what names it, with `to`. `from` is the first one still ahead. */
  start: string;
  from: string;
  to: string;
  nights: number;
  minStay: number;
  /** To confirm, open for booking, left alone, or opening at the next hourly check. */
  status: 'ASK' | 'OPEN' | 'LEFT' | 'SOON';
  /** For all its nights: the host's own price, and as a gap. */
  basePrice: number | null;
  price: number | null;
}
export interface GapPlace {
  propertyId: string;
  name: string;
  currency: string;
  nightlyRate: number | null;
  mode: GapMode;
  percent: number;
  items: GapItem[];
}
type GapState = { gaps: { mode: GapMode; percent: number; items: GapItem[] } | null };

/** One night's price and restrictions (GET /properties/:id/rates). */
export interface RateDay {
  date: string;
  /** Rooms / beds still free that night. */
  available: number;
  rate: number | null;
  minStay: number;
  maxStay: number | null;
  closedToArrival: boolean;
  closedToDeparture: boolean;
  stopSell: boolean;
  overridden: boolean;
}
export interface RatesCalendar {
  currency: string;
  nightlyRate: number | null;
  roomTypeId?: string;
  units?: number;
  days: RateDay[];
}

// ---------------------------------------------------------------- hostels: desk, cash, activities

/** POST /front-desk/walk-in (arrives today) and /front-desk/group (a later day). */
export interface NewStayPayload {
  roomTypeId?: string;
  roomCount?: number;
  nights: number;
  nightlyRate?: number;
  guestName: string;
  guestPhone?: string;
  guestCount: number;
}
export interface NewStayResult {
  reservationId: string;
  checkInId: string;
  token: string;
}

/** One guest registered at the desk (ID photo sent alongside as idPhoto_<i>). */
export interface DeskGuest {
  firstName: string;
  lastName: string;
  nationality: string;
  idType: 'passport' | 'national_id';
  idNumber: string;
}

export type CashMethod = 'CASH' | 'CARD' | 'TRANSFER' | 'OTHER';
export type CashInCategory = 'ROOM' | 'TOURIST_TAX' | 'UPGRADE' | 'DEPOSIT' | 'EXTRA' | 'OTHER_IN';
export type CashOutCategory = 'REFUND' | 'EXPENSE' | 'DROP' | 'OTHER_OUT';

export interface CashShift {
  id: string;
  openedByName: string;
  openedAt: string;
  openingFloat: number;
  cashIn: number;
  cashOut: number;
  expected: number;
  closedAt: string | null;
  closedByName: string | null;
  counted: number | null;
  difference: number | null;
  note: string | null;
}

/** GET /cash-desk/status/:propertyId — amounts in MAD. */
export interface CashStatus {
  today: string;
  dayClosed: boolean;
  todayIn: number;
  todayOut: number;
  shift: CashShift | null;
  lastCount: { counted: number; closedByName: string | null; closedAt: string } | null;
}

/** GET /cash-desk/day/:propertyId — one line of money in or out. */
export interface CashEntry {
  id: string;
  createdAt: string;
  direction: 'IN' | 'OUT';
  method: CashMethod;
  category: string;
  amount: number;
  note: string | null;
  guestName: string | null;
  createdByName: string;
  voidedAt: string | null;
  voidedByName: string | null;
  voidReason: string | null;
  /** This person may still cancel it (own entry or manager, day and shift still open). */
  canCancel?: boolean;
}

/** GET /reports/properties/:id/payouts — amounts in MAD, after channel commission. */
export interface PayoutTotals {
  payout: number;
  bookings: number;
  toCome: { bookings: number; payout: number };
  estimated: number;
  commissionMissing: number;
  notConverted: number;
  noPrice: number;
}
interface PayoutHead {
  propertyId: string;
  propertyName: string;
  year: number;
  /** YYYY-MM-DD at the property. */
  today: string;
  firstYear: number;
  lastYear: number;
}
export type PayoutYear = PayoutHead & PayoutTotals & { months: ({ month: number } & PayoutTotals)[] };
export type PayoutSource = 'AIRBNB' | 'BOOKING_COM' | 'EXPEDIA' | 'OTHER_CHANNEL' | 'DIRECT';
export interface PayoutStay {
  id: string;
  source: PayoutSource;
  channelName: string | null;
  guestName: string | null;
  checkIn: string;
  /** null: Airbnb paid for a booking that's no longer in ReadyDar. */
  checkOut: string | null;
  nights: number | null;
  rooms: number;
  gross: number | null;
  commission: number | null;
  payout: number | null;
  noPrice: boolean;
  paidBy: 'channel' | 'host' | null;
  estimated: boolean;
  commissionMissing: boolean;
  toCome: boolean;
}
export type PayoutMonth = PayoutHead &
  PayoutTotals & {
    month: number;
    channels: { source: PayoutSource; channelName: string | null; bookings: number; gross: number; commission: number; payout: number }[];
    stays: PayoutStay[];
  };

/** A channel booking's price, in its own currency and in MAD. */
export interface BookingPrice {
  /** 'payout': what the host receives; 'total': what the guest pays. */
  kind: 'total' | 'payout';
  /** null: no exchange rate. */
  mad: number | null;
  /** When the booking isn't in MAD. */
  original: { amount: number; currency: string } | null;
}

/** GET /front-desk/balance — what a stay owes at the desk, in MAD. */
export interface StayBalance {
  propertyId: string;
  owed: number;
  paid: number;
  due: number;
  currency: string;
  fromChannel: boolean;
  extras?: { id: string; name: string; date: string; people: number; unitPrice: number; amount: number; left?: number }[];
  /** A channel booking: who collects its money ('ota' = paid online). */
  payment: { status: 'ota' | 'property' | 'unknown'; deposit: number | null; amount?: number | null; original?: BookingPrice['original'] } | null;
  entries: { id: string; direction: 'IN' | 'OUT'; method: CashMethod; amount: number; createdAt: string; createdByName: string; canCancel?: boolean }[];
}

export interface MealNote {
  food: string | null;
  leavesAt: string | null;
  noMeals: boolean;
}
export interface OfferUnit {
  name: string;
  kind: 'PRIVATE' | 'DORM' | null;
  roomTypeName: string | null;
}
/** A stay on a day. before: slept here the night before; tonight: sleeps here that night. */
export interface OfferStay {
  key: string;
  reservationId: string | null;
  checkInId: string | null;
  name: string | null;
  units: OfferUnit[];
  state: 'staying' | 'leaving' | 'arriving' | null;
  before: number;
  tonight: number;
  people: number;
  arrived: boolean;
  note: MealNote | null;
}
/** Breakfast and the like: how many to expect, counted from the bookings. */
export interface OfferExpected {
  morning: boolean;
  total: number;
  staying: number;
  leaving: number;
  arriving: number;
  notCounted: number;
  noMeals: number;
  early: number;
  notArrived: number;
}
export interface HostelOffer {
  id: string;
  name: string;
  description: string | null;
  place: string | null;
  /** EVERYONE: everyone staying (breakfast). SIGNUP: guests are put on a list. */
  audience: 'EVERYONE' | 'SIGNUP';
  days: number[];
  onDate: string | null;
  startTime: string;
  endTime: string | null;
  capacity: number | null;
  /** MAD per person (null = free). */
  price: number | null;
  closesTime: string | null;
  closesDayBefore: boolean;
  inGuide: boolean;
  askFood: boolean;
}
export interface OfferDayItem extends HostelOffer {
  archived: boolean;
  off: { by: string } | null;
  expected: OfferExpected | null;
  going: number;
  waiting: number;
  /** "YYYY-MM-DD HH:mm", the property's time. */
  closesAt: string;
  closed: boolean;
}
/** GET /hostel-offers/day/:propertyId */
export interface OfferDay {
  date: string;
  today: string;
  propertyName: string;
  hasOffers: boolean;
  offers: OfferDayItem[];
  stays: OfferStay[];
}
export interface OfferSignup {
  id: string;
  status: 'GOING' | 'WAITING';
  guestName: string;
  people: number;
  amount: number;
  /** Left to pay (null: free, waiting, or not readable). */
  left: number | null;
  reservationId: string | null;
  checkInId: string | null;
  units: OfferUnit[];
  food: string | null;
  note: string | null;
  /** Their booking is gone, or no longer covers the day. */
  notStaying: boolean;
  by: string;
}
/** GET /hostel-offers/:id/roster */
export interface OfferRoster {
  offer: HostelOffer & { archived: boolean };
  date: string;
  today: string;
  off: { by: string } | null;
  closesAt: string;
  closed: boolean;
  taken: number;
  going: OfferSignup[];
  waiting: OfferSignup[];
  /** Who can still be added. */
  stays: OfferStay[];
}

export interface CreatePropertyPayload {
  type: PropertyType;
  name: string;
  /** A known city, or any other by name (the API adds it). */
  cityId?: string;
  cityName?: string;
  addressLine: string;
  bedrooms: number;
  bathrooms: number;
  maxGuests: number;
  latitude?: number;
  longitude?: number;
  accessInstructions?: string;
  cleaningNotes?: string;
  wifiInfo?: string;
  nightlyRate?: number;
  currency?: string;
  /** ISO 3166-1 alpha-2. */
  country?: string;
  timezone?: string;
  googleMapsUrl?: string;
  gateCode?: string;
  apartmentNumber?: string;
  doorAccessCode?: string;
  checkInTime?: string;
  checkOutTime?: string;
  houseRules?: string;
}

/** ServiceType — matches the backend's Prisma enum. */
export type ServiceType =
  | 'DEEP_CLEANING'
  | 'EXPRESS_CLEANING'
  | 'LAUNDRY'
  | 'LINEN_RENTAL'
  | 'LINEN_MANAGEMENT'
  | 'RESTOCKING'
  | 'PROPERTY_INSPECTION'
  | 'KEY_EXCHANGE'
  | 'ELECTRICIAN'
  | 'PLUMBER'
  | 'PAINTER'
  | 'AC_REPAIR'
  | 'POOL_CLEANING'
  | 'GARDEN_MAINTENANCE';

export interface Service {
  id: string;
  type: ServiceType | string;
  category: 'CLEANING' | 'MAINTENANCE';
  name: string;
  description?: string | null;
  basePrice: string;
  estMinutes: number;
}

export type BookingStatus =
  | 'PENDING_MATCH'
  | 'MATCHED'
  | 'CONFIRMED'
  | 'CLEANER_EN_ROUTE'
  | 'CHECKED_IN'
  | 'IN_PROGRESS'
  | 'AWAITING_APPROVAL'
  | 'COMPLETED'
  | 'DISPUTED'
  | 'CANCELLED';

export interface Booking {
  id: string;
  status: BookingStatus;
  urgency: 'STANDARD' | 'URGENT';
  scheduledDate: string;
  scheduledTime: string;
  specialRequests?: string | null;
  budget?: string | null;
  agreedPrice?: string | null;
  shareAccessDetails?: boolean;
  /** Only present for the assigned cleaner, and only once the host opted in
   * via shareAccessDetails at booking creation — see BookingsService#findOne. */
  hostContact?: { name: string; phone: string | null } | null;
  property: Property;
  service: Service;
  cleaner?: { id: string; averageRating: number; user: { firstName: string; lastName: string } } | null;
  checklist?: { id: string; label: string; isDone: boolean }[];
  photos?: { id: string; type: string; url: string }[];
  review?: { id: string; rating: number; comment?: string | null } | null;
  createdAt: string;
}

export type PlanFeature =
  | 'cleaningReports'
  | 'ttlock'
  | 'inbox'
  | 'aiReplies'
  | 'aiReviewAnalysis'
  | 'priceEditor'
  | 'dynamicPricing'
  | 'ownerPortal'
  | 'channex'
  | 'automation';

/** Mirrors apps/web/src/lib/api.ts's Entitlements (GET /billing/entitlements). Plans v2 fields are optional for older API versions. */
export interface Entitlements {
  planCode: string | null;
  planName: string | null;
  cleaningReportsEnabled: boolean;
  isTrial?: boolean;
  trialEndsAt?: string | null;
  maxProperties?: number | null;
  maxTeamMembers?: number | null;
  teamMembersUsed?: number;
  // Plans v2
  line?: 'LIGHT' | 'PRO';
  propertyLimit?: number | null;
  propertiesUsed?: number;
  extraProperties?: number;
  addons?: ('CLEANING_REPORTS' | 'TTLOCK')[];
  features?: Record<PlanFeature, boolean>;
  /** Hostel/hotel accounts get their own console on the web; RENTALS is everyone else. */
  businessType?: 'RENTALS' | 'HOSTEL';
}

/** A Booking.com/Airbnb guest conversation (through Channex) — mirrors the web app's GuestThread. */
export interface GuestThread {
  id: string;
  /** BOOKING_COM | AIRBNB | EXPEDIA | other */
  provider: string;
  guestName: string | null;
  isClosed: boolean;
  /** Airbnb pre-booking question — no reservation yet. */
  isInquiry: boolean;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  lastMessageSender: 'GUEST' | 'HOST' | 'SYSTEM' | null;
  unreadCount: number;
  property: { id: string; name: string };
  reservation: { id: string; checkIn: string; checkOut: string; reservationCode: string | null } | null;
  /** The last message was an automatic reply (list only). */
  lastMessageByAssistant?: boolean;
}

/** Inbox settings. An older API leaves out what it doesn't know. */
export interface MessagingSettings {
  /** AI can be used right now (set up, within today's limit). */
  aiAvailable: boolean;
  /** AI is set up on the server at all: whether its switches are offered. */
  aiConfigured?: boolean;
  translateAvailable?: boolean;
  /** A reply is prepared as each guest message arrives; the host sends it. */
  replyDrafts?: boolean;
  /** Properties on a channel, and how many answer simple questions by themselves. */
  autoReplyProperties?: { on: number; total: number };
}

/** One property's automatic-replies switch. */
export interface AutoReplyProperty {
  id: string;
  name: string;
  on: boolean;
}

export interface GuestMessage {
  id: string;
  sender: 'GUEST' | 'HOST' | 'SYSTEM';
  body: string | null;
  /** Direct URLs (photos or PDFs) from the channel. */
  attachments: string[];
  sentAt: string;
  /** Team member who replied from ReadyDar, when known. */
  sentByName: string | null;
  /** Sent by itself (automatic replies). */
  sentByAssistant?: boolean;
  /** A translation asked for earlier (Translate button), kept on the server. */
  translation?: MessageTranslation | null;
}

/** A guest message in the host's language. same: the guest already wrote in it. */
export interface MessageTranslation {
  language: 'EN' | 'FR' | 'AR';
  text: string;
  same: boolean;
}

export interface MessageTemplate {
  id: string;
  title: string;
  body: string;
}

/** A guest's review of a stay (Airbnb via Hospitable, or Airbnb/Booking.com via the channel manager) — mirrors the web app's GuestReview. */
export interface GuestReview {
  id: string;
  propertyId: string;
  platform: 'AIRBNB' | 'BOOKING_COM';
  guestName?: string | null;
  /** 1–5 stars. */
  rating?: number | null;
  /** Booking.com reviews carry `{ scale: 10, overall }` — their own 0–10 score. */
  detailedRatings?: unknown;
  publicText?: string | null;
  /** Feedback only the host sees. */
  privateText?: string | null;
  responseText?: string | null;
  visible: boolean;
  submittedAt?: string | null;
  respondedAt?: string | null;
  createdAt: string;
  property: { id: string; name: string; photoUrl: string | null };
  /** Not answered yet and can be answered from ReadyDar (once). */
  canReply?: boolean;
  /** Airbnb: guest not reviewed yet and still inside the 14-day window. */
  canReviewGuest?: boolean;
  guestReviewSubmittedAt?: string | null;
  /** The stored AI translation into the language asked for (`?lang=`), when there is one. */
  translation?: ReviewTranslation | null;
}

export interface ReviewTranslation {
  reviewId: string;
  language: string;
  sourceLanguage: string | null;
  /** Already written in the language asked for — show the original. */
  sameLanguage: boolean;
  publicText: string | null;
  privateText: string | null;
  responseText: string | null;
}

export interface GuestReviewPropertyOverview {
  id: string;
  name: string;
  photoUrl: string | null;
  reviewCount: number;
  averageRating: number | null;
  /** Newer API only; the app works these out from the reviews when absent. */
  city?: string;
  score90?: number | null;
  scorePrev90?: number | null;
  rated90?: number;
  topRated90?: number;
  reviews30?: number;
  unanswered?: number;
  insight?: {
    language: string;
    generatedAt: string;
    newSince: number;
    complaints: { title: string; category: string; mentions: number; severity: string }[];
    fix: { title: string; action: string; category: string; priority: string } | null;
    keep: { title: string; mentions: number } | null;
  } | null;
}

/** Whether AI review tools can be used: `onDemand` (Pro, hostels) can update any time and translate; Light refreshes monthly. */
export interface ReviewAiAvailability {
  available: boolean;
  configured: boolean;
  onPlan: boolean;
  onDemand: boolean;
  refresh: 'NIGHTLY' | 'MONTHLY';
}

export type InsightLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface ReviewInsight {
  language: string;
  summary: string;
  sentiment: 'POSITIVE' | 'MIXED' | 'NEGATIVE';
  praises: { category: string; title: string; detail: string; quote: string; reviews: string[]; mentions: number }[];
  complaints: { category: string; title: string; detail: string; quote: string; reviews: string[]; mentions: number; severity: InsightLevel }[];
  improvements: { category: string; title: string; action: string; reason: string; priority: InsightLevel; effort: InsightLevel; reviews: string[] }[];
  categories: { category: string; sentiment: string; note: string }[];
  reviewCount: number;
  latestReviewAt: string | null;
  generatedAt: string;
}

export interface ReviewInsightState extends ReviewAiAvailability {
  reviewCount: number;
  reviewsWithText: number;
  insight: ReviewInsight | null;
  /** The stored analysis is in another language; POST translates it (cheap, every paid plan). */
  otherLanguage: boolean;
  stale: boolean;
  newReviews: number;
  running: boolean;
  error: string | null;
}

/** A quick reply filled in for one conversation; `missing` lists placeholders with no value (e.g. no Wi-Fi saved). */
export interface RenderedMessageTemplate {
  id: string;
  title: string;
  text: string;
  missing: string[];
}

/** A single cash-on-delivery job's 10% platform commission charge. */
export interface CommissionCharge {
  id: string;
  amount: string;
  isPaid: boolean;
  paidAt: string | null;
  createdAt: string;
  booking: { property: Property; service: Service };
}

/**
 * The cleaner's commission balance — see CommissionCharge on the backend.
 * `isBlocked` mirrors the same check the accept endpoint enforces, so the
 * app can show a clear message instead of letting Accept just fail.
 */
export interface CommissionStatus {
  totalOwed: number;
  overdueAmount: number;
  isBlocked: boolean;
  charges: CommissionCharge[];
}

// --- API surface -----------------------------------------------------------------

export const api = {
  auth: {
    login: (email: string, password: string) =>
      request<LoginAnswer>('/auth/login', {
        method: 'POST',
        body: { email, password },
      }),
    register: (payload: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      role: 'HOST';
      phone?: string;
      /** Picks the pricing zone; the API falls back to the network's country. */
      country?: string;
      acceptedTerms: boolean;
    }) =>
      // No session: the account can't sign in until its email is confirmed.
      request<{ requiresVerification: true; email: string }>('/auth/register', {
        method: 'POST',
        body: payload,
      }),
    /** Sends the confirmation email again (3 a minute). Same answer whether or not the address has an account. */
    resendVerification: (email: string) =>
      request<{ message: string }>('/auth/resend-verification-public', { method: 'POST', body: { email } }),
    logout: (refreshToken: string) =>
      request<{ success: boolean }>('/auth/logout', { method: 'POST', body: { refreshToken } }),
  },
  /** Hostels: today's rooms and beds (GET /housekeeping) and setting one's status. */
  housekeeping: {
    board: (token: string, propertyId?: string) =>
      request<HousekeepingBoard>(`/housekeeping${propertyId ? `?propertyId=${propertyId}` : ''}`, { token }),
    setStatus: (unitId: string, body: { status: HousekeepingStatus; note?: string | null; until?: string | null }, token: string) =>
      request<unknown>(`/housekeeping/units/${unitId}`, { method: 'POST', body, token }),
  },
  /** Hostels' front desk: mark a stay arrived / gone (every room of the booking), or undo. */
  frontDesk: {
    status: (body: StayRef & { action: 'CHECK_IN' | 'CHECK_OUT' | 'UNDO_CHECK_IN' | 'UNDO_CHECK_OUT' }, token: string) =>
      request<{ checkedInAt: string | null; checkedOutAt: string | null }>('/front-desk/status', { method: 'POST', body, token }),
    /** What each stay still owes at the desk (`due`), for today's lists. */
    balances: (stays: StayRef[], token: string) =>
      request<{ reservationId: string | null; checkInId: string | null; owed: number; due: number; depositExpected: boolean; price?: Pick<BookingPrice, 'mad' | 'original'> | null; noRate?: boolean }[]>('/front-desk/balances', {
        method: 'POST',
        body: { stays },
        token,
      }),
    /**
     * The guest stays on. A channel booking can't be changed here: its extra
     * nights become a booking of their own, paid to the host ('new-booking')
     * at `nightlyRate` (MAD, per room or bed).
     */
    extend: (ref: StayRef, nights: number, token: string, nightlyRate?: number) =>
      request<{ mode: 'extended' | 'new-booking'; checkOut: string; cleanerAlreadyNotified?: boolean }>('/front-desk/extend', {
        method: 'POST',
        body: { ...ref, nights, ...(nightlyRate != null ? { nightlyRate } : {}) },
        token,
      }),
    /** A walk-in: a booking from today, with a check-in link. */
    walkIn: (propertyId: string, body: NewStayPayload, token: string) =>
      request<NewStayResult>(`/front-desk/walk-in/${propertyId}`, { method: 'POST', body, token }),
    /** A group (or anyone) arriving on a later day. */
    groupBooking: (propertyId: string, body: NewStayPayload & { checkIn: string }, token: string) =>
      request<NewStayResult>(`/front-desk/group/${propertyId}`, { method: 'POST', body, token }),
    /** Staff register guests at the desk: names, ID details, one ID photo each. Marks the stay arrived. */
    registerGuests: (checkInId: string, guests: DeskGuest[], photos: PickedFile[], phone: string | undefined, token: string) =>
      requestForm<unknown>(
        `/checkins/${checkInId}/desk-register`,
        { guests: JSON.stringify(guests), ...(phone ? { phone } : {}) },
        Object.fromEntries(photos.map((f, i) => [`idPhoto_${i}`, f])),
        { token },
      ),
    balance: (ref: StayRef, token: string) =>
      request<StayBalance>(
        `/front-desk/balance?${'reservationId' in ref ? `reservationId=${encodeURIComponent(ref.reservationId)}` : `checkInId=${encodeURIComponent(ref.checkInId)}`}`,
        { token },
      ),
  },
  /** Hostels: rooms and beds, and moving a stay to another one. */
  roomUnits: {
    grid: (from: string, to: string, token: string) => request<RoomGrid>(`/room-units/grid?from=${from}&to=${to}`, { token }),
    /** fromDate: the first night moved (the server's default is the stay's first night, even for a guest already here). */
    quote: (reservationId: string, toUnitId: string, fromDate: string, token: string) =>
      request<MoveQuote>(`/room-units/move-quote?reservationId=${encodeURIComponent(reservationId)}&toUnitId=${toUnitId}&fromDate=${fromDate}`, { token }),
    move: (body: { reservationId: string; toUnitId: string; fromDate?: string; change?: 'charge' | 'free' }, token: string) =>
      request<unknown>('/room-units/move', { method: 'POST', body, token }),
  },
  /** Prices and availability per night; changes are saved together and sent to the channels in one batch. */
  rates: {
    get: (propertyId: string, from: string, days: number, token: string, roomTypeId?: string) =>
      request<RatesCalendar>(`/properties/${propertyId}/rates?from=${from}&days=${days}${roomTypeId ? `&roomTypeId=${roomTypeId}` : ''}`, { token }),
    apply: (propertyId: string, changes: { from: string; to: string; price?: number | null; stopSell?: boolean; roomTypeId?: string }[], token: string) =>
      request<unknown>(`/properties/${propertyId}/rates`, { method: 'PUT', body: { changes }, token }),
    /** Change prices on several nights at once (one range): price, minimum stay, closed. Pro plans, managers. */
    applyRange: (
      propertyId: string,
      change: { from: string; to: string; price?: number | null; minStay?: number | null; stopSell?: boolean },
      token: string,
    ) => request<unknown>(`/properties/${propertyId}/rates`, { method: 'PUT', body: { changes: [change] }, token }),
    /** Back to the property's usual price and minimum stay on these nights (to = last night). */
    reset: (propertyId: string, from: string, to: string, token: string) =>
      request<unknown>(`/properties/${propertyId}/rates`, { method: 'DELETE', body: { from, to }, token }),
  },
  /** Pro: Airbnb requests waiting for the host (a request to book, an inquiry, a change of dates). */
  channelOps: {
    pendingRequests: (token: string) => request<ChannelRequest[]>('/channel-ops/requests', { token }),
    answerRequest: (id: string, answer: ChannelRequestAnswer, token: string) =>
      request<ChannelRequest>(`/channel-ops/requests/${id}/answer`, { method: 'POST', body: answer, token }),
  },
  /** Automatic pricing (Pro and Hostel plans). */
  autoPricing: {
    get: (propertyId: string, token: string) => request<AutoPricingState>(`/insights/${propertyId}/auto`, { token }),
    set: (
      propertyId: string,
      body: { enabled?: boolean; minStays?: boolean; limits?: { roomTypeId: string | null; min: number; max: number | null }[] },
      token: string,
    ) => request<AutoPricingState>(`/insights/${propertyId}/auto`, { method: 'PUT', body, token }),
  },
  /** Gap nights on places rented whole (Pro and Hostel plans, owner and managers). */
  gapNights: {
    /** Every place with its setting and gaps; `waiting`: only the gaps to confirm. */
    list: (token: string, waiting = false) => request<GapPlace[]>(`/insights/gaps${waiting ? '?waiting=1' : ''}`, { token }),
    set: (propertyId: string, body: { mode: GapMode; percent: number }, token: string) =>
      request<GapState>(`/insights/${propertyId}/gaps`, { method: 'PUT', body, token }),
    decide: (propertyId: string, body: { from: string; to: string; open: boolean }, token: string) =>
      request<GapState>(`/insights/${propertyId}/gaps/decide`, { method: 'POST', body, token }),
  },
  /** Hostels' cash drawer: shifts, money in and out (MAD). */
  cashDesk: {
    status: (propertyId: string, token: string) => request<CashStatus>(`/cash-desk/status/${propertyId}`, { token }),
    openShift: (propertyId: string, openingFloat: number, token: string) =>
      request<{ shift: CashShift; handoverGap: number | null }>(`/cash-desk/shifts/${propertyId}/open`, { method: 'POST', body: { openingFloat }, token }),
    closeShift: (shiftId: string, closingCount: number, note: string | undefined, token: string) =>
      request<CashShift>(`/cash-desk/shifts/${shiftId}/close`, { method: 'POST', body: { closingCount, ...(note ? { note } : {}) }, token }),
    record: (
      propertyId: string,
      body: { direction: 'IN' | 'OUT'; method: CashMethod; category: CashInCategory | CashOutCategory; amount: number; note?: string; reservationId?: string; checkInId?: string },
      token: string,
    ) => request<{ id: string }>(`/cash-desk/entries/${propertyId}`, { method: 'POST', body, token }),
    /** Today's entries (the server's day), cancelled ones included. */
    day: (propertyId: string, token: string) => request<{ date: string; entries: CashEntry[] }>(`/cash-desk/day/${propertyId}`, { token }),
    /** Cancel a mistaken entry: kept on the day's report, crossed out, with who and why. */
    voidEntry: (entryId: string, reason: string, token: string) =>
      request<{ id: string; voided: boolean }>(`/cash-desk/entries/${entryId}/void`, { method: 'POST', body: { reason }, token }),
  },
  /** Hostels: meals and activities (breakfast counts, sign-up lists, kitchen notes). */
  hostelOffers: {
    day: (propertyId: string, date: string | undefined, token: string) =>
      request<OfferDay>(`/hostel-offers/day/${propertyId}${date ? `?date=${date}` : ''}`, { token }),
    /** REPORTS: what the day's sign-ups still have to pay, per offer (MAD). */
    collect: (propertyId: string, date: string, token: string) =>
      request<{ date: string; total: number; byOffer: Record<string, number> }>(`/hostel-offers/collect/${propertyId}?date=${date}`, { token }),
    roster: (offerId: string, date: string, token: string) => request<OfferRoster>(`/hostel-offers/${offerId}/roster?date=${date}`, { token }),
    setOff: (offerId: string, date: string, off: boolean, token: string) =>
      request<{ id: string }>(`/hostel-offers/${offerId}/off`, { method: 'POST', body: { date, off }, token }),
    addSignup: (offerId: string, body: { date: string; reservationId?: string; checkInId?: string; people: number; late?: boolean }, token: string) =>
      request<{ id: string; status: 'GOING' | 'WAITING' }>(`/hostel-offers/${offerId}/signups`, { method: 'POST', body, token }),
    changeSignup: (signupId: string, body: { action: 'GIVE_PLACE' | 'REMOVE' | 'PEOPLE'; people?: number }, token: string) =>
      request<{ id: string; promoted: string[] }>(`/hostel-offers/signups/${signupId}/change`, { method: 'POST', body, token }),
    saveMealNote: (propertyId: string, body: { reservationId?: string; checkInId?: string; food?: string | null; leavesAt?: string | null; noMeals?: boolean }, token: string) =>
      request<MealNote>(`/hostel-offers/kitchen-note/${propertyId}`, { method: 'PUT', body, token }),
  },
  /** Push notifications: this phone's Expo token, saved after sign-in and removed on sign-out (src/lib/push.ts). */
  notifications: {
    registerPushToken: (pushToken: string, platform: 'ios' | 'android', token: string) =>
      request<{ success: boolean }>('/notifications/push-tokens', { method: 'POST', body: { token: pushToken, platform }, token }),
    removePushToken: (pushToken: string, token: string) =>
      request<{ success: boolean }>('/notifications/push-tokens/remove', { method: 'POST', body: { token: pushToken }, token }),
  },
  users: {
    getMe: (token: string) => request<AuthUser>('/users/me', { token }),
    /** Starts account deletion (support completes it within 30 days) — see DeleteAccountLink. */
    requestDeletion: (token: string) =>
      request<{ requestedAt: string; alreadyRequested: boolean }>('/users/me/deletion-request', { method: 'POST', token }),
    /** A new email needs `currentPassword` and only takes effect once its confirmation link is opened. */
    updateProfile: (payload: { email?: string; phone?: string | null; currentPassword?: string }, token: string) =>
      request<AuthUser>('/users/me/profile', { method: 'PATCH', body: payload, token }),
    changePassword: (payload: { currentPassword: string; newPassword: string }, token: string) =>
      request<{ success: boolean }>('/users/me/password', { method: 'PATCH', body: payload, token }),
    updateLanguage: (preferredLanguage: 'EN' | 'FR' | 'AR', token: string) =>
      request<AuthUser>('/users/me/language', { method: 'PATCH', body: { preferredLanguage }, token }),
  },
  cities: {
    list: () => request<City[]>('/cities'),
  },
  services: {
    list: () => request<Service[]>('/services'),
  },
  properties: {
    listMine: (token: string) => request<Property[]>('/properties/mine', { token }),
    getOne: (id: string, token: string) => request<Property>(`/properties/${id}`, { token }),
    getStatusOverview: (token: string) => request<PropertyStatusItem[]>('/properties/status-overview', { token }),
    getUpcomingBookings: (token: string) => request<Booking[]>('/properties/upcoming-bookings', { token }),
    getCalendar: (from: string, to: string, token: string) =>
      request<CalendarEvent[]>(`/properties/calendar?from=${from}&to=${to}`, { token }),
    create: (payload: CreatePropertyPayload, token: string) =>
      request<Property>('/properties', { method: 'POST', body: payload, token }),
    markReady: (propertyId: string, token: string) =>
      request<Property>(`/properties/${propertyId}/mark-ready`, { method: 'POST', token }),
    /** Sets or replaces the cover photo (manager+). */
    uploadCoverPhoto: (propertyId: string, photo: PickedFile, token: string) =>
      requestForm<unknown>(`/properties/${propertyId}/photo`, {}, { photo }, { token }),
    /** Adds a door/access photo, sent to the guest with the access details (manager+). */
    uploadDoorPhoto: (propertyId: string, photo: PickedFile, token: string) =>
      requestForm<unknown>(`/properties/${propertyId}/door-photos`, {}, { photo }, { token }),
    deleteDoorPhoto: (propertyId: string, photoId: string, token: string) =>
      request<unknown>(`/properties/${propertyId}/door-photos/${photoId}`, { method: 'DELETE', token }),
    setStatus: (propertyId: string, status: string | null, token: string) =>
      request<Property>(`/properties/${propertyId}/status`, { method: 'PATCH', body: { status }, token }),
    /**
     * Permanently removes a guest check-in — the link itself plus anything
     * hanging off it (submitted guest records, ID photos, a signed
     * contract). There is no undo and no soft-delete on the backend.
     *
     * Lives under `properties` rather than `checkins` because that's where
     * the route actually is (`POST /properties/checkins/:id/cancel`,
     * PropertiesController#deleteGuestCheckIn) — the same call the web app
     * makes from its check-ins page, property page, dashboard and calendar.
     * It's a POST, not a DELETE, despite the name.
     *
     * Mobile deliberately only offers this on **PENDING** links (see the
     * Guests and property screens): a SUBMITTED check-in is the host's only
     * copy of that guest's identity documents and signed contract, which
     * they may be legally required to retain. The endpoint itself will
     * happily delete those too — the restraint is ours, not the server's.
     */
    deleteGuestCheckIn: (checkInId: string, token: string, keepRecords = false) =>
      // keepRecords: a direct booking is cancelled, but a filled-in form (IDs, contract) stays on file.
      request<{ success: boolean }>(`/properties/checkins/${checkInId}/cancel${keepRecords ? '?keepRecords=true' : ''}`, { method: 'POST', token }),
    /**
     * Creates a check-in link for a synced reservation that doesn't have one.
     *
     * Two cases this exists for, both of which leave a host stuck otherwise:
     *   1. A reservation Airbnb sent through with no guest name — the
     *      auto-create in HospitableReservationSyncService only fires for
     *      reservations imported *after* that feature shipped, so anything
     *      older (or synced during a backfill) has no link at all.
     *   2. A range that came through as **blocked**. Airbnb reports a
     *      Booking.com stay as merely "not available", which syncs as a
     *      block rather than a booking. The server **auto-clears
     *      `isBlocked`** here, so generating a link is also how a host says
     *      "this block is actually a real guest".
     *
     * Throws if the reservation already has a link. Returns the new
     * `GuestCheckIn`, token included, so the caller can offer it straight
     * away without a refetch.
     */
    /**
     * Flags that a guest asked to arrive early or leave late, with an
     * optional note. Partial by design — the server keeps whatever it
     * already had for any field left undefined, so a caller can toggle one
     * without knowing the other's current value.
     *
     * There's a sibling route for a synced reservation that has no check-in
     * record of its own (`/properties/reservations/:id/timing-request`);
     * only the check-in one is wired up here, since that's where mobile
     * surfaces the control.
     */
    setCheckInTiming: (
      checkInId: string,
      payload: {
        earlyCheckInRequested?: boolean;
        lateCheckOutRequested?: boolean;
        /** "HH:mm" asked for; null clears it. The API keeps the flags in step with these. */
        earlyCheckInTime?: string | null;
        lateCheckOutTime?: string | null;
        timingRequestNote?: string | null;
      },
      token: string,
    ) =>
      request<GuestCheckIn>(`/properties/checkins/${checkInId}/timing-request`, {
        method: 'PATCH',
        body: payload,
        token,
      }),
    generateReservationCheckInLink: (reservationId: string, token: string, guestCount?: number) =>
      request<GuestCheckIn>(`/properties/reservations/${reservationId}/checkin-link`, {
        method: 'POST',
        // ExternalReservation stores no party size, so the host is the only
        // source here — omitted, the server falls back to 1.
        body: guestCount ? { guestCount } : {},
        token,
      }),
    /**
     * Corrects a pending check-in link's guest count (or guest name).
     *
     * `guestCount` is not cosmetic: the public submit endpoint rejects more
     * guest records than this number, so a link stuck at 1 makes it
     * impossible for a family to complete check-in and renders the contract
     * for one person.
     *
     * For a **Hospitable-synced** check-in this isn't the last word — the
     * reservation sync refreshes the count from the platform on every
     * resync, so a hand edit to a synced link is corrected the next time
     * that reservation syncs. It sticks for manually-created links.
     */
    updateCheckIn: (
      checkInId: string,
      payload: { guestCount?: number; guestNameHint?: string },
      token: string,
    ) => request<GuestCheckIn>(`/properties/checkins/${checkInId}`, { method: 'PATCH', body: payload, token }),
    /**
     * Edits a synced or manually-created reservation: reclassify a block as
     * a real booking (`isBlocked: false`) or back again, and set the
     * nightly rate the Reports revenue figures are built from.
     */
    updateReservation: (
      reservationId: string,
      // nightlyRate: null explicitly clears a saved override back to the
      // property's default rate — omitting the field leaves it untouched.
      // See UpdateReservationDto and PropertiesService#updateReservation.
      payload: { isBlocked?: boolean; nightlyRate?: number | null; note?: string },
      token: string,
    ) => request<any>(`/properties/reservations/${reservationId}`, { method: 'PATCH', body: payload, token }),
    /**
     * Blocks nights on the calendar, or records a booking taken outside the
     * channels: with a nightlyRate it's a booking, without one a plain block.
     * Either way the nights close on the connected channels and the ReadyDar
     * calendar feed. A block may sit on nights a guest already has; a booking may not.
     */
    createManualReservation: (
      propertyId: string,
      payload: { checkIn: string; checkOut: string; nightlyRate?: number; note?: string },
      token: string,
    ) => request<{ id: string }>(`/properties/${propertyId}/reservations/manual`, { method: 'POST', body: payload, token }),
    /** Removes a reservation or block (a block made in ReadyDar: the nights open again). */
    deleteReservation: (reservationId: string, token: string) =>
      request<{ success: boolean }>(`/properties/reservations/${reservationId}/cancel`, { method: 'POST', token }),
    /** One shared rental-contract setting for the whole host account (not per property) — see PropertiesController#getContract/setContract on the backend. */
    getContract: (token: string) =>
      request<{ contractSigningRequired: boolean; contractTemplate: string | null }>('/properties/contract', { token }),
    setContract: (
      payload: { contractSigningRequired: boolean; contractTemplate?: string },
      token: string,
    ) =>
      request<{ contractSigningRequired: boolean; contractTemplate: string | null }>('/properties/contract', {
        method: 'PATCH',
        body: payload,
        token,
      }),
  },
  /**
   * Hospitable Connect — lets a host link their Airbnb account so their
   * listings and reservations import into ReadyDar automatically instead of
   * being entered by hand. See HospitableConnectController on the backend
   * for the full flow; `connect()` returns a one-time browser link (opens in
   * the system browser, not in-app — Hospitable's hosted connect page isn't
   * embeddable), and `sync()` is safe to call repeatedly.
   */
  hospitable: {
    connect: (token: string) => request<{ return_url: string; expires_at: string }>('/integrations/hospitable/connect', { method: 'POST', token }),
    listListings: (token: string) => request<HospitableListing[]>('/integrations/hospitable/listings', { token }),
    /** `datesBlocked` counts nights the host manually blocked on Airbnb (not a real stay) — see ExternalReservation.isBlocked. */
    sync: (token: string) =>
      request<{ properties: number; propertiesCreated: number; reservationsCreated: number; datesBlocked: number }>(
        '/integrations/hospitable/sync',
        { method: 'POST', token },
      ),
  },
  automation: {
    /** Cleaning-crew turnover automation: mode + default cleaning contact/service for a property. */
    setForProperty: (
      propertyId: string,
      payload: { automationMode: AutomationMode; defaultCleaningContactId?: string | null; defaultServiceType?: string },
      token: string,
    ) => request<Property>(`/properties/${propertyId}/automation`, { method: 'PATCH', body: payload, token }),
    /** Details tab: what guests get about the place. Only the fields sent change; '' clears one. */
    setDetails: (propertyId: string, payload: PropertyDetailsPayload, token: string) =>
      request<Property>(`/properties/${propertyId}/details`, { method: 'PATCH', body: payload, token }),
    /** Guest welcome/access-info automation + the property's access details (gate code, WiFi, etc). */
    setGuestWelcome: (
      propertyId: string,
      payload: {
        guestWelcomeMode: AutomationMode;
        guestWelcomeTemplate?: string;
        googleMapsUrl?: string;
        gateCode?: string;
        apartmentNumber?: string;
        floor?: string;
        doorAccessCode?: string;
        checkInTime?: string;
        checkOutTime?: string;
        houseRules?: string;
      },
      token: string,
    ) => request<Property>(`/properties/${propertyId}/guest-welcome`, { method: 'PATCH', body: payload, token }),
  },
  cleaningContacts: {
    list: (token: string) => request<CleaningContact[]>('/cleaning-contacts', { token }),
    create: (
      payload: { name: string; whatsappNumber: string; type: CleaningContactType; cleanerAccountEmail?: string },
      token: string,
    ) => request<CleaningContact>('/cleaning-contacts', { method: 'POST', body: payload, token }),
    update: (
      id: string,
      payload: { name?: string; whatsappNumber?: string; messageTemplate?: string },
      token: string,
    ) => request<CleaningContact>(`/cleaning-contacts/${id}`, { method: 'PATCH', body: payload, token }),
    remove: (id: string, token: string) =>
      request<{ success: boolean }>(`/cleaning-contacts/${id}`, { method: 'DELETE', token }),
  },
  reports: {
    /** Set a property's default nightly rate (applied to future reservations). */
    setPropertyRate: (propertyId: string, nightlyRate: number, token: string) =>
      request<Property>(`/reports/properties/${propertyId}/rate`, { method: 'PATCH', body: { nightlyRate }, token }),
    /** What a property pays per month; year null = its current year. Needs REPORTS, on every plan. */
    payoutYear: (propertyId: string, year: number | null, token: string) =>
      request<PayoutYear>(`/reports/properties/${propertyId}/payouts${year ? `?year=${year}` : ''}`, { token }),
    /** One month (1–12): its channels and bookings. */
    payoutMonth: (propertyId: string, year: number, month: number, token: string) =>
      request<PayoutMonth>(`/reports/properties/${propertyId}/payouts?year=${year}&month=${month}`, { token }),
  },
  checkins: {
    createLink: (propertyId: string, payload: CreateCheckInLinkPayload, token: string) =>
      request<GuestCheckIn>(`/properties/${propertyId}/checkins`, { method: 'POST', body: payload, token }),
    listForProperty: (propertyId: string, token: string) =>
      request<GuestCheckIn[]>(`/properties/${propertyId}/checkins`, { token }),
    /** Every check-in across all of the host's properties, grouped client-side by property. */
    listAll: (token: string) => request<AllCheckIn[]>('/checkins/all', { token }),
    /** Only what Home needs: filled check-ins from the last 14 days or still to arrive. */
    listForHome: (token: string) => request<AllCheckIn[]>('/checkins/all?scope=home', { token }),
    /**
     * Only the check-in links still worth acting on — PENDING and not yet
     * past expiry — soonest first. Server-filtered; see `PendingCheckIn`.
     * Named `listPendingForHost` rather than `listPending` to stay clearly
     * distinct from `guestWelcome.listPending`, which is a different queue
     * (already-submitted check-ins awaiting their welcome message).
     */
    listPendingForHost: (token: string) => request<PendingCheckIn[]>('/checkins/pending', { token }),
    /**
     * A short-lived signed URL for one guest's ID photo.
     *
     * Guest ID/passport photos are uploaded to Cloudinary's *authenticated*
     * delivery type, so what's stored on the guest record is an opaque
     * `public_id`, not a fetchable link — building a URL from it directly
     * (the pre-Part-32 behavior) renders a broken image. This endpoint is
     * the only way to view one, and the URL it returns expires, so fetch it
     * at view time rather than caching it.
     *
     * `guestId` is the literal string `'legacy'` for pre-per-guest-record
     * submissions, whose single photo lives on the check-in itself.
     */
    guestPhotoUrl: (checkInId: string, guestId: string, token: string) =>
      request<{ url: string }>(`/checkins/${checkInId}/guests/${guestId}/photo-url`, { token }),
  },
  /**
   * Pro guest inbox (MessagingController on the API — @RequireFeature('inbox'),
   * @RequireHostPermission('MESSAGES')). Same endpoints the web inbox uses;
   * opening a thread marks it read server-side.
   */
  messaging: {
    listThreads: (status: 'all' | 'unread' | 'open', token: string) =>
      request<GuestThread[]>(`/messaging/threads${status !== 'all' ? `?status=${status}` : ''}`, { token }),
    getThread: (id: string, token: string) =>
      request<{ thread: GuestThread; messages: GuestMessage[]; draft?: ReplyDraft | null }>(`/messaging/threads/${id}`, { token }),
    /** AI drafts a reply to the guest's latest message; one asked for here is only sent by the host. */
    suggestReply: (id: string, token: string) => request<ReplyDraft>(`/messaging/threads/${id}/suggest-reply`, { method: 'POST', token }),
    /** Inbox settings; aiAvailable says whether the reply assistant is set up on the server. */
    settings: (token: string) => request<MessagingSettings>('/messaging/settings', { token }),
    updateSettings: (changes: Pick<MessagingSettings, 'replyDrafts'>, token: string) =>
      request<MessagingSettings>('/messaging/settings', { method: 'PATCH', body: changes, token }),
    /** The automatic-replies switch of each property connected to a channel. */
    autoReplyProperties: (token: string) => request<AutoReplyProperty[]>('/messaging/auto-replies', { token }),
    setAutoReplies: (propertyIds: string[], on: boolean, token: string) =>
      request<AutoReplyProperty[]>('/messaging/auto-replies', { method: 'PATCH', body: { propertyIds, on }, token }),
    /** Stops an automatic reply before it leaves; it stays as a suggestion. */
    cancelAutoReply: (id: string, token: string) => request<{ stopped: boolean }>(`/messaging/threads/${id}/cancel-auto-reply`, { method: 'POST', token }),
    /** A guest message in this language; a saved one comes back with no AI call. */
    translateMessage: (threadId: string, messageId: string, lang: string, token: string) =>
      request<MessageTranslation & { messageId: string }>(`/messaging/threads/${threadId}/messages/${messageId}/translate?lang=${lang}`, { method: 'POST', token }),
    send: (id: string, message: string, token: string) =>
      request<GuestMessage>(`/messaging/threads/${id}/messages`, { method: 'POST', body: { message }, token }),
    /** The conversation for one stay (Reservation id), if the booking came with one. */
    threadForReservation: (reservationId: string, token: string) =>
      request<{ threadId: string | null }>(`/messaging/reservations/${reservationId}/thread`, { token }),
    /** Photo (JPEG/PNG/WebP) or PDF, max 10 MB — sent through the channel like a message. */
    sendAttachment: (id: string, file: PickedFile, token: string) =>
      requestForm<GuestMessage>(`/messaging/threads/${id}/attachments`, {}, { file }, { token }),
    close: (id: string, token: string) => request<{ success: boolean }>(`/messaging/threads/${id}/close`, { method: 'POST', token }),
    /** Booking.com only: tells the channel the guest's last message needs no answer. */
    noReplyNeeded: (id: string, token: string) =>
      request<{ success: boolean }>(`/messaging/threads/${id}/no-reply-needed`, { method: 'POST', token }),
    unreadCount: (token: string) => request<{ unreadMessages: number; unreadThreads: number }>('/messaging/unread-count', { token }),
    /** Quick replies with {{placeholders}} filled for this conversation. */
    renderedTemplates: (threadId: string, token: string) =>
      request<RenderedMessageTemplate[]>(`/messaging/threads/${threadId}/templates`, { token }),
    templates: (token: string) => request<MessageTemplate[]>('/messaging/templates', { token }),
    createTemplate: (data: { title: string; body: string }, token: string) =>
      request<MessageTemplate>('/messaging/templates', { method: 'POST', body: data, token }),
    updateTemplate: (id: string, data: { title: string; body: string }, token: string) =>
      request<MessageTemplate>(`/messaging/templates/${id}`, { method: 'PUT', body: data, token }),
    deleteTemplate: (id: string, token: string) =>
      request<{ success: boolean }>(`/messaging/templates/${id}`, { method: 'DELETE', token }),
  },
  /**
   * Guest reviews. Reading is open to every host (GuestReviewsController);
   * replying and reviewing the guest are Pro (ReviewReplyController —
   * @RequireFeature('channex'), @RequireHostPermission('MESSAGES')).
   */
  guestReviews: {
    /** Per-property average rating + review count. */
    overview: (token: string, lang?: string) =>
      request<GuestReviewPropertyOverview[]>(`/guest-reviews/overview${lang ? `?lang=${lang}` : ''}`, { token }),
    /** Newest first, every property (or one). With `lang`, each review carries its stored AI translation. */
    listAll: (token: string, opts: { propertyId?: string; lang?: string } = {}) => {
      const params = new URLSearchParams();
      if (opts.propertyId) params.set('propertyId', opts.propertyId);
      if (opts.lang) params.set('lang', opts.lang);
      const qs = params.toString();
      return request<GuestReview[]>(`/guest-reviews${qs ? `?${qs}` : ''}`, { token });
    },
    /** Whether AI insights and translations can be used on this plan. */
    aiStatus: (token: string) => request<ReviewAiAvailability>('/guest-reviews/ai', { token }),
    /** The stored analysis of one property (never runs the AI). */
    insight: (propertyId: string, lang: string, token: string) =>
      request<ReviewInsightState>(`/guest-reviews/insights/${propertyId}?lang=${lang}`, { token }),
    /** Bring the analysis up to date now: READY straight away when nothing changed, else RUNNING (poll `insight`). */
    analyse: (propertyId: string, lang: string, token: string) =>
      request<{ status: 'READY'; insight: ReviewInsight } | { status: 'RUNNING' }>(`/guest-reviews/insights/${propertyId}`, {
        method: 'POST',
        body: { lang },
        token,
      }),
    /** Translate up to 20 reviews into `lang` (Pro); stored translations are reused. */
    translate: (reviewIds: string[], lang: string, token: string) =>
      request<ReviewTranslation[]>('/guest-reviews/translations', { method: 'POST', body: { reviewIds, lang }, token }),
    /** An AI draft of the public reply (Pro; not stored or sent): `lang` is used only when the review has no text. */
    suggestReply: (id: string, lang: string, token: string) =>
      request<{ reply: string }>(`/guest-reviews/${id}/reply-suggestion`, { method: 'POST', body: { lang }, token }),
    /** Public reply on the channel — once, can't be edited afterwards. */
    reply: (id: string, reply: string, token: string) =>
      request<{ id: string; responseText: string | null; respondedAt: string | null }>(`/guest-reviews/${id}/reply`, {
        method: 'POST',
        body: { reply },
        token,
      }),
    /** Airbnb only: the host's review of the guest — once, within 14 days of checkout. */
    reviewGuest: (
      id: string,
      data: { cleanliness: number; communication: number; houseRules: number; publicReview: string; privateReview?: string; recommend: boolean },
      token: string,
    ) => request<{ id: string; guestReviewSubmittedAt: string }>(`/guest-reviews/${id}/guest-review`, { method: 'POST', body: data, token }),
  },
  billing: {
    /** Only pulls the fields this app currently needs — see the Entitlements type. The web app's GET /billing/entitlements returns more. */
    getEntitlements: (token: string) => request<Entitlements>('/billing/entitlements', { token }),
  },
  cleaningReports: {
    /** Starts a new in-progress report for a property; the walkthrough then uploads photos to it one at a time. */
    create: (propertyId: string, token: string) =>
      request<CleaningReport>('/cleaning-reports', { method: 'POST', body: { propertyId }, token }),
    listForProperty: (propertyId: string, token: string) =>
      request<CleaningReport[]>(`/properties/${propertyId}/cleaning-reports`, { token }),
    getDetail: (reportId: string, token: string) => request<CleaningReport>(`/cleaning-reports/${reportId}`, { token }),
    /**
     * Uploads one photo immediately after it's captured — never batched —
     * so the server's own received-at clock stays close to the moment the
     * shutter was pressed. `capturedAt` is an ISO string from the device;
     * `latitude`/`longitude` come from a fresh location fix taken for this
     * specific photo, not a cached one from when the report started.
     */
    uploadPhoto: (
      reportId: string,
      meta: { section: string; capturedAt: string; latitude: number; longitude: number; accuracyMeters?: number },
      photo: PickedFile,
      token: string,
    ) =>
      requestForm<CleaningReportPhoto & { timestampDriftMs: number; timestampSuspicious: boolean }>(
        `/cleaning-reports/${reportId}/photos`,
        {
          section: meta.section,
          capturedAt: meta.capturedAt,
          latitude: String(meta.latitude),
          longitude: String(meta.longitude),
          ...(meta.accuracyMeters != null ? { accuracyMeters: String(meta.accuracyMeters) } : {}),
        },
        { photo },
        { token },
      ),
    removePhoto: (reportId: string, photoId: string, token: string) =>
      request<{ success: boolean }>(`/cleaning-reports/${reportId}/photos/${photoId}`, { method: 'DELETE', token }),
    /** Locks the report and makes its PDF/verification link available. Requires at least one photo. */
    complete: (reportId: string, token: string) =>
      request<CleaningReport>(`/cleaning-reports/${reportId}/complete`, { method: 'PATCH', token }),
  },
  guestWelcome: {
    listPending: (token: string) => request<PendingWelcomeMessages>('/guest-welcome/pending', { token }),
    preview: (checkInId: string, token: string) =>
      request<{ text: string }>(`/guest-welcome/checkin/${checkInId}/preview`, { token }),
    send: (checkInId: string, text: string | undefined, token: string) =>
      request<{ whatsapp: WhatsappSendResult }>(`/guest-welcome/checkin/${checkInId}/send`, {
        method: 'POST',
        body: { text },
        token,
      }),
    acknowledge: (checkInId: string, token: string) =>
      request<any>(`/guest-welcome/checkin/${checkInId}/acknowledge`, { method: 'POST', token }),
  },
  turnovers: {
    /**
     * Stays checking out tomorrow whose cleaner reminder hasn't gone out yet
     * (reminderSentAt null). Each item carries its property's
     * defaultCleaningContact — the reminder is sent to that contact, so an
     * item whose property has none can't be reminded.
     */
    tomorrow: (token: string) => request<TomorrowReminders>('/turnovers/tomorrow', { token }),
    remindCheckIn: (checkInId: string, token: string) =>
      request<{ whatsapp: WhatsappSendResult }>(`/turnovers/checkin/${checkInId}/remind`, { method: 'POST', token }),
    remindReservation: (reservationId: string, token: string) =>
      request<{ whatsapp: WhatsappSendResult }>(`/turnovers/reservation/${reservationId}/remind`, { method: 'POST', token }),
    listPending: (token: string) => request<PendingTurnovers>('/turnovers/pending', { token }),
    confirmCheckIn: (checkInId: string, token: string) =>
      request<{ whatsapp: WhatsappSendResult }>(`/turnovers/checkin/${checkInId}/confirm`, { method: 'POST', token }),
    confirmReservation: (reservationId: string, token: string) =>
      request<{ whatsapp: WhatsappSendResult }>(`/turnovers/reservation/${reservationId}/confirm`, {
        method: 'POST',
        token,
      }),
    acknowledgeCheckIn: (checkInId: string, token: string) =>
      request<any>(`/turnovers/checkin/${checkInId}/acknowledge`, { method: 'POST', token }),
    acknowledgeReservation: (reservationId: string, token: string) =>
      request<any>(`/turnovers/reservation/${reservationId}/acknowledge`, { method: 'POST', token }),
  },
  expenses: {
    list: (filters: { propertyId?: string; from?: string; to?: string; category?: string }, token: string) => {
      const params = new URLSearchParams();
      if (filters.propertyId) params.set('propertyId', filters.propertyId);
      if (filters.from) params.set('from', filters.from);
      if (filters.to) params.set('to', filters.to);
      if (filters.category) params.set('category', filters.category);
      const qs = params.toString();
      return request<{ expenses: Expense[]; total: number }>(`/expenses${qs ? `?${qs}` : ''}`, { token });
    },
    create: (payload: CreateExpensePayload, token: string) =>
      request<Expense>('/expenses', { method: 'POST', body: payload, token }),
    remove: (id: string, token: string) =>
      request<{ success: boolean }>(`/expenses/${id}`, { method: 'DELETE', token }),
  },
};

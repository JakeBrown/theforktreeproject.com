import { addDays, adelaideTimeToUtc, getAdelaideDate } from './volunteerAttendance.ts';
import type { D1Database } from './volunteerDb.ts';

/**
 * "Remember me" for one-tap sign-out. Signing in on your own phone sets this HttpOnly cookie, a
 * random token whose SHA-256 hash maps to the sign-in. Scanning the QR code again later that day
 * offers "Sign out, Nina?" without typing a phone number. The cookie expires at midnight Adelaide
 * time. A device used to sign in two different people the same day is marked shared for the rest
 * of the day and remembers nobody, so the next person never sees someone else's name.
 */
export const DEVICE_COOKIE = 'forktree_volunteer';
export const SHARED_DEVICE = 'shared';

export interface DeviceSignIn {
  signInId: number;
  fullName: string;
  preferredName: string;
  signedInAt: string;
  signedOutAt: string;
  signOutMethod: string;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function readCookie(request: Request, name: string): string {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return '';
}

/** Seconds until midnight in Adelaide, so the cookie never outlives the volunteer day. */
export function secondsUntilAdelaideMidnight(now = new Date()): number {
  const midnight = adelaideTimeToUtc(addDays(getAdelaideDate(now), 1));
  return Math.max(60, Math.floor((midnight.getTime() - now.getTime()) / 1000));
}

export function deviceCookieHeader(token: string, now = new Date()): string {
  return `${DEVICE_COOKIE}=${token}; Max-Age=${secondsUntilAdelaideMidnight(now)}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

/** The cookie to set after a sign-in: remember this sign-in, unless the device is shared. */
export async function deviceCookieAfterSignIn(
  database: D1Database,
  currentCookie: string,
  signInId: number,
  now = new Date()
): Promise<string> {
  if (currentCookie === SHARED_DEVICE) return deviceCookieHeader(SHARED_DEVICE, now);
  const previous = await findDeviceSignIn(database, currentCookie, now);
  if (previous && previous.signInId !== signInId) return deviceCookieHeader(SHARED_DEVICE, now);
  return deviceCookieHeader(await rememberDevice(database, signInId, now), now);
}

export function clearDeviceCookieHeader(): string {
  return `${DEVICE_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

export async function rememberDevice(database: D1Database, signInId: number, now = new Date()): Promise<string> {
  const token = randomToken();
  await database.batch([
    database
      .prepare('INSERT INTO volunteer_device_tokens (token_hash, sign_in_id, created_at) VALUES (?1, ?2, ?3)')
      .bind(await sha256Hex(token), signInId, now.toISOString()),
    // Tokens only matter on the day they were issued.
    database
      .prepare('DELETE FROM volunteer_device_tokens WHERE created_at < ?1')
      .bind(new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString()),
  ]);
  return token;
}

/** Today's sign-in remembered by this device's cookie, if any. */
export async function findDeviceSignIn(
  database: D1Database,
  token: string,
  now = new Date()
): Promise<DeviceSignIn | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const row = await database
    .prepare(
      `SELECT s.id AS sign_in_id, s.full_name, v.preferred_name, s.signed_in_at, a.signed_out_at, a.sign_out_method
       FROM volunteer_device_tokens t
       JOIN volunteer_sign_ins s ON s.id = t.sign_in_id
       LEFT JOIN volunteer_attendance a ON a.sign_in_id = s.id
       LEFT JOIN volunteers v ON v.id = a.volunteer_id
       WHERE t.token_hash = ?1 AND s.volunteer_date = ?2
       LIMIT 1`
    )
    .bind(await sha256Hex(token), getAdelaideDate(now))
    .first<{
      sign_in_id: number;
      full_name: string;
      preferred_name: string | null;
      signed_in_at: string;
      signed_out_at: string | null;
      sign_out_method: string | null;
    }>();
  if (!row) return null;
  return {
    signInId: row.sign_in_id,
    fullName: row.full_name,
    preferredName: row.preferred_name || '',
    signedInAt: row.signed_in_at,
    signedOutAt: row.signed_out_at || '',
    signOutMethod: row.sign_out_method || '',
  };
}

/** The name to greet someone by: preferred name, else first name. */
export function greetingName(signIn: Pick<DeviceSignIn, 'fullName' | 'preferredName'>): string {
  return signIn.preferredName || signIn.fullName.split(' ')[0] || signIn.fullName;
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureVolunteerSchema } from '../src/lib/volunteerDb.ts';
import {
  DEVICE_COOKIE,
  SHARED_DEVICE,
  deviceCookieAfterSignIn,
  findDeviceSignIn,
  greetingName,
  readCookie,
  rememberDevice,
  secondsUntilAdelaideMidnight,
} from '../src/lib/volunteerDevice.ts';
import { createD1 } from './helpers/d1Shim.ts';

// 10am in Adelaide on 20 Nov 2026 (UTC+10:30 in daylight saving).
const now = new Date('2026-11-19T23:30:00.000Z');

async function setup() {
  const db = createD1();
  await ensureVolunteerSchema(db);
  db.sqlite.exec(`
    INSERT INTO volunteer_sign_ins (full_name, email, email_normalized, phone, phone_normalized, volunteer_date, signed_in_at)
    VALUES
      ('Nina Parkin', '', '', '0412 000 001', '0412000001', '2026-11-20', '2026-11-19T23:00:00.000Z'),
      ('Cam Ng', '', '', '0412 000 002', '0412000002', '2026-11-20', '2026-11-19T23:10:00.000Z'),
      ('Ann Lee', '', '', '0412 000 003', '0412000003', '2026-11-19', '2026-11-18T23:00:00.000Z');
  `);
  return db;
}

const tokenFrom = (header: string) => header.split(';')[0].split('=')[1];

test('a remembered token finds only that sign-in, and only today', async () => {
  const db = await setup();
  const token = await rememberDevice(db, 1, now);
  const found = await findDeviceSignIn(db, token, now);
  assert.equal(found?.signInId, 1);
  assert.equal(greetingName(found!), 'Nina');
  assert.equal(await findDeviceSignIn(db, token, new Date('2026-11-20T23:30:00.000Z')), null);
  assert.equal(await findDeviceSignIn(db, 'not-a-token', now), null);
  assert.equal(await findDeviceSignIn(db, SHARED_DEVICE, now), null);
  // Only the hash is stored.
  assert.equal((db.sqlite.prepare('SELECT COUNT(*) AS n FROM volunteer_device_tokens WHERE token_hash = ?').get(token) as any).n, 0);
});

test('a phone that signs in a second person is marked shared and remembers nobody', async () => {
  const db = await setup();
  const first = await deviceCookieAfterSignIn(db, '', 1, now);
  assert.equal((await findDeviceSignIn(db, tokenFrom(first), now))?.signInId, 1);

  const second = await deviceCookieAfterSignIn(db, tokenFrom(first), 2, now);
  assert.equal(tokenFrom(second), SHARED_DEVICE);
  const third = await deviceCookieAfterSignIn(db, SHARED_DEVICE, 3, now);
  assert.equal(tokenFrom(third), SHARED_DEVICE);
});

test('the cookie lasts until midnight in Adelaide and is HttpOnly', async () => {
  assert.equal(secondsUntilAdelaideMidnight(now), 14 * 3600);
  const header = await deviceCookieAfterSignIn(await setup(), '', 1, now);
  assert.match(header, /^forktree_volunteer=[A-Za-z0-9_-]{43}; Max-Age=50400; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const request = new Request('https://example.com', { headers: { cookie: `a=1; ${DEVICE_COOKIE}=abc=; b=2` } });
  assert.equal(readCookie(request, DEVICE_COOKIE), 'abc=');
});

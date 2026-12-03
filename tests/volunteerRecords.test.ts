import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureVolunteerSchema, syncVolunteerProfiles } from '../src/lib/volunteerDb.ts';
import {
  deleteVolunteer,
  duplicateNameIds,
  findVolunteersByName,
  nameKey,
  nameRegisteredWithOtherPhone,
} from '../src/lib/volunteerRecords.ts';
import { createD1 } from './helpers/d1Shim.ts';

const count = (db: ReturnType<typeof createD1>, sql: string) => (db.sqlite.prepare(sql).get() as any).n as number;

// Two profiles for Nina: one from her registration form, one from a sign-in typed in lower case
// with a different phone number. The registration form's profile also has a visit.
async function setup() {
  const db = createD1();
  await ensureVolunteerSchema(db);
  db.sqlite.exec(`
    CREATE TABLE volunteer_registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, full_name TEXT, preferred_name TEXT, phone TEXT, phone_normalized TEXT,
      email TEXT, address TEXT, emergency_contact_name TEXT, emergency_contact_relationship TEXT,
      emergency_contact_phone TEXT, accessibility_support TEXT, medical_information TEXT
    );
    INSERT INTO volunteer_registrations (full_name, preferred_name, phone, phone_normalized, email, address,
      emergency_contact_name, emergency_contact_relationship, emergency_contact_phone, accessibility_support, medical_information)
    VALUES ('Nina Parkin', '', '0412 000 001', '0412000001', 'nina@example.com', '', '', '', '', '', '');
    INSERT INTO volunteer_sign_ins (full_name, email, email_normalized, phone, phone_normalized, volunteer_date, signed_in_at)
    VALUES
      ('Nina Parkin', '', '', '0412 000 001', '0412000001', '2026-11-20', '2026-11-19T23:00:00.000Z'),
      ('nina parkin', '', '', '0412 000 009', '0412000009', '2026-11-27', '2026-11-26T23:00:00.000Z');
  `);
  await syncVolunteerProfiles(db);
  const ids = db.sqlite.prepare('SELECT id, full_name FROM volunteers ORDER BY id').all() as any[];
  assert.equal(ids.length, 2);
  return { db, real: ids[0].id as number, extra: ids[1].id as number };
}

test('names match ignoring case and spacing', async () => {
  assert.equal(nameKey('  nina   PARKIN '), 'nina parkin');
  const { db, real, extra } = await setup();
  assert.deepEqual((await findVolunteersByName(db, 'NINA parkin')).map((row) => row.id), [real, extra]);
  assert.deepEqual((await findVolunteersByName(db, 'Nina Parkin', real)).map((row) => row.id), [extra]);
  assert.deepEqual([...duplicateNameIds([{ id: 1, full_name: 'Nina Parkin' }, { id: 2, full_name: 'nina parkin' }, { id: 3, full_name: 'Ann' }])], [1, 2]);
});

test('registration duplicate check ignores the same person re-registering with the same phone', async () => {
  const { db } = await setup();
  assert.equal(await nameRegisteredWithOtherPhone(db, 'NINA PARKIN', '0412000001'), false);
  assert.equal(await nameRegisteredWithOtherPhone(db, 'nina parkin', '0499999999'), true);
  assert.equal(await nameRegisteredWithOtherPhone(db, 'Someone New', '0499999999'), false);
});

test('merging a duplicate moves its visits and the sync does not recreate it', async () => {
  const { db, real, extra } = await setup();
  db.sqlite.exec(`INSERT INTO volunteer_scheduled_visits (volunteer_id, visit_date, created_at) VALUES (${extra}, '2026-12-10', 'x')`);

  const result = await deleteVolunteer(db, extra, real);
  assert.equal(result.deleted, true);
  assert.equal(result.movedSignIns, 1);
  await syncVolunteerProfiles(db);

  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteers'), 1);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM volunteer_attendance WHERE volunteer_id = ${real}`), 2);
  assert.equal(count(db, `SELECT COUNT(*) AS n FROM volunteer_scheduled_visits WHERE volunteer_id = ${real}`), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteer_sign_ins'), 2);
});

test('deleting without a merge removes sign-ins, visits and registration forms for good', async () => {
  const { db, real } = await setup();
  db.sqlite.exec(`INSERT INTO volunteer_scheduled_visits (volunteer_id, visit_date, created_at) VALUES (${real}, '2026-12-10', 'x')`);

  const result = await deleteVolunteer(db, real);
  assert.deepEqual(result, { deleted: true, movedSignIns: 0, deletedSignIns: 1, deletedRegistrations: 1 });
  await syncVolunteerProfiles(db);

  const names = (db.sqlite.prepare('SELECT full_name FROM volunteers').all() as any[]).map((row) => row.full_name);
  assert.deepEqual(names, ['nina parkin']);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteer_registrations'), 0);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteer_sign_ins'), 1);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteer_scheduled_visits'), 0);
});

test('merging the registration-form profile into the sign-in one keeps the form and stops it coming back', async () => {
  const { db, real, extra } = await setup();
  await deleteVolunteer(db, real, extra);
  await syncVolunteerProfiles(db);
  const rows = db.sqlite.prepare('SELECT id, registration_id FROM volunteers').all() as any[];
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, extra);
  assert.ok(rows[0].registration_id);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteer_registrations'), 1);
});

test('refuses to merge a profile into itself or a missing profile', async () => {
  const { db, real } = await setup();
  assert.equal((await deleteVolunteer(db, real, real)).deleted, false);
  assert.equal((await deleteVolunteer(db, real, 9999)).deleted, false);
  assert.equal(count(db, 'SELECT COUNT(*) AS n FROM volunteers'), 2);
});

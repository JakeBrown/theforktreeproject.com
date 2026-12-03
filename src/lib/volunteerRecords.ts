import { ensureVolunteerSchema, type D1Database, type D1Statement } from './volunteerDb.ts';

/** Compare names the way a person would: ignore case, accents' composed form and extra spaces. */
export function nameKey(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-AU');
}

export interface NamedVolunteer {
  id: number;
  full_name: string;
  phone: string;
}

/** Profiles whose name matches `name`, ignoring case and spacing. */
export async function findVolunteersByName(
  database: D1Database,
  name: string,
  excludeId?: number
): Promise<NamedVolunteer[]> {
  const key = nameKey(name);
  if (!key) return [];
  await ensureVolunteerSchema(database);
  // A few hundred profiles at most, so compare in JS where Unicode case folding is reliable.
  const result = await database
    .prepare('SELECT id, full_name, phone FROM volunteers ORDER BY id ASC LIMIT 5000')
    .all<NamedVolunteer>();
  return (result.results || []).filter((row) => row.id !== excludeId && nameKey(row.full_name) === key);
}

/**
 * Whether someone with this name (ignoring case and spacing) already has a registration form or
 * profile under a different phone number. Same name and phone is someone updating their details,
 * which the profile sync already keeps to one profile.
 */
export async function nameRegisteredWithOtherPhone(
  database: D1Database,
  name: string,
  phoneNormalized: string
): Promise<boolean> {
  const key = nameKey(name);
  if (!key) return false;
  type Row = { full_name: string; phone_normalized: string };
  const none = { results: [] as Row[] };
  const [registrations, volunteers] = await Promise.all([
    database
      .prepare('SELECT full_name, phone_normalized FROM volunteer_registrations ORDER BY id DESC LIMIT 5000')
      .all<Row>()
      .catch(() => none),
    database
      .prepare('SELECT full_name, phone_normalized FROM volunteers ORDER BY id DESC LIMIT 5000')
      .all<Row>()
      .catch(() => none),
  ]);
  const matches = [...(registrations.results || []), ...(volunteers.results || [])].filter(
    (row) => nameKey(row.full_name) === key
  );
  return matches.length > 0 && !matches.some((row) => phoneNormalized && row.phone_normalized === phoneNormalized);
}

/** Ids of profiles that share a name with another profile, for the "possible duplicate" flag. */
export function duplicateNameIds(rows: Array<{ id: number; full_name: string }>): Set<number> {
  const byKey = new Map<string, number[]>();
  for (const row of rows) {
    const key = nameKey(row.full_name);
    byKey.set(key, [...(byKey.get(key) || []), row.id]);
  }
  return new Set([...byKey.values()].filter((ids) => ids.length > 1).flat());
}

export interface DeleteVolunteerResult {
  deleted: boolean;
  movedSignIns: number;
  deletedSignIns: number;
  deletedRegistrations: number;
}

async function registrationIdsFor(database: D1Database, volunteer: { registration_id: number | null; phone_normalized: string }) {
  const result = await database
    .prepare(
      `SELECT id FROM volunteer_registrations
       WHERE id = ?1 OR (?2 <> '' AND phone_normalized = ?2)`
    )
    .bind(volunteer.registration_id ?? -1, volunteer.phone_normalized)
    .all<{ id: number }>()
    .catch(() => ({ results: [] as { id: number }[] }));
  return (result.results || []).map((row) => row.id);
}

/**
 * Remove a volunteer profile.
 *
 * With `moveToId`, it is a merge: sign-ins, attendance corrections and scheduled visits move to that
 * profile, and their registration forms are kept but no longer create a profile of their own.
 * Without it, the profile is removed together with its sign-ins, scheduled visits and registration
 * forms, so the profile sync cannot bring it back.
 */
export async function deleteVolunteer(
  database: D1Database,
  id: number,
  moveToId: number | null = null,
  now = new Date()
): Promise<DeleteVolunteerResult> {
  await ensureVolunteerSchema(database);
  const empty = { deleted: false, movedSignIns: 0, deletedSignIns: 0, deletedRegistrations: 0 };
  if (moveToId === id) return empty;

  const volunteer = await database
    .prepare('SELECT id, registration_id, phone_normalized FROM volunteers WHERE id = ?1')
    .bind(id)
    .first<{ id: number; registration_id: number | null; phone_normalized: string }>();
  if (!volunteer) return empty;

  if (moveToId !== null) {
    const target = await database
      .prepare('SELECT id, registration_id FROM volunteers WHERE id = ?1')
      .bind(moveToId)
      .first<{ id: number; registration_id: number | null }>();
    if (!target) return empty;
  }

  const signInRows = await database
    .prepare('SELECT sign_in_id FROM volunteer_attendance WHERE volunteer_id = ?1')
    .bind(id)
    .all<{ sign_in_id: number }>();
  const signInIds = (signInRows.results || []).map((row) => row.sign_in_id);
  const registrationIds = await registrationIdsFor(database, volunteer);
  const timestamp = now.toISOString();
  const statements: D1Statement[] = [];

  if (moveToId !== null) {
    statements.push(
      database.prepare('UPDATE volunteer_attendance SET volunteer_id = ?2 WHERE volunteer_id = ?1').bind(id, moveToId),
      database.prepare('UPDATE volunteer_attendance_edits SET volunteer_id = ?2 WHERE volunteer_id = ?1').bind(id, moveToId),
      database.prepare('UPDATE volunteer_scheduled_visits SET volunteer_id = ?2 WHERE volunteer_id = ?1').bind(id, moveToId),
      // Keep the registration visible on the merged profile when it has none of its own.
      database
        .prepare('UPDATE volunteers SET registration_id = ?2, updated_at = ?3 WHERE id = ?1 AND registration_id IS NULL')
        .bind(moveToId, volunteer.registration_id, timestamp)
    );
    for (const registrationId of registrationIds) {
      statements.push(
        database
          .prepare('INSERT OR IGNORE INTO volunteer_suppressed_registrations (registration_id, suppressed_at) VALUES (?1, ?2)')
          .bind(registrationId, timestamp)
      );
    }
  } else {
    for (const signInId of signInIds) {
      statements.push(
        database.prepare('DELETE FROM volunteer_attendance_edits WHERE sign_in_id = ?1').bind(signInId),
        database.prepare('DELETE FROM volunteer_attendance WHERE sign_in_id = ?1').bind(signInId),
        database.prepare('DELETE FROM volunteer_sign_ins WHERE id = ?1').bind(signInId)
      );
    }
    statements.push(database.prepare('DELETE FROM volunteer_scheduled_visits WHERE volunteer_id = ?1').bind(id));
    for (const registrationId of registrationIds) {
      statements.push(
        database.prepare('DELETE FROM volunteer_registration_mailerlite WHERE registration_id = ?1').bind(registrationId),
        database.prepare('DELETE FROM volunteer_registrations WHERE id = ?1').bind(registrationId)
      );
    }
  }

  statements.push(
    database.prepare('DELETE FROM volunteer_photos WHERE volunteer_id = ?1').bind(id),
    database.prepare('DELETE FROM volunteers WHERE id = ?1').bind(id)
  );
  // D1 runs a batch as one transaction, so a failure leaves the profile untouched.
  await database.batch(statements);

  return {
    deleted: true,
    movedSignIns: moveToId !== null ? signInIds.length : 0,
    deletedSignIns: moveToId === null ? signInIds.length : 0,
    deletedRegistrations: moveToId === null ? registrationIds.length : 0,
  };
}

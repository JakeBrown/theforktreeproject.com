-- Registration forms whose volunteer profile an admin deleted or merged, so the runtime profile
-- sync (src/lib/volunteerDb.ts) does not recreate that profile. Idempotent; also applied at runtime.

CREATE TABLE IF NOT EXISTS volunteer_suppressed_registrations (
  registration_id INTEGER PRIMARY KEY,
  suppressed_at TEXT NOT NULL
);

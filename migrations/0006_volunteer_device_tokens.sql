-- One-tap sign-out: hash of a device cookie's token -> today's sign-in (src/lib/volunteerDevice.ts).
-- Idempotent; also applied at runtime.

CREATE TABLE IF NOT EXISTS volunteer_device_tokens (
  token_hash TEXT PRIMARY KEY,
  sign_in_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

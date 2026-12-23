-- Manager sessions are independent of visits. Only hashed session IDs reach D1.
CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS owner_sessions_expiry ON owner_sessions(expires_at);

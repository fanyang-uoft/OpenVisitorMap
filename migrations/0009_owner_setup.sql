-- Only new self-hosted installations use this singleton. No visit data is touched.
CREATE TABLE IF NOT EXISTS owner_setup (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  verifier TEXT NOT NULL
);

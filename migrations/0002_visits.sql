-- Existing daily totals stay intact. They have no recoverable timestamps or networks.
ALTER TABLE daily_views ADD COLUMN last_seen INTEGER;
ALTER TABLE daily_views ADD COLUMN detailed_views INTEGER NOT NULL DEFAULT 0;

CREATE TABLE visit_events (
  id INTEGER PRIMARY KEY,
  site_id TEXT NOT NULL,
  occurred_at INTEGER NOT NULL,
  location TEXT NOT NULL CHECK (json_valid(location)),
  network TEXT
);
CREATE INDEX visit_timeline ON visit_events (site_id, occurred_at DESC, id DESC);

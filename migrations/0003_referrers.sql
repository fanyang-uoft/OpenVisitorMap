-- Empty means direct or unknown, including historical visits without a source.
ALTER TABLE visit_events ADD COLUMN referrer TEXT NOT NULL DEFAULT '';

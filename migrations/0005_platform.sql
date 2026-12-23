-- Old rows and unrecognized platforms stay NULL. No raw headers or versions.
ALTER TABLE visit_events ADD COLUMN os TEXT;
ALTER TABLE visit_events ADD COLUMN browser TEXT;
ALTER TABLE visit_events ADD COLUMN device TEXT;

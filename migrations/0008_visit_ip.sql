-- Only the homepage's opt-in, owner-only feed uses these values.
-- Never mix them into location, the public grouping key. Old rows stay NULL.
ALTER TABLE visit_events ADD COLUMN ip_address TEXT;
ALTER TABLE visit_events ADD COLUMN ip_latitude REAL;
ALTER TABLE visit_events ADD COLUMN ip_longitude REAL;

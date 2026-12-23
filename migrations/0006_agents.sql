-- Only a recognized product family and the counter path, never a raw User-Agent.
ALTER TABLE visit_events ADD COLUMN agent TEXT;
ALTER TABLE visit_events ADD COLUMN via_pixel INTEGER NOT NULL DEFAULT 0 CHECK (via_pixel IN (0, 1));

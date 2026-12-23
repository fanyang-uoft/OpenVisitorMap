-- Keep the external hostname separate from how the page was opened.
-- Older writers still send only ref= and can continue during deployment.
ALTER TABLE visit_events ADD COLUMN navigation TEXT NOT NULL DEFAULT 'navigate'
  CHECK (navigation IN ('navigate', 'reload', 'back_forward', 'unrecorded'));

-- Only a newly configured single-site map starts an IP window. Applying this
-- migration to an existing database never enrolls an owner or changes a visit.
CREATE TABLE visit_ip_window (
  site_id TEXT PRIMARY KEY,
  remaining INTEGER NOT NULL CHECK (remaining >= 0),
  expired_at INTEGER NOT NULL DEFAULT -1,
  expired_id INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TRIGGER start_ip_window AFTER INSERT ON owner_setup
WHEN json_extract(NEW.settings, '$.limitIP') = 1
  AND json_extract(NEW.settings, '$.recordIP') = 1
  AND NOT EXISTS (SELECT 1 FROM visit_events)
BEGIN
  INSERT INTO visit_ip_window (site_id, remaining) VALUES ('homepage', 10000);
END;

-- Count every visit, even one without an address. Once full, seek to the next
-- entry in visit_timeline instead of scanning 10,000 rows on every insert.
CREATE TRIGGER advance_ip_window AFTER INSERT ON visit_events
WHEN EXISTS (SELECT 1 FROM visit_ip_window WHERE site_id = NEW.site_id)
BEGIN
  UPDATE visit_ip_window
  SET (expired_at, expired_id) = (
    SELECT occurred_at, id FROM visit_events
    WHERE site_id = NEW.site_id AND (occurred_at, id) > (expired_at, expired_id)
    ORDER BY occurred_at, id LIMIT 1
  )
  WHERE site_id = NEW.site_id AND remaining = 0
    AND (NEW.occurred_at, NEW.id) > (expired_at, expired_id);

  -- A delayed insert may itself be older than the cutoff. Never expire
  -- another visit in that case. Timestamp ties use the feed's id ordering.
  UPDATE visit_events
  SET ip_address = NULL, ip_latitude = NULL, ip_longitude = NULL
  WHERE id IN (NEW.id, (SELECT expired_id FROM visit_ip_window WHERE site_id = NEW.site_id))
    AND ip_address IS NOT NULL
    AND (occurred_at, id) <= (
      SELECT expired_at, expired_id FROM visit_ip_window WHERE site_id = NEW.site_id
    );

  UPDATE visit_ip_window SET remaining = remaining - 1
  WHERE site_id = NEW.site_id AND remaining > 0;
END;

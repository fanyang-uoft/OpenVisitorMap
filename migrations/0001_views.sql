-- One counter per site, UTC day and coarse location. No visitor identifiers.
CREATE TABLE daily_views (
  site_id  TEXT NOT NULL,
  day      TEXT NOT NULL,
  location TEXT NOT NULL CHECK(json_valid(location)),
  views    INTEGER NOT NULL DEFAULT 1 CHECK(views > 0),
  PRIMARY KEY(site_id, day, location)
) WITHOUT ROWID;

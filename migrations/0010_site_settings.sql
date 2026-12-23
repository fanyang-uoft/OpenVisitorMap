-- Installation settings live with the owner. Unconfigured legacy rows use Worker bindings.
ALTER TABLE owner_setup ADD COLUMN settings TEXT CHECK(settings IS NULL OR json_valid(settings));

CREATE TABLE IF NOT EXISTS atlas_launches (signature TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS atlas_expiry ON atlas_launches(expires);

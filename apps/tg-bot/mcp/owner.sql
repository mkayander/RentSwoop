CREATE TABLE owner_pairing (
  singleton INTEGER PRIMARY KEY CHECK (singleton=1),
  digest TEXT NOT NULL,
  expires_ms INTEGER NOT NULL
);
CREATE TABLE last_exchange (
  grant_type TEXT PRIMARY KEY CHECK (grant_type IN ('authorization_code','refresh_token')),
  recorded_ms INTEGER NOT NULL
);

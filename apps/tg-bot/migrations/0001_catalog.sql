CREATE TABLE IF NOT EXISTS catalog_control (
 workspace TEXT PRIMARY KEY NOT NULL, epoch INTEGER NOT NULL DEFAULT 1,
 mode TEXT NOT NULL DEFAULT 'notion' CHECK(mode IN ('notion','shadow','paused','d1'))
);
CREATE TABLE IF NOT EXISTS catalog_listings (
 workspace TEXT NOT NULL REFERENCES catalog_control(workspace),
 listing TEXT NOT NULL, page TEXT NOT NULL, home TEXT NOT NULL, version INTEGER NOT NULL,
 stage TEXT NOT NULL, first_seen TEXT, payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(workspace,listing), UNIQUE(workspace,page)
);
CREATE INDEX IF NOT EXISTS catalog_stage ON catalog_listings(workspace,stage,first_seen,page);
CREATE INDEX IF NOT EXISTS catalog_home ON catalog_listings(workspace,home);
CREATE TABLE IF NOT EXISTS catalog_events (
 seq INTEGER PRIMARY KEY, workspace TEXT NOT NULL REFERENCES catalog_control(workspace),
 epoch INTEGER NOT NULL, actor TEXT NOT NULL, replay TEXT NOT NULL, command TEXT NOT NULL,
 page TEXT NOT NULL, version INTEGER NOT NULL, home TEXT NOT NULL,
 observed TEXT, ingested INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'EUR',
 snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 UNIQUE(workspace,actor,replay), UNIQUE(workspace,page,version)
);
CREATE TABLE IF NOT EXISTS catalog_reviews (
 workspace TEXT NOT NULL REFERENCES catalog_control(workspace),
 request TEXT NOT NULL, page TEXT NOT NULL, listing TEXT NOT NULL,
 version INTEGER NOT NULL, owner TEXT, state TEXT NOT NULL,
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(workspace,request), UNIQUE(workspace,page)
);
CREATE TABLE IF NOT EXISTS catalog_cursor (
 workspace TEXT NOT NULL REFERENCES catalog_control(workspace),
 stream TEXT NOT NULL, position TEXT, detail TEXT NOT NULL,
 PRIMARY KEY(workspace,stream)
);
CREATE TABLE IF NOT EXISTS catalog_versions (version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO catalog_versions VALUES(1);

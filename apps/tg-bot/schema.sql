CREATE TABLE IF NOT EXISTS alerts (
 listing TEXT PRIMARY KEY, page TEXT UNIQUE NOT NULL, state TEXT NOT NULL,
 created INTEGER NOT NULL, message INTEGER
);
CREATE TABLE IF NOT EXISTS votes (
 update_id INTEGER PRIMARY KEY, page TEXT NOT NULL, who TEXT NOT NULL, rating INTEGER NOT NULL, done INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS verification_batches (
 batch TEXT PRIMARY KEY, created INTEGER NOT NULL, completed INTEGER, message INTEGER
);
CREATE TABLE IF NOT EXISTS verification_requests (
 batch TEXT NOT NULL, page TEXT NOT NULL, listing TEXT NOT NULL,
 submitted INTEGER, checked INTEGER, terminal TEXT, PRIMARY KEY(batch,page)
);
CREATE UNIQUE INDEX IF NOT EXISTS verification_active_page ON verification_requests(page) WHERE terminal IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS verification_active_listing ON verification_requests(listing) WHERE terminal IS NULL;
CREATE TABLE IF NOT EXISTS command_updates (id INTEGER PRIMARY KEY, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS command_messages (message INTEGER PRIMARY KEY, buttons TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS promising_alerts (
 listing TEXT PRIMARY KEY, page TEXT UNIQUE NOT NULL, state TEXT NOT NULL,
 created INTEGER NOT NULL, message INTEGER, room TEXT NOT NULL, day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS promising_day ON promising_alerts(room,day);
CREATE TABLE IF NOT EXISTS scan_history (
 id INTEGER PRIMARY KEY, scheduled INTEGER NOT NULL, started INTEGER NOT NULL,
 version TEXT NOT NULL, finished INTEGER, failure TEXT, inventory TEXT,
 queue TEXT, counts TEXT
);
CREATE INDEX IF NOT EXISTS scan_history_start ON scan_history(started);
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
CREATE TABLE IF NOT EXISTS availability_watch (
 workspace TEXT NOT NULL REFERENCES catalog_control(workspace), watch TEXT NOT NULL,
 home TEXT, observed INTEGER NOT NULL, period INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('available','unavailable')),
 payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(workspace,watch), UNIQUE(workspace,home)
);
CREATE TABLE IF NOT EXISTS availability_claim (
 workspace TEXT NOT NULL, room TEXT NOT NULL, watch TEXT NOT NULL, period INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('sending','sent','review','covered')), message INTEGER,
 PRIMARY KEY(workspace,room,watch,period)
);
CREATE INDEX IF NOT EXISTS catalog_watermark ON catalog_events(workspace,seq);
CREATE TABLE IF NOT EXISTS verification_submission (
 id INTEGER PRIMARY KEY CHECK(id=1), retry_at INTEGER NOT NULL, busy_until INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rental_journal (
  workspace TEXT NOT NULL,
  event TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('Mail','Home')),
  subject TEXT NOT NULL,
  observed TEXT NOT NULL,
  basis TEXT NOT NULL CHECK (basis IN ('Live','Baseline','Review')),
  detail TEXT NOT NULL CHECK (json_valid(detail)),
  PRIMARY KEY (workspace, event)
);
CREATE INDEX IF NOT EXISTS rental_journal_history ON rental_journal (workspace, kind, subject, observed);
CREATE TABLE IF NOT EXISTS rental_backups (
 workspace TEXT NOT NULL, revision INTEGER NOT NULL,
 created INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(workspace,revision)
);
CREATE TABLE IF NOT EXISTS rental_backup_parts (
 workspace TEXT NOT NULL, digest TEXT NOT NULL, part BLOB NOT NULL CHECK(length(part) BETWEEN 1 AND 131072),
 PRIMARY KEY(workspace,digest)
);
CREATE TABLE IF NOT EXISTS owner_decisions (
 revision INTEGER PRIMARY KEY AUTOINCREMENT, installation TEXT NOT NULL,
 home TEXT NOT NULL, update_id INTEGER NOT NULL, created INTEGER NOT NULL,
 choice TEXT NOT NULL CHECK(choice IN ('pursue','pass','undo')),
 reason TEXT CHECK(reason IN ('cost','layout','commute','lease','pets','unavailable')),
 UNIQUE(installation, update_id)
);
CREATE INDEX IF NOT EXISTS owner_decision_history ON owner_decisions(installation, home, revision);
CREATE TABLE IF NOT EXISTS atlas_launches (signature TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS atlas_expiry ON atlas_launches(expires);
CREATE TABLE IF NOT EXISTS rental_access (
 workspace TEXT PRIMARY KEY, client TEXT NOT NULL, mode TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rental_nonces (
 workspace TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(workspace,nonce)
);
CREATE INDEX IF NOT EXISTS rental_nonce_expiry ON rental_nonces(expires);
CREATE INDEX IF NOT EXISTS catalog_review_listing ON catalog_reviews(workspace,listing);

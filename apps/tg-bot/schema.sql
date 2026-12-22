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

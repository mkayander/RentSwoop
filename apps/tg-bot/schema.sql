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

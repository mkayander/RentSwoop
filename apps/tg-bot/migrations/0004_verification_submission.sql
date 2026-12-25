CREATE TABLE IF NOT EXISTS verification_submission (
 id INTEGER PRIMARY KEY CHECK(id=1), retry_at INTEGER NOT NULL, busy_until INTEGER NOT NULL
);

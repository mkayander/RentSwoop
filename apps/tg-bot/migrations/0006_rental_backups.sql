CREATE TABLE IF NOT EXISTS rental_backups (
 workspace TEXT NOT NULL, revision INTEGER NOT NULL,
 created INTEGER NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
 PRIMARY KEY(workspace,revision)
);

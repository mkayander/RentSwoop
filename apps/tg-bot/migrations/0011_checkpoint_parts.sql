CREATE TABLE IF NOT EXISTS rental_backup_parts (
 workspace TEXT NOT NULL, digest TEXT NOT NULL, part BLOB NOT NULL CHECK(length(part) BETWEEN 1 AND 131072),
 PRIMARY KEY(workspace,digest)
);

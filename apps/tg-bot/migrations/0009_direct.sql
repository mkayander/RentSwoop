CREATE TABLE IF NOT EXISTS rental_access (
 workspace TEXT PRIMARY KEY, client TEXT NOT NULL, mode TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rental_nonces (
 workspace TEXT NOT NULL, nonce TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(workspace,nonce)
);
CREATE INDEX IF NOT EXISTS rental_nonce_expiry ON rental_nonces(expires);

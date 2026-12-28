-- Optional isolated journal. No changes to the production catalog or claims.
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

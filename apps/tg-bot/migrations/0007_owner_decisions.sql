CREATE TABLE IF NOT EXISTS owner_decisions (
 revision INTEGER PRIMARY KEY AUTOINCREMENT, installation TEXT NOT NULL,
 home TEXT NOT NULL, update_id INTEGER NOT NULL, created INTEGER NOT NULL,
 choice TEXT NOT NULL CHECK(choice IN ('pursue','pass','undo')),
 reason TEXT CHECK(reason IN ('cost','layout','commute','lease','pets','unavailable')),
 UNIQUE(installation, update_id)
);
CREATE INDEX IF NOT EXISTS owner_decision_history ON owner_decisions(installation, home, revision);

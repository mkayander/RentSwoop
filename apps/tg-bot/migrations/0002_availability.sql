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

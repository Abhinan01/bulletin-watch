-- One shared browser allowance and crawler policy for the public State documents.
CREATE TABLE state_browser (
  id INTEGER PRIMARY KEY CHECK(id=1),
  day TEXT NOT NULL,
  used_ms INTEGER NOT NULL,
  retry_at INTEGER NOT NULL,
  robots TEXT NOT NULL,
  rules_until INTEGER NOT NULL
);

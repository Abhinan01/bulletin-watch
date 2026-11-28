CREATE TABLE source_check (
  id INTEGER PRIMARY KEY CHECK(id=1),
  attempted_at INTEGER NOT NULL,
  outcome TEXT NOT NULL
);

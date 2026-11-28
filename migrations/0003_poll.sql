CREATE TABLE http_cache (
  url TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  etag TEXT,
  modified TEXT,
  valid_until INTEGER NOT NULL
);
CREATE TABLE host_backoff (origin TEXT PRIMARY KEY, until_ms INTEGER NOT NULL);
ALTER TABLE revisions ADD COLUMN prior_month TEXT;
ALTER TABLE revisions ADD COLUMN checked_at TEXT;

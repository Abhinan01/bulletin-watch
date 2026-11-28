CREATE TABLE publication (
  id INTEGER PRIMARY KEY CHECK(id=1),
  checked_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE TABLE subscriptions (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  pref_group TEXT NOT NULL,
  category TEXT NOT NULL,
  area TEXT NOT NULL,
  manual INTEGER NOT NULL CHECK(manual IN (0,1)),
  path TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  confirmed_at INTEGER,
  requested_at INTEGER NOT NULL,
  UNIQUE(email,pref_group,category,area,manual,path)
);
CREATE INDEX subscription_requests ON subscriptions(requested_at);
CREATE INDEX subscription_pending ON subscriptions(confirmed_at,requested_at);
CREATE TABLE revisions (
  id INTEGER PRIMARY KEY,
  month TEXT NOT NULL,
  edition TEXT NOT NULL,
  previous TEXT,
  created INTEGER NOT NULL,
  cursor INTEGER NOT NULL DEFAULT 0,
  done INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX revision_pending ON revisions(done,id);
CREATE TABLE mail (
  id INTEGER PRIMARY KEY,
  subscriber INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  available INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  UNIQUE(subscriber,event)
);
CREATE INDEX mail_ready ON mail(available,id);
CREATE TABLE daily_usage (day TEXT PRIMARY KEY, sends INTEGER NOT NULL);

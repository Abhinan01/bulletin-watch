-- Preserve selections and delivery state without copying old raw tokens or message bodies.
CREATE TABLE private_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  pref_group TEXT NOT NULL,
  category TEXT NOT NULL,
  area TEXT NOT NULL,
  manual INTEGER NOT NULL CHECK(manual IN (0,1)),
  path TEXT NOT NULL,
  confirmed_at INTEGER,
  requested_at INTEGER NOT NULL,
  changed_at INTEGER NOT NULL DEFAULT 0,
  consent_version TEXT NOT NULL,
  UNIQUE(email,pref_group,category,area,manual,path)
);
INSERT INTO private_subscriptions SELECT id,email,pref_group,category,area,manual,path,
  confirmed_at,requested_at,changed_at,'legacy' FROM subscriptions;

CREATE TABLE private_mail (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber INTEGER NOT NULL REFERENCES private_subscriptions(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  available INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  delivery_key TEXT,
  sent_at INTEGER,
  delivery_uncertain_at INTEGER,
  delivery_started_at INTEGER,
  UNIQUE(subscriber,event)
);
-- Old pending confirmations used a link format that is now invalid. A new request can replace them.
INSERT INTO private_mail SELECT id,subscriber,event,available,attempts,delivery_key,sent_at,
  delivery_uncertain_at,delivery_started_at FROM mail
  WHERE event!='confirm' OR sent_at IS NOT NULL OR delivery_uncertain_at IS NOT NULL;
DROP TABLE mail;
DROP TABLE subscriptions;
ALTER TABLE private_subscriptions RENAME TO subscriptions;
ALTER TABLE private_mail RENAME TO mail;
CREATE INDEX subscription_pending ON subscriptions(confirmed_at,requested_at);
CREATE INDEX mail_ready ON mail(available,id);
CREATE INDEX mail_receipt_age ON mail(sent_at);
CREATE INDEX mail_uncertain_age ON mail(delivery_uncertain_at);

CREATE TABLE subscription_links (
  digest TEXT PRIMARY KEY,
  subscriber INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('confirm','manage')),
  expires_at INTEGER NOT NULL
);
CREATE INDEX subscription_links_owner ON subscription_links(subscriber,purpose);
CREATE INDEX subscription_links_expiry ON subscription_links(expires_at);

CREATE TABLE signup_cooldown (
  email_key TEXT PRIMARY KEY,
  requested_at INTEGER NOT NULL,
  grant_id TEXT NOT NULL
);
CREATE INDEX signup_cooldown_time ON signup_cooldown(requested_at);

CREATE TRIGGER consume_confirmation AFTER UPDATE OF confirmed_at ON subscriptions
WHEN OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL
BEGIN
  DELETE FROM subscription_links WHERE subscriber=NEW.id AND purpose='confirm';
END;

CREATE TABLE edition_history(month TEXT PRIMARY KEY,edition TEXT NOT NULL);
INSERT OR IGNORE INTO edition_history
  SELECT json_extract(value,'$.month'),value FROM publication,json_each(publication.payload,'$.editions');
UPDATE mail SET sent_at=unixepoch()*1000 WHERE sent_at IS NULL AND body='' AND available=9007199254740991;
CREATE INDEX mail_receipt_age ON mail(sent_at);

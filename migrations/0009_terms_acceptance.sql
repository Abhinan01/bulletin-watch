-- Earlier subscribers keep their original consent record.
-- For new requests, requested_at is the time this version was accepted.
ALTER TABLE subscriptions ADD COLUMN terms_version TEXT;

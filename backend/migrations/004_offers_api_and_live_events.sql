-- Offer list API and live updates.

-- Name search uses ILIKE '%term%'. A plain B-tree cannot serve a leading wildcard; a
-- trigram GIN index can (pg_trgm ships with Postgres and is a trusted extension).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX offers_name_trgm_idx ON offers USING gin (name gin_trgm_ops);

-- Keyset pagination walks (opens_at, id) in both directions; id breaks ties.
DROP INDEX offers_opens_at_idx;
CREATE INDEX offers_opens_at_id_idx ON offers (opens_at, id);

-- Live events. NOTIFY is transactional: it is delivered only after the transaction commits
-- and dropped on rollback, to every backend that LISTENs (any number of instances).
-- Triggers emit them, so every write path (reserve, sweeper, webhook, future admin edits)
-- notifies without the application having to remember to. Payloads carry ids only; the
-- listener reads the committed state itself.

CREATE FUNCTION notify_offer_stock() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('offer_stock', NEW.id::text);
  RETURN NULL;
END;
$$;

CREATE TRIGGER offers_stock_notify
  AFTER UPDATE OF stock, reserved, sold ON offers
  FOR EACH ROW
  WHEN (OLD.stock IS DISTINCT FROM NEW.stock
        OR OLD.reserved IS DISTINCT FROM NEW.reserved
        OR OLD.sold IS DISTINCT FROM NEW.sold)
  EXECUTE FUNCTION notify_offer_stock();

CREATE FUNCTION notify_payment_status() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify(
    'payment_status',
    json_build_object('paymentId', NEW.id, 'playerId', NEW.player_id)::text
  );
  RETURN NULL;
END;
$$;

CREATE TRIGGER payments_status_notify
  AFTER UPDATE OF status ON payments
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION notify_payment_status();

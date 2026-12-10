-- Minimal admin: a role on accounts, who created a drop, and a live event for new drops.

-- Every account is a player unless it is explicitly an admin. Checked on the server for
-- every admin route; the client only uses it to show or hide the admin page.
ALTER TABLE players
  ADD COLUMN role text NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'admin'));

-- Audit: which admin created a drop (NULL for seeded drops).
ALTER TABLE offers
  ADD COLUMN created_by uuid REFERENCES players(id);

-- The admin's order list: all orders, newest first, keyset-paginated on (created_at, id).
CREATE INDEX orders_created_idx ON orders (created_at DESC, id DESC);

-- A new drop must reach players without a reload. The stock trigger fires on UPDATE only, so
-- an INSERT gets its own notification. Like every NOTIFY it is delivered after commit, to
-- every backend instance, and dropped if the insert rolls back.
CREATE FUNCTION notify_offer_created() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('offer_created', NEW.id::text);
  RETURN NULL;
END;
$$;

CREATE TRIGGER offers_created_notify
  AFTER INSERT ON offers
  FOR EACH ROW
  EXECUTE FUNCTION notify_offer_created();

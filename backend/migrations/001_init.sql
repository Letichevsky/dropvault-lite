-- DropVault Lite: initial schema.
--
-- Time rule: no column defaults to NOW(). Every timestamp is written by the
-- application from the injected Clock, so tests fully control time.

-- Image columns hold root-relative URLs of static files served by the frontend
-- (frontend/public/images). The pattern check keeps them same-origin static paths,
-- so a stored value can never become e.g. a javascript: or third-party URL.
CREATE TABLE games (
  id        text PRIMARY KEY,           -- slug, e.g. 'street-kings'
  name      text NOT NULL UNIQUE,
  cover_url text NOT NULL CHECK (cover_url ~ '^/images/[a-z0-9/_-]+\.(jpg|png|webp)$')
);

CREATE TABLE players (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL UNIQUE,
  display_name  text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL
);

-- Opaque session tokens. Only a SHA-256 hash of the token is stored, so a DB leak
-- does not leak usable sessions.
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  player_id  uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_player_idx ON sessions (player_id);

-- Pooled stock: N identical units per offer.
-- reserved = units held by active reservations, sold = units in confirmed orders.
-- The CHECK constraints are the second line of defense: even a buggy query cannot
-- commit a state where stock goes negative or sold + reserved exceeds stock.
CREATE TABLE offers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     text NOT NULL REFERENCES games(id),
  name        text NOT NULL,
  category    text NOT NULL CHECK (category IN ('currency_pack', 'skin', 'bundle')),
  price_cents integer NOT NULL CHECK (price_cents > 0),
  -- Single car (skin) and line-up (bundle) offers have art; currency packs get a
  -- drawn coin icon in the frontend, so their image is NULL.
  image_url   text CHECK (image_url ~ '^/images/[a-z0-9/_-]+\.(jpg|png|webp)$'),
  opens_at    timestamptz NOT NULL,
  stock       integer NOT NULL CHECK (stock >= 0),
  reserved    integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  sold        integer NOT NULL DEFAULT 0 CHECK (sold >= 0),
  created_at  timestamptz NOT NULL,
  CONSTRAINT offers_no_oversell CHECK (sold + reserved <= stock),
  CONSTRAINT offers_art_required CHECK (category = 'currency_pack' OR image_url IS NOT NULL)
);
CREATE INDEX offers_game_idx ON offers (game_id);
CREATE INDEX offers_opens_at_idx ON offers (opens_at);

-- A reservation holds 1-3 units of one offer until expires_at.
-- status: active -> completed (paid in time) | expired (window ended, units returned).
CREATE TABLE reservations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  offer_id    uuid NOT NULL REFERENCES offers(id),
  player_id   uuid NOT NULL REFERENCES players(id),
  quantity    integer NOT NULL CHECK (quantity BETWEEN 1 AND 3),
  status      text NOT NULL CHECK (status IN ('active', 'completed', 'expired')),
  created_at  timestamptz NOT NULL,
  expires_at  timestamptz NOT NULL,
  closed_at   timestamptz,
  CHECK (expires_at > created_at),
  CHECK ((status = 'active') = (closed_at IS NULL))
);
-- Used by lazy expiry and the sweeper: find active reservations past their window.
CREATE INDEX reservations_active_expiry_idx ON reservations (offer_id, expires_at)
  WHERE status = 'active';
CREATE INDEX reservations_player_idx ON reservations (player_id);

-- One payment attempt per reservation. The id is what the mock provider receives.
CREATE TABLE payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id uuid NOT NULL UNIQUE REFERENCES reservations(id),
  player_id      uuid NOT NULL REFERENCES players(id),
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  status         text NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
  created_at     timestamptz NOT NULL,
  updated_at     timestamptz NOT NULL
);

-- Webhook de-duplication: the provider's event id can be inserted only once.
CREATE TABLE webhook_events (
  event_id    text PRIMARY KEY,
  payment_id  uuid NOT NULL REFERENCES payments(id),
  type        text NOT NULL,
  payload     jsonb NOT NULL,
  received_at timestamptz NOT NULL
);

-- Orders exist only after a succeeded webhook.
-- confirmed       = units taken (sold), purchase complete.
-- refund_required = paid, but the reservation had expired and no free stock was left.
-- UNIQUE(reservation_id) and UNIQUE(payment_id) make a second order for the same
-- payment impossible, even if de-duplication by event id were bypassed.
CREATE TABLE orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id      uuid NOT NULL REFERENCES players(id),
  offer_id       uuid NOT NULL REFERENCES offers(id),
  reservation_id uuid NOT NULL UNIQUE REFERENCES reservations(id),
  payment_id     uuid NOT NULL UNIQUE REFERENCES payments(id),
  quantity       integer NOT NULL CHECK (quantity BETWEEN 1 AND 3),
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  status         text NOT NULL CHECK (status IN ('confirmed', 'refund_required')),
  created_at     timestamptz NOT NULL
);
CREATE INDEX orders_player_idx ON orders (player_id, created_at DESC);

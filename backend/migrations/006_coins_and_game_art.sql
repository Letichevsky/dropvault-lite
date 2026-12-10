-- Data the store frontend needs, served by the API so the frontend never hard-codes games.

-- Game art. cover = picker tile (backdrop + large logo), logo = transparent logo for card
-- badges, backdrop = empty game backdrop (coin pack cards), coin = the game's currency coin.
ALTER TABLE games
  ADD COLUMN logo_url text,
  ADD COLUMN backdrop_url text,
  ADD COLUMN coin_url text;

-- One-time backfill for games created before this migration (the seeded ones), using the
-- naming convention of the bundled files in frontend/public/images/games.
UPDATE games SET
  cover_url    = '/images/games/' || id || '-tile.jpg',
  logo_url     = '/images/games/' || id || '-logo.svg',
  backdrop_url = '/images/games/' || id || '-backdrop.jpg',
  coin_url     = '/images/games/' || id || '-coin.svg';

-- SVG is allowed only for logos and coins, which are bundled static files shown through
-- <img> (scripts inside an SVG do not run there; nginx also serves SVG with a strict CSP).
ALTER TABLE games
  ALTER COLUMN logo_url SET NOT NULL,
  ALTER COLUMN backdrop_url SET NOT NULL,
  ALTER COLUMN coin_url SET NOT NULL,
  ADD CONSTRAINT games_logo_url_check CHECK (logo_url ~ '^/images/[a-z0-9/_-]+\.svg$'),
  ADD CONSTRAINT games_coin_url_check CHECK (coin_url ~ '^/images/[a-z0-9/_-]+\.svg$'),
  ADD CONSTRAINT games_backdrop_url_check CHECK (backdrop_url ~ '^/images/[a-z0-9/_-]+\.(jpg|png|webp)$');

-- Coins: for a currency pack the amount in the pack (required); for a bundle optional bonus
-- coins; a single car (skin) has none. Display data: there is no player wallet.
ALTER TABLE offers ADD COLUMN coins integer CHECK (coins > 0);

-- One-time backfill for currency packs created before this migration: their names start
-- with the amount ("1200 Nitro Coins"). The constraint below fails loudly if one does not.
UPDATE offers
   SET coins = substring(name FROM '^([0-9]+) ')::int
 WHERE category = 'currency_pack' AND coins IS NULL;

ALTER TABLE offers ADD CONSTRAINT offers_coins_by_category CHECK (
  (category = 'currency_pack' AND coins IS NOT NULL)
  OR category = 'bundle'
  OR (category = 'skin' AND coins IS NULL)
);

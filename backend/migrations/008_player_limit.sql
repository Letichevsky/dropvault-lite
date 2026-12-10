-- Per-player purchase limit: at most 3 units of one offer per player, counting the active
-- reservation and confirmed orders. Checked under the offer lock (reserve and the late
-- webhook); this index makes the count a short index lookup per (player, offer).
CREATE INDEX orders_player_offer_idx ON orders (player_id, offer_id) WHERE status = 'confirmed';

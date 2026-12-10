-- A player may hold at most one active reservation per offer.
--
-- Without this, a player could stack reservations of 3 units each and hoard a drop,
-- and a double-clicked "Reserve" would hold units twice. It also stops a player from
-- side-stepping "a reservation cannot be extended or renewed" by opening a new one
-- before the old one ends. Once a reservation is closed (completed or expired) it
-- leaves the index, so the player can reserve again.
CREATE UNIQUE INDEX reservations_one_active_per_player
  ON reservations (offer_id, player_id)
  WHERE status = 'active';

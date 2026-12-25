-- A concurrent first launch reserves the mapping before creating its player.
-- The FK is checked at commit, once the player and save have both been written.
CREATE TABLE linyan_players (
  game_id TEXT NOT NULL,
  open_id TEXT NOT NULL,
  player_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (game_id, open_id)
);

-- Shared across API processes. No plaintext entrance codes or tickets are stored.
CREATE TABLE linyan_grants (
  game_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('nonce', 'session', 'ticket')),
  digest TEXT NOT NULL,
  player_id TEXT REFERENCES players(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (game_id, kind, digest),
  CHECK ((kind = 'session') = (player_id IS NOT NULL))
);
CREATE INDEX linyan_grants_expiry ON linyan_grants (expires_at);

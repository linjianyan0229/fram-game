-- PostgreSQL 16. Numeric values exposed by the protocol must fit a JS safe integer.
CREATE TABLE IF NOT EXISTS players (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  nickname TEXT NOT NULL,
  avatar_id TEXT NOT NULL DEFAULT 'merchant_captain',
  coins BIGINT NOT NULL DEFAULT 500 CHECK (coins BETWEEN 0 AND 9007199254740991),
  total_earned BIGINT NOT NULL DEFAULT 0 CHECK (total_earned BETWEEN 0 AND 9007199254740991),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level BETWEEN 1 AND 8),
  xp BIGINT NOT NULL DEFAULT 0 CHECK (xp BETWEEN 0 AND 9007199254740991),
  islands_owned INTEGER NOT NULL DEFAULT 1 CHECK (islands_owned BETWEEN 1 AND 4),
  max_island_tier INTEGER NOT NULL DEFAULT 1 CHECK (max_island_tier BETWEEN 1 AND 4),
  pirates_defeated BIGINT NOT NULL DEFAULT 0 CHECK (pirates_defeated BETWEEN 0 AND 9007199254740991),
  island_founded_at BIGINT NOT NULL CHECK (island_founded_at BETWEEN 0 AND 9007199254740991),
  best_survival_seconds BIGINT NOT NULL DEFAULT 0 CHECK (best_survival_seconds BETWEEN 0 AND 9007199254740991),
  island_fallen_at BIGINT CHECK (island_fallen_at BETWEEN 0 AND 9007199254740991),
  island_falls_count BIGINT NOT NULL DEFAULT 0 CHECK (island_falls_count BETWEEN 0 AND 9007199254740991),
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  updated_at BIGINT NOT NULL CHECK (updated_at BETWEEN 0 AND 9007199254740991)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_players_username_lower ON players (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_players_coins ON players (coins DESC, total_earned DESC, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_players_total_earned ON players (total_earned DESC, coins DESC, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_players_level ON players (level DESC, xp DESC, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_players_survival_best ON players (best_survival_seconds DESC, pirates_defeated DESC, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_players_survival_live ON players (island_founded_at ASC, pirates_defeated DESC, created_at ASC, id ASC) WHERE island_fallen_at IS NULL;

CREATE TABLE IF NOT EXISTS player_saves (
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode = 'online'),
  save_blob JSONB NOT NULL CHECK (jsonb_typeof(save_blob) = 'object'),
  save_version BIGINT NOT NULL DEFAULT 1 CHECK (save_version BETWEEN 1 AND 9007199254740991),
  revision BIGINT NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
  last_sync_at BIGINT NOT NULL CHECK (last_sync_at BETWEEN 0 AND 9007199254740991),
  coin_credit DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (coin_credit >= 0 AND coin_credit < 'Infinity'::float8),
  item_credit_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (player_id, mode)
);
CREATE TABLE IF NOT EXISTS market_listings (
  id TEXT PRIMARY KEY,
  seller_id TEXT NOT NULL REFERENCES players(id),
  seller_nickname TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('produce', 'fruit', 'golden', 'equipment')),
  item_id TEXT NOT NULL,
  item_payload JSONB,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price BIGINT NOT NULL CHECK (unit_price BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sold', 'cancelled', 'expired')),
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  expires_at BIGINT NOT NULL CHECK (expires_at BETWEEN 0 AND 9007199254740991),
  CHECK (quantity::numeric * unit_price <= 9007199254740991)
);
CREATE INDEX IF NOT EXISTS idx_listings_active ON market_listings (status, category, item_id, unit_price ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_listings_seller ON market_listings (seller_id, status);
CREATE INDEX IF NOT EXISTS idx_listings_expiring ON market_listings (expires_at) WHERE status = 'active';
CREATE TABLE IF NOT EXISTS player_mail (
  id TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id),
  kind TEXT NOT NULL CHECK (kind IN ('sale_payout', 'listing_expired', 'system_reward')),
  title TEXT NOT NULL,
  coins BIGINT NOT NULL DEFAULT 0 CHECK (coins BETWEEN 0 AND 9007199254740991),
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items_json) = 'array'),
  claimed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX IF NOT EXISTS idx_player_mail_unclaimed ON player_mail (player_id, claimed ASC, created_at DESC);
CREATE TABLE IF NOT EXISTS market_transactions (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL UNIQUE REFERENCES market_listings(id),
  buyer_id TEXT NOT NULL REFERENCES players(id),
  seller_id TEXT NOT NULL REFERENCES players(id),
  gross BIGINT NOT NULL CHECK (gross BETWEEN 1 AND 9007199254740991),
  tax BIGINT NOT NULL CHECK (tax BETWEEN 0 AND 9007199254740991),
  net BIGINT NOT NULL CHECK (net BETWEEN 0 AND 9007199254740991),
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  CHECK (gross = tax + net)
);
CREATE TABLE IF NOT EXISTS save_audit (
  id BIGSERIAL PRIMARY KEY,
  player_id TEXT,
  code TEXT NOT NULL,
  details JSONB NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991)
);
CREATE INDEX IF NOT EXISTS idx_save_audit_player_time ON save_audit (player_id, created_at DESC);

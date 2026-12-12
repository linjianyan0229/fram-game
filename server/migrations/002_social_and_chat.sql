-- 002_social_and_chat.sql: Friends, Blocks, World/Friends/DM Chat & Unread Cursors

CREATE TABLE IF NOT EXISTS friend_requests (
  id             TEXT PRIMARY KEY,
  from_player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  to_player_id   TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  message        TEXT NOT NULL DEFAULT '' CHECK (char_length(message) <= 60),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at     BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  updated_at     BIGINT NOT NULL CHECK (updated_at BETWEEN 0 AND 9007199254740991),
  CHECK (from_player_id <> to_player_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending_pair
  ON friend_requests (from_player_id, to_player_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_friend_requests_to_status
  ON friend_requests (to_player_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS friendships (
  player_a_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_b_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at  BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (player_a_id, player_b_id),
  CHECK (player_a_id < player_b_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships (player_b_id);

CREATE TABLE IF NOT EXISTS player_blocks (
  blocker_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id              BIGSERIAL PRIMARY KEY,
  channel         TEXT NOT NULL CHECK (channel IN ('world', 'friends', 'dm')),
  sender_id       TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  sender_nickname TEXT NOT NULL,
  sender_avatar   TEXT NOT NULL DEFAULT 'merchant_captain',
  sender_level    INTEGER NOT NULL DEFAULT 1 CHECK (sender_level BETWEEN 1 AND 8),
  recipient_id    TEXT REFERENCES players(id) ON DELETE CASCADE,
  content         TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 300),
  payload         JSONB,
  created_at      BIGINT NOT NULL CHECK (created_at BETWEEN 0 AND 9007199254740991),
  CHECK (
    (channel = 'dm' AND recipient_id IS NOT NULL AND recipient_id <> sender_id)
    OR (channel <> 'dm' AND recipient_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_chat_world
  ON chat_messages (id DESC)
  WHERE channel = 'world';

CREATE INDEX IF NOT EXISTS idx_chat_friends
  ON chat_messages (sender_id, id DESC)
  WHERE channel = 'friends';

CREATE INDEX IF NOT EXISTS idx_chat_dm_pair
  ON chat_messages (LEAST(sender_id, recipient_id), GREATEST(sender_id, recipient_id), id DESC)
  WHERE channel = 'dm';

CREATE INDEX IF NOT EXISTS idx_chat_dm_recipient
  ON chat_messages (recipient_id, id DESC)
  WHERE channel = 'dm';

CREATE TABLE IF NOT EXISTS chat_read_cursors (
  player_id            TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  conversation_key     TEXT NOT NULL,
  last_read_message_id BIGINT NOT NULL DEFAULT 0 CHECK (last_read_message_id BETWEEN 0 AND 9007199254740991),
  updated_at           BIGINT NOT NULL CHECK (updated_at BETWEEN 0 AND 9007199254740991),
  PRIMARY KEY (player_id, conversation_key)
);

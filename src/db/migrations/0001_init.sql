-- CheckersMate backend schema: the read index (matches, moves,
-- players, rating updates), indexer bookkeeping (cursor,
-- processed events), and bot game sessions. The contract is the
-- source of truth for every row here except bot_games.

CREATE TABLE matches (
  match_id BIGINT PRIMARY KEY,
  creator TEXT NOT NULL,
  -- Named opponent on a direct challenge; the acceptor once Active.
  opponent TEXT,
  -- Read from get_match after match_created; null until then.
  variant TEXT CHECK (variant IN (
    'English', 'International', 'Brazilian', 'Russian',
    'Pool', 'Italian', 'Spanish', 'Turkish'
  )),
  stake BIGINT NOT NULL,
  seconds_per_move BIGINT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Open'
    CHECK (status IN ('Open', 'Active', 'Finished', 'Cancelled')),
  winner TEXT,
  finish_reason TEXT
    CHECK (finish_reason IN ('win', 'draw', 'resign', 'timeout')),
  finished_tx_hash TEXT,
  board BYTEA,
  move_deadline BIGINT,
  move_count INTEGER NOT NULL DEFAULT 0,
  draw_offered_by TEXT,
  draw_offered_at_move INTEGER,
  created_ledger BIGINT NOT NULL,
  updated_ledger BIGINT NOT NULL
);
CREATE INDEX matches_open_idx ON matches (status, created_ledger DESC);
CREATE INDEX matches_creator_idx ON matches (creator);
CREATE INDEX matches_opponent_idx ON matches (opponent);

CREATE TABLE moves (
  match_id BIGINT NOT NULL REFERENCES matches (match_id),
  player TEXT NOT NULL,
  path JSONB NOT NULL,
  -- Text form of path, for the reorg dedupe key below.
  path_text TEXT NOT NULL,
  ledger BIGINT NOT NULL,
  tx_hash TEXT NOT NULL,
  event_index INTEGER NOT NULL,
  PRIMARY KEY (ledger, tx_hash, event_index),
  -- A reorged ledger replays the same move under a new tx hash;
  -- the same match, ledger, player, and path is the same move.
  UNIQUE (match_id, ledger, player, path_text)
);
CREATE INDEX moves_match_idx ON moves (match_id, ledger);

CREATE TABLE players (
  address TEXT PRIMARY KEY,
  rating INTEGER NOT NULL DEFAULT 1000,
  wins INTEGER NOT NULL DEFAULT 0,
  losses INTEGER NOT NULL DEFAULT 0,
  draws INTEGER NOT NULL DEFAULT 0,
  matches_played INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX players_rating_idx ON players (rating DESC);

-- rating_updated events carry no match id; they share the
-- settlement transaction with match_finished, so the tx hash is
-- the join key for a match's rating changes.
CREATE TABLE rating_updates (
  tx_hash TEXT NOT NULL,
  player TEXT NOT NULL,
  old_rating INTEGER NOT NULL,
  new_rating INTEGER NOT NULL,
  PRIMARY KEY (tx_hash, player)
);

-- One row per contract event applied. The indexer inserts here
-- in the same transaction as the handler's writes, so a crash
-- mid-batch reprocesses the batch and changes nothing.
CREATE TABLE processed_events (
  ledger BIGINT NOT NULL,
  tx_hash TEXT NOT NULL,
  event_index INTEGER NOT NULL,
  PRIMARY KEY (ledger, tx_hash, event_index)
);

CREATE TABLE indexer_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cursor TEXT,
  latest_ledger BIGINT NOT NULL DEFAULT 0,
  rpc_latest_ledger BIGINT NOT NULL DEFAULT 0,
  gap TEXT
);

CREATE TABLE bot_games (
  id TEXT PRIMARY KEY,
  variant TEXT NOT NULL CHECK (variant IN (
    'English', 'International', 'Brazilian', 'Russian',
    'Pool', 'Italian', 'Spanish', 'Turkish'
  )),
  band INTEGER NOT NULL CHECK (band IN (1000, 1200, 1400, 1600, 1800)),
  board BYTEA NOT NULL,
  turn TEXT NOT NULL CHECK (turn IN ('light', 'dark')),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'finished')),
  winner TEXT CHECK (winner IN ('light', 'dark')),
  last_bot_move JSONB,
  move_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

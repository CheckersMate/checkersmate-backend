-- Key processed events and moves by the raw RPC event id. The
-- id is the stable per-event identity; deriving an index from
-- its TOID low bits can collide for two events emitted by one
-- operation (match_finished plus two rating_updated).

ALTER TABLE processed_events ADD COLUMN event_id TEXT;
UPDATE processed_events
   SET event_id = ledger::text || '-' || tx_hash || '-' || event_index::text;
ALTER TABLE processed_events ALTER COLUMN event_id SET NOT NULL;
ALTER TABLE processed_events DROP CONSTRAINT processed_events_pkey;
ALTER TABLE processed_events ADD PRIMARY KEY (event_id);
ALTER TABLE processed_events DROP COLUMN event_index;

ALTER TABLE moves ADD COLUMN event_id TEXT;
UPDATE moves
   SET event_id = ledger::text || '-' || tx_hash || '-' || event_index::text;
ALTER TABLE moves ALTER COLUMN event_id SET NOT NULL;
ALTER TABLE moves DROP CONSTRAINT moves_pkey;
ALTER TABLE moves ADD PRIMARY KEY (event_id);
ALTER TABLE moves DROP COLUMN event_index;

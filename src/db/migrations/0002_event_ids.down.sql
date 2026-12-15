ALTER TABLE moves ADD COLUMN event_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE moves DROP CONSTRAINT moves_pkey;
ALTER TABLE moves ADD PRIMARY KEY (ledger, tx_hash, event_index);
ALTER TABLE moves DROP COLUMN event_id;

ALTER TABLE processed_events ADD COLUMN event_index INTEGER NOT NULL DEFAULT 0;
ALTER TABLE processed_events DROP CONSTRAINT processed_events_pkey;
ALTER TABLE processed_events ADD PRIMARY KEY (ledger, tx_hash, event_index);
ALTER TABLE processed_events DROP COLUMN event_id;

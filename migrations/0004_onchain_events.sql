-- Public on-chain observations received from a configured Helius webhook.
-- Payloads are intentionally minimized; signatures are deduplicated.
CREATE TABLE IF NOT EXISTS onchain_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  signature TEXT NOT NULL UNIQUE,
  block_time INTEGER,
  event_type TEXT,
  fee_payer TEXT,
  source TEXT NOT NULL DEFAULT 'helius',
  token_transfers_json TEXT NOT NULL DEFAULT '[]',
  native_transfers_json TEXT NOT NULL DEFAULT '[]',
  account_keys_json TEXT NOT NULL DEFAULT '[]',
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_onchain_events_block_time ON onchain_events(block_time DESC);
CREATE INDEX IF NOT EXISTS idx_onchain_events_fee_payer ON onchain_events(fee_payer);

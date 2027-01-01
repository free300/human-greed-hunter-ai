CREATE TABLE IF NOT EXISTS signal_observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_key TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  entry_price REAL NOT NULL,
  early_score INTEGER NOT NULL,
  agent_score INTEGER NOT NULL,
  return_5m REAL,
  return_15m REAL,
  return_30m REAL,
  return_60m REAL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_signal_pending ON signal_observations(observed_at, return_5m, return_15m, return_30m, return_60m);

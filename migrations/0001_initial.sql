CREATE TABLE IF NOT EXISTS engine_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  running INTEGER NOT NULL DEFAULT 0,
  balance REAL NOT NULL DEFAULT 50,
  realized REAL NOT NULL DEFAULT 0,
  daily_loss REAL NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  last_scan TEXT,
  last_error TEXT
);
CREATE TABLE IF NOT EXISTS paper_positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  entry_price REAL NOT NULL,
  last_price REAL NOT NULL,
  units REAL NOT NULL,
  stake REAL NOT NULL,
  opened_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(chain, address)
);
CREATE TABLE IF NOT EXISTS paper_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  entry_price REAL NOT NULL,
  exit_price REAL NOT NULL,
  stake REAL NOT NULL,
  pnl REAL NOT NULL,
  reason TEXT NOT NULL,
  closed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS paper_seen (
  token_key TEXT PRIMARY KEY,
  first_seen TEXT NOT NULL
);

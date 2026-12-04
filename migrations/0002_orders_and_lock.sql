-- Lock agar dua cycle tidak jalan bersamaan
ALTER TABLE engine_state ADD COLUMN lock_until TEXT;

-- Waktu buka posisi disimpan di riwayat trade (untuk durasi hold di laporan)
ALTER TABLE paper_trades ADD COLUMN opened_at TEXT;

-- Log semua transaksi simulasi: setiap BUY dan SELL
CREATE TABLE IF NOT EXISTS paper_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  chain TEXT NOT NULL,
  address TEXT NOT NULL,
  symbol TEXT NOT NULL,
  price REAL NOT NULL,
  units REAL NOT NULL,
  usd REAL NOT NULL,
  fee REAL NOT NULL DEFAULT 0,
  pnl REAL,
  reason TEXT,
  balance_after REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_paper_orders_ts ON paper_orders(ts);

-- Engine menyala otomatis (STOP manual tetap bisa lewat ADMIN_KEY)
UPDATE engine_state SET running = 1 WHERE id = 1;

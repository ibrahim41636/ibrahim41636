-- Supplier register (/suppliers/): equipment suppliers, consultants, laboratories and EV charger suppliers
-- across the Kingdom. One row per registration; the full answers are kept in payload (JSON), and the
-- registration's Google Drive folder (summary and documents) once it is filed.
CREATE TABLE IF NOT EXISTS supplier_counters (
  year INTEGER PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  supplier_id TEXT PRIMARY KEY,
  submitted_at TEXT NOT NULL,
  lang TEXT,
  types TEXT NOT NULL,
  company TEXT NOT NULL,
  cr_number TEXT,
  vat_number TEXT,
  region TEXT,
  city TEXT,
  coverage TEXT,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  ip_hash TEXT,
  delivered INTEGER NOT NULL DEFAULT 0,
  drive_folder_id TEXT,
  drive_folder_url TEXT,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_ip_time ON suppliers (ip_hash, submitted_at);
CREATE INDEX IF NOT EXISTS idx_suppliers_cr ON suppliers (cr_number);
CREATE INDEX IF NOT EXISTS idx_suppliers_region ON suppliers (region);

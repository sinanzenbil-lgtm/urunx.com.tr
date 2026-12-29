/** Eşitleme geçmişi, ürün veya sayım sonradan silinse de korunur. */
export const STOCK_RECONCILIATION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS stock_reconciliations (
    id TEXT PRIMARY KEY,
    count_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    synced_by TEXT NOT NULL,
    details JSONB NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS stock_reconciliations_item_idx ON stock_reconciliations(item_id, synced_at)',
  'CREATE INDEX IF NOT EXISTS stock_reconciliations_count_idx ON stock_reconciliations(count_id, synced_at)',
] as const;

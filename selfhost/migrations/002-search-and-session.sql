-- Columns and indexes only. Row security inherited from 001 (records, transient).
ALTER TABLE transient ADD COLUMN IF NOT EXISTS started timestamptz NOT NULL DEFAULT now();
ALTER TABLE records ADD COLUMN IF NOT EXISTS search_terms text[];
CREATE INDEX IF NOT EXISTS record_search ON records USING gin(search_terms);
CREATE INDEX IF NOT EXISTS active_sessions ON transient(tenant, purpose, expires);

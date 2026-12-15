-- Separate from user evidence; additive and safe for existing workspaces.
CREATE TABLE IF NOT EXISTS app_usage_daily (
  owner_id text NOT NULL,
  usage_day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('uploads', 'extractions', 'questions')),
  used bigint NOT NULL CHECK (used >= 0),
  PRIMARY KEY (owner_id, usage_day, kind)
);
CREATE TABLE IF NOT EXISTS app_extraction_leases (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  document_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (owner_id, document_id)
);
CREATE INDEX IF NOT EXISTS app_extraction_leases_owner_expiry
  ON app_extraction_leases (owner_id, expires_at);

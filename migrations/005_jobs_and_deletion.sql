-- Additive: existing identifiers, payloads and ownership remain intact.
ALTER TABLE app_cases ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE app_documents ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
CREATE TABLE IF NOT EXISTS extraction_jobs (
 document_id text PRIMARY KEY REFERENCES app_documents(id) ON DELETE CASCADE,
 case_id text NOT NULL REFERENCES app_cases(id),
 owner_id text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','processing','completed','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 max_attempts integer NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 5),
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid,
 lease_until timestamptz,
 error text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS extraction_jobs_pending ON extraction_jobs(available_at) WHERE state='pending';
CREATE INDEX IF NOT EXISTS extraction_jobs_expired ON extraction_jobs(lease_until) WHERE state='processing';
CREATE INDEX IF NOT EXISTS extraction_jobs_owner ON extraction_jobs(owner_id,state);
CREATE INDEX IF NOT EXISTS extraction_jobs_case ON extraction_jobs(case_id);
CREATE TABLE IF NOT EXISTS storage_cleanup_jobs (
 file text PRIMARY KEY,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processing','completed','failed')),
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid,
 lease_until timestamptz,
 error text
);
CREATE INDEX IF NOT EXISTS storage_cleanup_expired ON storage_cleanup_jobs(lease_until) WHERE state='processing';
CREATE INDEX IF NOT EXISTS storage_cleanup_due ON storage_cleanup_jobs(available_at) WHERE state IN ('pending','failed');
-- Used to check shared originals before object cleanup; old imports may share a file.
CREATE INDEX IF NOT EXISTS app_documents_file ON app_documents((payload->>'file'));
-- Jobs left by the previous in-process implementation become recoverable.
INSERT INTO extraction_jobs(document_id,case_id,owner_id,attempts)
SELECT d.id,d.case_id,c.owner_id,1 FROM app_documents d JOIN app_cases c ON c.id=d.case_id
WHERE d.payload->>'status'='processing' AND d.deleted_at IS NULL AND c.deleted_at IS NULL
ON CONFLICT(document_id) DO NOTHING;

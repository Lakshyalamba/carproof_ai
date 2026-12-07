-- Existing owner_id values are preserved. No user is assigned legacy cases.
CREATE TABLE app_answers (
 id text PRIMARY KEY,
 case_id text NOT NULL REFERENCES app_cases(id),
 payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX app_answers_case ON app_answers(case_id,created_at DESC);

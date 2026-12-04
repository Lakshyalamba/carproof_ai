CREATE TABLE app_cases (
 id text PRIMARY KEY,
 owner_id text NOT NULL,
 payload jsonb NOT NULL
);
CREATE INDEX app_cases_owner ON app_cases(owner_id);
CREATE TABLE app_documents (
 id text PRIMARY KEY,
 case_id text NOT NULL REFERENCES app_cases(id),
 payload jsonb NOT NULL
);
CREATE INDEX app_documents_case ON app_documents(case_id);
CREATE TABLE document_pages (
 document_id text NOT NULL REFERENCES app_documents(id) ON DELETE CASCADE,
 page integer NOT NULL CHECK(page > 0),
 PRIMARY KEY(document_id,page)
);
CREATE TABLE extracted_facts (
 document_id text NOT NULL,
 fact_index integer NOT NULL CHECK(fact_index >= 0),
 page integer NOT NULL,
 fact jsonb NOT NULL,
 PRIMARY KEY(document_id,fact_index),
 FOREIGN KEY(document_id,page) REFERENCES document_pages(document_id,page) ON DELETE CASCADE
);

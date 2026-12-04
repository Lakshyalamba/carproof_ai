CREATE EXTENSION IF NOT EXISTS vector;
-- Dedicated synthetic evaluation data; never shares the application tables.
CREATE SCHEMA IF NOT EXISTS carproof_eval;
CREATE TABLE carproof_eval.maintenance_passages (
 dataset text NOT NULL,
 passage_id text NOT NULL,
 source_id text NOT NULL,
 make text NOT NULL,
 model text NOT NULL,
 year_from integer NOT NULL,
 year_to integer NOT NULL CHECK(year_to >= year_from),
 variant text NOT NULL,
 embedding_model text NOT NULL,
 embedding_dimensions integer NOT NULL CHECK(embedding_dimensions = 768),
 embedding vector(768) NOT NULL,
 content_hash text NOT NULL,
 payload jsonb NOT NULL,
 PRIMARY KEY(dataset,passage_id)
);
CREATE INDEX maintenance_scope ON carproof_eval.maintenance_passages
 (dataset,make,model,variant,embedding_model,embedding_dimensions,year_from,year_to);
-- Small evaluation corpus uses exact cosine ranking of a materialized filtered set.
-- This avoids ANN post-filtering dropping the correct vehicle's passages.

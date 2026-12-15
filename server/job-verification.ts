import { randomUUID } from "node:crypto";
import { dueJobsSql } from "./jobs";
// Rollback-only SQL probes. No provider or object-storage calls and no user rows.
export function jobVerificationSql() {
  const id = randomUUID(),
    c = `'job-check-case-${id}'`,
    d = `'job-check-doc-${id}'`,
    other = `'job-check-other-${id}'`,
    owner = `'job-check-owner-${id}'`,
    file = `'synthetic-check-${id}.pdf'`;
  const token = `'${randomUUID()}'::uuid`,
    fresh = `'${randomUUID()}'::uuid`;
  const check = (condition: string, message: string) =>
    `DO $$ BEGIN IF NOT (${condition}) THEN RAISE EXCEPTION '${message}'; END IF; END $$`;
  const candidate = dueJobsSql.replace(
    "WHERE c.deleted_at",
    `WHERE j.document_id=${d} AND c.deleted_at`,
  );
  const claim = `UPDATE extraction_jobs SET state='processing',attempts=attempts+1,lease_token=${token},lease_until=now()+interval '60 seconds' WHERE document_id=(SELECT document_id FROM extraction_jobs WHERE document_id=${d} AND state='pending' FOR UPDATE SKIP LOCKED LIMIT 1)`;
  return [
    "SAVEPOINT carproof_job_probe",
    `INSERT INTO app_cases(id,owner_id,payload) VALUES(${c},${owner},'{"id":"synthetic","name":"Synthetic queue check"}'),(${other},'different-owner','{}')`,
    `INSERT INTO app_documents(id,case_id,payload) VALUES(${d},${c},jsonb_build_object('id',${d},'file',${file},'status','processing')),(${other},${c},jsonb_build_object('id',${other},'file',${file},'status','ready'))`,
    `INSERT INTO document_pages(document_id,page) VALUES(${d},2),(${other},1)`,
    `INSERT INTO extracted_facts(document_id,fact_index,page,fact) VALUES(${d},0,2,'{"km":58000}'),(${other},0,1,'{"km":42000}')`,
    `INSERT INTO extraction_jobs(document_id,case_id,owner_id) VALUES(${d},${c},${owner})`,
    candidate,
    claim,
    claim,
    check(
      `(SELECT attempts=1 AND state='processing' FROM extraction_jobs WHERE document_id=${d})`,
      "Duplicate job claim",
    ),
    `UPDATE extraction_jobs SET lease_until=now()-interval '1 second' WHERE document_id=${d}`,
    candidate,
    `UPDATE extraction_jobs SET lease_token=${fresh},attempts=attempts+1,lease_until=now()+interval '60 seconds' WHERE document_id=${d} AND lease_until<=now()`,
    `UPDATE extraction_jobs SET state='completed' WHERE document_id=${d} AND lease_token=${token}`,
    check(
      `(SELECT attempts=2 AND state='processing' AND lease_token=${fresh} FROM extraction_jobs WHERE document_id=${d})`,
      "Stale completion was not fenced",
    ),
    check(
      `NOT EXISTS(SELECT 1 FROM app_cases WHERE id=${c} AND owner_id='different-owner' AND deleted_at IS NULL)`,
      "Foreign ownership check",
    ),
    // Targeted corrections preserve facts on the other document.
    `UPDATE extracted_facts SET fact='{"km":58001}' WHERE document_id=${d} AND fact_index=0`,
    check(
      `(SELECT fact->>'km'='42000' FROM extracted_facts WHERE document_id=${other})`,
      "Unrelated facts changed",
    ),
    `UPDATE app_documents SET deleted_at=now() WHERE id=${d}`,
    `DELETE FROM document_pages WHERE document_id=${d}`,
    `UPDATE extraction_jobs SET state='failed',lease_token=NULL,lease_until=NULL WHERE document_id=${d}`,
    check(
      `NOT EXISTS(SELECT 1 FROM extracted_facts WHERE document_id=${d})`,
      "Dependent facts retained",
    ),
    check(
      `NOT EXISTS(SELECT 1 FROM app_documents d JOIN app_cases c ON c.id=d.case_id WHERE d.id=${d} AND c.owner_id=${owner} AND c.deleted_at IS NULL AND d.deleted_at IS NULL)`,
      "Deleted original remains visible",
    ),
    `INSERT INTO storage_cleanup_jobs(file) VALUES(${file})`,
    `UPDATE storage_cleanup_jobs SET state='processing',attempts=attempts+1,lease_token=${fresh},lease_until=now()+interval '2 minutes' WHERE file=(SELECT file FROM storage_cleanup_jobs WHERE file=${file} AND state='pending' FOR UPDATE SKIP LOCKED LIMIT 1)`,
    check(
      `EXISTS(SELECT 1 FROM app_documents WHERE payload->>'file'=${file} AND deleted_at IS NULL)`,
      "Shared original reference missing",
    ),
    `UPDATE app_documents SET deleted_at=now() WHERE id=${other}`,
    `DELETE FROM app_documents WHERE payload->>'file'=${file} AND deleted_at IS NOT NULL`,
    check(
      `NOT EXISTS(SELECT 1 FROM extraction_jobs WHERE document_id=${d}) AND NOT EXISTS(SELECT 1 FROM extracted_facts WHERE document_id=${other})`,
      "Job or fact cascade failed",
    ),
    `DELETE FROM app_cases WHERE id=${c}`,
    check(
      `EXISTS(SELECT 1 FROM app_cases WHERE id=${other})`,
      "Unrelated case removed",
    ),
    "ROLLBACK TO SAVEPOINT carproof_job_probe",
    check(
      `NOT EXISTS(SELECT 1 FROM app_cases WHERE id IN (${c},${other})) AND NOT EXISTS(SELECT 1 FROM storage_cleanup_jobs WHERE file=${file})`,
      "Probe rows were not rolled back",
    ),
  ];
}

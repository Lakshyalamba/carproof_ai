import type { Pool, PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { pool } from "./database";
import { demo, workspaceOwner } from "./workspace";
import { mutate, caseTransaction, readDocument } from "./store";
import { removeStoredPdf } from "./document-storage";
import { invalidateCaseReferences } from "./reference-citations";
import { publicDemo, readOnlyError } from "./portfolio";
export async function stageOriginal(file: string) {
  if (demo) return;
  // The cleanup intent exists before PUT. Attaching the document removes it in
  // the document/job transaction; crashes between storage and commit are safe.
  await pool!.query(
    "INSERT INTO storage_cleanup_jobs(file,available_at) VALUES($1,now()+interval '2 hours') ON CONFLICT(file) DO NOTHING",
    [file],
  );
}
async function queueCleanup(client: PoolClient, file: string) {
  await client.query(
    "INSERT INTO storage_cleanup_jobs(file) VALUES($1) ON CONFLICT(file) DO UPDATE SET state=CASE WHEN storage_cleanup_jobs.state='processing' THEN 'processing' ELSE 'pending' END,available_at=now(),error=NULL",
    [file],
  );
}
export async function deleteOwned(caseId: string, documentId?: string) {
  if (publicDemo) throw readOnlyError();
  const owner = workspaceOwner();
  if (demo) {
    await mutate((s) => {
      const c = s.cases.find((c) => c.id === caseId);
      if (!c) throw Object.assign(Error("Case not found"), { status: 404 });
      if (
        documentId &&
        !s.documents.some((d) => d.id === documentId && d.caseId === caseId)
      )
        throw Object.assign(Error("Document not found"), { status: 404 });
      s.documents = s.documents.filter((d) =>
        documentId ? d.id !== documentId : d.caseId !== caseId,
      );
      s.answers = s.answers?.filter((a) => a.caseId !== caseId);
      delete c.buyerReport;
      if (!documentId) s.cases = s.cases.filter((x) => x.id !== caseId);
    });
    // Local demo originals are reusable synthetic fixtures, never private uploads.
    invalidateCaseReferences(caseId);
    return;
  }
  await caseTransaction(caseId, owner, async (client) => {
    const docs = await client.query(
      `SELECT id,payload->>'file' AS file FROM app_documents WHERE case_id=$1 AND deleted_at IS NULL ${documentId ? "AND id=$2" : ""} FOR UPDATE`,
      documentId ? [caseId, documentId] : [caseId],
    );
    if (documentId && !docs.rows.length)
      throw Object.assign(Error("Document not found"), { status: 404 });
    for (const d of docs.rows) {
      const active = await client.query(
        "SELECT state FROM extraction_jobs WHERE document_id=$1 FOR UPDATE",
        [d.id],
      );
      if (active.rows[0]?.state !== "processing")
        await client.query(
          "DELETE FROM app_extraction_leases WHERE owner_id=$1 AND document_id=$2",
          [owner, d.id],
        );
      await queueCleanup(client, d.file);
      await client.query(
        "UPDATE app_documents SET deleted_at=now() WHERE id=$1",
        [d.id],
      );
      await client.query("DELETE FROM document_pages WHERE document_id=$1", [
        d.id,
      ]);
      await client.query(
        "UPDATE extraction_jobs SET state='failed',error='Document deleted.',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE document_id=$1",
        [d.id],
      );
      // Keep an active provider's slot until its deadline. Cancellation stops
      // subsequent page calls, and the old token cannot commit any result.
    }
    await client.query("DELETE FROM app_answers WHERE case_id=$1", [caseId]);
    await client.query(
      "UPDATE app_cases SET payload=payload - 'buyerReport' WHERE id=$1",
      [caseId],
    );
    if (!documentId) {
      await client.query("UPDATE app_cases SET deleted_at=now() WHERE id=$1", [
        caseId,
      ]);
      if (!docs.rows.length)
        await client.query(
          "DELETE FROM app_cases WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM app_documents WHERE case_id=$1)",
          [caseId],
        );
    }
  });
  invalidateCaseReferences(caseId);
}
export async function deleteDocument(id: string) {
  const d = await readDocument(id);
  if (!d) throw Object.assign(Error("Document not found"), { status: 404 });
  await deleteOwned(d.caseId, id);
}
export type CleanupClaim = { file: string; token: string; attempts: number };
export class PostgresCleanup {
  constructor(
    private db: Pick<Pool, "query" | "connect">,
    private remove = removeStoredPdf,
  ) {}
  async claim(): Promise<CleanupClaim | null> {
    const token = randomUUID();
    const result = await this.db.query(
      "UPDATE storage_cleanup_jobs SET state='processing',attempts=attempts+1,lease_token=$1,lease_until=now()+interval '2 minutes' WHERE file=(SELECT file FROM storage_cleanup_jobs WHERE (state='pending' AND available_at<=now()) OR (state='processing' AND lease_until<=now()) ORDER BY available_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING file,attempts",
      [token],
    );
    return result.rows[0]
      ? { file: result.rows[0].file, attempts: result.rows[0].attempts, token }
      : null;
  }
  async process(job: CleanupClaim) {
    try {
      const references = await this.db.query(
        "SELECT 1 FROM app_documents d JOIN app_cases c ON c.id=d.case_id WHERE d.payload->>'file'=$1 AND d.deleted_at IS NULL AND c.deleted_at IS NULL LIMIT 1",
        [job.file],
      );
      if (!references.rows.length) await this.remove(job.file);
      const client = await this.db.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT c.id FROM app_cases c WHERE EXISTS(SELECT 1 FROM app_documents d WHERE d.case_id=c.id AND d.payload->>'file'=$1 AND d.deleted_at IS NOT NULL) ORDER BY c.id FOR UPDATE",
          [job.file],
        );
        const lock = await client.query(
          "SELECT file FROM storage_cleanup_jobs WHERE file=$1 AND lease_token=$2 AND state='processing' AND lease_until>clock_timestamp() FOR UPDATE",
          [job.file, job.token],
        );
        if (!lock.rows.length) {
          await client.query("ROLLBACK");
          return;
        }
        const removed = await client.query(
          "DELETE FROM app_documents WHERE payload->>'file'=$1 AND deleted_at IS NOT NULL RETURNING case_id",
          [job.file],
        );
        for (const { case_id } of removed.rows)
          await client.query(
            "DELETE FROM app_cases WHERE id=$1 AND deleted_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app_documents WHERE case_id=$1)",
            [case_id],
          );
        await client.query(
          "UPDATE storage_cleanup_jobs SET state='completed',lease_token=NULL,lease_until=NULL,error=NULL WHERE file=$1 AND lease_token=$2",
          [job.file, job.token],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    } catch {
      await this.db.query(
        "UPDATE storage_cleanup_jobs SET state=$3,available_at=now()+$4*interval '1 second',lease_token=NULL,lease_until=NULL,error='Original cleanup unavailable. Operator can requeue failed cleanup.' WHERE file=$1 AND lease_token=$2",
        [
          job.file,
          job.token,
          job.attempts >= 8 ? "failed" : "pending",
          Math.min(3600, 2 ** Math.min(job.attempts, 12)),
        ],
      );
    }
  }
}

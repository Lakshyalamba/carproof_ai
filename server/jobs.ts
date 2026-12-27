import { PdfError, invalidDocument } from "./pdf-limits";
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { caseTransaction } from "./store";
import { usageLimits } from "./usage";
import { extract } from "./providers";
import { GenerationFailure, transientStatus } from "./generation-retry";
import { inWorkspace } from "./workspace";
import type { Doc, Fact } from "./domain";
export function jobAttempts() {
  const n = Number(process.env.EXTRACTION_JOB_ATTEMPTS || 3);
  if (!Number.isInteger(n) || n < 1 || n > 5)
    throw Error("EXTRACTION_JOB_ATTEMPTS must be 1–5");
  return n;
}
export async function enqueueExtraction(
  client: PoolClient,
  document: Doc,
  owner: string,
  retry = false,
) {
  if (retry) {
    const documentRow = await client.query(
      "SELECT id FROM app_documents WHERE id=$1 AND case_id=$2 AND deleted_at IS NULL FOR UPDATE",
      [document.id, document.caseId],
    );
    if (!documentRow.rows.length)
      throw Object.assign(Error("Document not found"), { status: 404 });
    const current = await client.query(
      "SELECT state FROM extraction_jobs WHERE document_id=$1 FOR UPDATE",
      [document.id],
    );
    if (current.rows.some((r) => ["pending", "processing"].includes(r.state)))
      throw Object.assign(
        Error(
          "This document is already queued or processing. Wait for the current job.",
        ),
        { status: 409 },
      );
  } else {
    const payload: Partial<Doc> = { ...document };
    delete payload.facts;
    delete payload.job;
    await client.query(
      "INSERT INTO app_documents(id,case_id,payload) VALUES($1,$2,$3)",
      [document.id, document.caseId, JSON.stringify(payload)],
    );
  }
  await client.query(
    "INSERT INTO extraction_jobs(document_id,case_id,owner_id,max_attempts) VALUES($1,$2,$3,$4) ON CONFLICT(document_id) DO UPDATE SET state='pending',attempts=0,max_attempts=excluded.max_attempts,available_at=now(),lease_token=NULL,lease_until=NULL,error=NULL,updated_at=now()",
    [document.id, document.caseId, owner, jobAttempts()],
  );
  await client.query(
    "UPDATE app_documents SET payload=(payload - 'error') || '{\"status\":\"processing\"}'::jsonb WHERE id=$1",
    [document.id],
  );
  // A staged upload has become an attached original in this same transaction.
  await client.query(
    "DELETE FROM storage_cleanup_jobs WHERE file=$1 AND state='pending'",
    [document.file],
  );
}
export type ClaimedJob = {
  documentId: string;
  caseId: string;
  owner: string;
  file: string;
  token: string;
  attempts: number;
  maxAttempts: number;
  deadlineAt: number;
};
export const dueJobsSql =
  "SELECT j.document_id,j.case_id,j.owner_id FROM extraction_jobs j JOIN app_cases c ON c.id=j.case_id JOIN app_documents d ON d.id=j.document_id WHERE c.deleted_at IS NULL AND d.deleted_at IS NULL AND ((j.state='pending' AND j.available_at<=now()) OR (j.state='processing' AND j.lease_until<=now())) ORDER BY j.available_at LIMIT 20";
export class PostgresJobs {
  constructor(
    private db: Pick<Pool, "query" | "connect">,
    private limits = usageLimits,
  ) {}
  async claim(): Promise<ClaimedJob | null> {
    const candidates = (await this.db.query(dueJobsSql)).rows;
    for (const candidate of candidates) {
      const claimStarted = performance.now();
      const client = await this.db.connect();
      try {
        await client.query("BEGIN");
        // All writers acquire case -> usage -> job/document locks in that order.
        const owned = await client.query(
          "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE SKIP LOCKED",
          [candidate.case_id, candidate.owner_id],
        );
        if (!owned.rows.length) {
          await client.query("ROLLBACK");
          continue;
        }
        const lock = await client.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired",
          [`carproof-usage:${candidate.owner_id}`],
        );
        if (!lock.rows[0].acquired) {
          await client.query("ROLLBACK");
          continue;
        }
        const selected = await client.query(
          "SELECT j.*,d.payload->>'file' AS file FROM extraction_jobs j JOIN app_documents d ON d.id=j.document_id WHERE j.document_id=$1 AND d.deleted_at IS NULL AND ((j.state='pending' AND j.available_at<=now()) OR (j.state='processing' AND j.lease_until<=now())) FOR UPDATE OF j SKIP LOCKED",
          [candidate.document_id],
        );
        const job = selected.rows[0];
        if (!job) {
          await client.query("ROLLBACK");
          continue;
        }
        if (job.attempts >= job.max_attempts) {
          await client.query(
            "UPDATE extraction_jobs SET state='failed',error='Extraction attempts exhausted. Retry this document.',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE document_id=$1",
            [job.document_id],
          );
          await client.query(
            'UPDATE app_documents SET payload=payload || \'{"status":"failed","error":"Extraction attempts exhausted. Retry this document."}\'::jsonb WHERE id=$1',
            [job.document_id],
          );
          await client.query("DELETE FROM app_extraction_leases WHERE id=$1", [
            job.lease_token,
          ]);
          await client.query("COMMIT");
          continue;
        }
        const limits = this.limits();
        await client.query(
          "DELETE FROM app_extraction_leases WHERE owner_id=$1 AND expires_at<=now()",
          [job.owner_id],
        );
        const slots = await client.query(
          "SELECT count(*)::int AS count FROM app_extraction_leases WHERE owner_id=$1 AND document_id<>$2",
          [job.owner_id, job.document_id],
        );
        if (slots.rows[0].count >= limits.concurrent) {
          await client.query("ROLLBACK");
          continue;
        }
        // Initial admission was charged by the upload/retry route. Recovery and
        // automatic attempts also consume extraction budget; SDK retries do not.
        if (job.attempts > 0) {
          const usage = await client.query(
            "SELECT used FROM app_usage_daily WHERE owner_id=$1 AND usage_day=(now() AT TIME ZONE 'UTC')::date AND kind='extractions'",
            [job.owner_id],
          );
          if (Number(usage.rows[0]?.used || 0) >= limits.extractions) {
            await client.query(
              "UPDATE extraction_jobs SET state='pending',available_at=(date_trunc('day',now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC',lease_token=NULL,lease_until=NULL,error='Daily extraction limit reached. Queued until 00:00 UTC.',updated_at=now() WHERE document_id=$1",
              [job.document_id],
            );
            await client.query(
              "DELETE FROM app_extraction_leases WHERE id=$1",
              [job.lease_token],
            );
            await client.query("COMMIT");
            continue;
          }
          await client.query(
            "INSERT INTO app_usage_daily(owner_id,usage_day,kind,used) VALUES($1,(now() AT TIME ZONE 'UTC')::date,'extractions',1) ON CONFLICT(owner_id,usage_day,kind) DO UPDATE SET used=app_usage_daily.used+1",
            [job.owner_id],
          );
        }
        const token = randomUUID();
        await client.query(
          "INSERT INTO app_extraction_leases(id,owner_id,document_id,expires_at) VALUES($1,$2,$3,now()+$4*interval '1 second') ON CONFLICT(owner_id,document_id) DO UPDATE SET id=excluded.id,expires_at=excluded.expires_at",
          [token, job.owner_id, job.document_id, limits.timeoutSeconds + 30],
        );
        await client.query(
          "UPDATE extraction_jobs SET state='processing',attempts=attempts+1,lease_token=$2,lease_until=now()+$3*interval '1 second',error=NULL,updated_at=now() WHERE document_id=$1",
          [job.document_id, token, limits.timeoutSeconds + 30],
        );
        await client.query("COMMIT");
        return {
          documentId: job.document_id,
          caseId: job.case_id,
          owner: job.owner_id,
          file: job.file,
          token,
          attempts: job.attempts + 1,
          maxAttempts: job.max_attempts,
          deadlineAt: claimStarted + limits.timeoutSeconds * 1000,
        };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
    return null;
  }
  async release(job: ClaimedJob) {
    await this.db.query(
      "DELETE FROM app_extraction_leases WHERE id=$1 AND owner_id=$2",
      [job.token, job.owner],
    );
  }
  async active(job: ClaimedJob) {
    try {
      return (
        (
          await this.db.query(
            "SELECT j.document_id FROM extraction_jobs j JOIN app_documents d ON d.id=j.document_id JOIN app_cases c ON c.id=j.case_id WHERE j.document_id=$1 AND j.lease_token=$2 AND j.state='processing' AND j.lease_until>clock_timestamp() AND d.deleted_at IS NULL AND c.deleted_at IS NULL AND c.owner_id=$3 AND j.owner_id=$3",
            [job.documentId, job.token, job.owner],
          )
        ).rows.length > 0
      );
    } catch {
      throw Object.assign(Error("Job lease check temporarily unavailable"), {
        status: 503,
      });
    }
  }
  async finish(job: ClaimedJob, facts?: Fact[], failure?: unknown) {
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      const c = await client.query(
        "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE",
        [job.caseId, job.owner],
      );
      if (!c.rows.length) {
        await client.query("ROLLBACK");
        return false;
      }
      const current = await client.query(
        "SELECT document_id FROM extraction_jobs WHERE document_id=$1 AND lease_token=$2 AND state='processing' AND lease_until>clock_timestamp() FOR UPDATE",
        [job.documentId, job.token],
      );
      if (!current.rows.length) {
        await client.query("ROLLBACK");
        return false;
      }
      if (facts) {
        await replaceFacts(client, job.documentId, facts);
        const status = facts.some((f) => f.reviewReasons?.length)
          ? "review"
          : "ready";
        await client.query(
          "UPDATE app_documents SET payload=(payload - 'error') || jsonb_build_object('status',$2::text) WHERE id=$1 AND deleted_at IS NULL",
          [job.documentId, status],
        );
        await client.query(
          "UPDATE extraction_jobs SET state='completed',lease_token=NULL,lease_until=NULL,error=NULL,updated_at=now() WHERE document_id=$1",
          [job.documentId],
        );
      } else {
        const retry =
          retryableJobFailure(failure) && job.attempts < job.maxAttempts;
        const error =
          failure instanceof PdfError && failure.status < 500
            ? invalidDocument
            : retry
              ? "Document provider temporarily unavailable. Automatic retry queued."
              : "Extraction failed or attempts exhausted. Review the PDF and retry extraction.";
        await client.query(
          "UPDATE extraction_jobs SET state=$2,error=$3,available_at=now()+$4*interval '1 second',lease_token=NULL,lease_until=NULL,updated_at=now() WHERE document_id=$1",
          [
            job.documentId,
            retry ? "pending" : "failed",
            error,
            Math.min(60, 2 ** job.attempts),
          ],
        );
        await client.query(
          "UPDATE app_documents SET payload=payload || jsonb_build_object('status',$2::text,'error',$3::text) WHERE id=$1 AND deleted_at IS NULL",
          [job.documentId, retry ? "processing" : "failed", error],
        );
      }
      await client.query(
        "DELETE FROM app_extraction_leases WHERE id=$1 AND owner_id=$2",
        [job.token, job.owner],
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
export function retryableJobFailure(error: unknown) {
  return error instanceof GenerationFailure
    ? error.retryable
    : transientStatus(Number((error as { status?: number })?.status));
}
export async function replaceFacts(
  client: PoolClient,
  documentId: string,
  facts: Fact[],
) {
  await client.query("DELETE FROM document_pages WHERE document_id=$1", [
    documentId,
  ]);
  for (const [index, fact] of facts.entries()) {
    await client.query(
      "INSERT INTO document_pages(document_id,page) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [documentId, fact.page],
    );
    await client.query(
      "INSERT INTO extracted_facts(document_id,fact_index,page,fact) VALUES($1,$2,$3,$4)",
      [documentId, index, fact.page, JSON.stringify(fact)],
    );
  }
}
export async function runExtractionJob(
  queue: Pick<PostgresJobs, "active" | "finish"> &
    Partial<Pick<PostgresJobs, "release">>,
  job: ClaimedJob,
  extractDocument = extract,
) {
  return inWorkspace(job.owner, async () => {
    try {
      if (!(await queue.active(job))) return;
      let facts: Fact[];
      const controller = new AbortController();
      let checking = false;
      const monitor = setInterval(async () => {
        if (checking || controller.signal.aborted) return;
        checking = true;
        try {
          if (!(await queue.active(job))) controller.abort();
        } catch {
          /* Keep the existing lease fence on transient DB failures. */
        } finally {
          checking = false;
        }
      }, 1000);
      try {
        facts = await extractDocument(job.file, {
          deadlineAt: job.deadlineAt,
          signal: controller.signal,
          isActive: () => queue.active(job),
        });
      } catch (error) {
        await queue.finish(job, undefined, error);
        return;
      } finally {
        clearInterval(monitor);
      }
      // A persistence failure is recovered as an interrupted job, not reported
      // as an extraction/provider validation failure.
      await queue.finish(job, facts);
    } finally {
      await queue.release?.(job);
    }
  });
}
export async function addDocument(document: Doc, owner: string) {
  return caseTransaction(document.caseId, owner, (client) =>
    enqueueExtraction(client, document, owner),
  );
}

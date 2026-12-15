import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { pool } from "./database";
import { demo, workspaceOwner } from "./workspace";
export type UsageKind = "uploads" | "extractions" | "questions";
export type UsageLimits = Record<UsageKind, number> & {
  concurrent: number;
  timeoutSeconds: number;
};
export function usageLimits(env: NodeJS.ProcessEnv = process.env): UsageLimits {
  const integer = (name: string, fallback: number, min = 0, max = 100000) => {
    const value = env[name] === undefined ? fallback : Number(env[name]);
    if (!Number.isInteger(value) || value < min || value > max)
      throw Object.assign(Error(`Invalid server configuration: ${name}`), {
        status: 503,
      });
    return value;
  };
  return {
    uploads: integer("AI_UPLOADS_PER_DAY", 10),
    extractions: integer("AI_EXTRACTIONS_PER_DAY", 20),
    questions: integer("AI_QUESTIONS_PER_DAY", 30),
    concurrent: integer("AI_CONCURRENT_EXTRACTIONS", 2, 0, 20),
    timeoutSeconds: integer("AI_EXTRACTION_TIMEOUT_SECONDS", 600, 30, 3600),
  };
}
export class UsageError extends Error {
  status = 429;
  constructor(
    message: string,
    public retryAfter: number,
  ) {
    super(message);
  }
}
export type ExtractionLease = {
  deadlineAt: number;
  active(): Promise<boolean>;
  release(): Promise<void>;
};
const noLease = (): ExtractionLease => ({
  deadlineAt: Infinity,
  active: async () => true,
  release: async () => {},
});
// Owner locks serialize reservations across Node processes, not just within one server.
export async function reserveUsage(
  db: Pick<Pool, "connect" | "query">,
  owner: string,
  kinds: UsageKind[],
  documentId?: string,
  limits = usageLimits(),
): Promise<ExtractionLease> {
  const client = await db.connect();
  const id = randomUUID();
  const deadlineAt = performance.now() + limits.timeoutSeconds * 1000;
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`carproof-usage:${owner}`],
    );
    await client.query(
      "DELETE FROM app_extraction_leases WHERE owner_id = $1 AND expires_at <= now()",
      [owner],
    );
    if (documentId) {
      const leases = await client.query(
        "SELECT document_id, GREATEST(1, ceil(extract(epoch FROM (expires_at - now())))) AS retry_after FROM app_extraction_leases WHERE owner_id = $1",
        [owner],
      );
      if (
        leases.rows.some((r) => r.document_id === documentId) ||
        leases.rows.length >= limits.concurrent
      )
        throw new UsageError(
          "Your extraction slots are busy. Wait for processing to finish, then retry.",
          Math.min(...leases.rows.map((r) => Number(r.retry_after)), 60),
        );
    }
    const usage = await client.query(
      "SELECT kind, used, GREATEST(1, ceil(extract(epoch FROM ((date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC' - now())))) AS retry_after FROM app_usage_daily WHERE owner_id = $1 AND usage_day = (now() AT TIME ZONE 'UTC')::date",
      [owner],
    );
    for (const kind of new Set(kinds)) {
      const row = usage.rows.find((r) => r.kind === kind);
      if (Number(row?.used || 0) >= limits[kind])
        throw new UsageError(
          `Daily ${kind} limit reached (${limits[kind]}). Limits reset at 00:00 UTC; retry after the reset.`,
          Number(row?.retry_after || 86400),
        );
    }
    for (const kind of new Set(kinds))
      await client.query(
        "INSERT INTO app_usage_daily(owner_id, usage_day, kind, used) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2, 1) ON CONFLICT (owner_id, usage_day, kind) DO UPDATE SET used = app_usage_daily.used + 1",
        [owner, kind],
      );
    if (documentId)
      await client.query(
        "INSERT INTO app_extraction_leases(id, owner_id, document_id, expires_at) VALUES ($1, $2, $3, now() + $4 * interval '1 second')",
        [id, owner, documentId, limits.timeoutSeconds + 30],
      );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof UsageError) throw error;
    // SQL and connection errors must not expose connection details.
    throw Object.assign(
      Error("Usage controls unavailable. Please retry later."),
      { status: 503 },
    );
  } finally {
    client.release();
  }
  if (!documentId) return noLease();
  return {
    deadlineAt,
    active: async () =>
      (
        await db.query(
          "SELECT id FROM app_extraction_leases WHERE id = $1 AND owner_id = $2 AND expires_at > now()",
          [id, owner],
        )
      ).rows.length > 0,
    release: async () => {
      await db.query(
        "DELETE FROM app_extraction_leases WHERE id = $1 AND owner_id = $2",
        [id, owner],
      );
    },
  };
}
export async function useQuota(kinds: UsageKind[], documentId?: string) {
  if (demo) return noLease();
  const owner = workspaceOwner();
  if (!pool)
    throw Object.assign(
      Error("Usage controls require DATABASE_URL and database migrations."),
      { status: 503 },
    );
  try {
    return await reserveUsage(pool, owner, kinds, documentId);
  } catch (error) {
    if (
      error instanceof UsageError ||
      (error as { status?: number }).status === 503
    )
      throw error;
    throw Object.assign(
      Error("Usage controls unavailable. Please retry later."),
      { status: 503 },
    );
  }
}

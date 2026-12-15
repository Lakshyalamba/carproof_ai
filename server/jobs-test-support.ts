import type { Pool } from "pg";
import { dueJobsSql } from "./jobs";
export function jobDatabase() {
  let now = 0,
    caseLocked = false;
  const state = {
    document_id: "synthetic-job-doc",
    case_id: "synthetic-job-case",
    owner_id: "user:synthetic",
    file: "synthetic.pdf",
    state: "pending",
    attempts: 0,
    max_attempts: 3,
    lease_token: null as string | null,
    until: 0,
    available: 0,
    deleted: false,
    used: 1,
    facts: [] as unknown[],
    error: "",
  };
  const statements: { sql: string; args: any[] }[] = [];
  const eligible = () =>
    !state.deleted &&
    ((state.state === "pending" && state.available <= now) ||
      (state.state === "processing" && state.until <= now));
  async function query(
    sql: string,
    args: any[] = [],
  ): Promise<{ rows: any[] }> {
    statements.push({ sql, args });
    if (sql === dueJobsSql) return { rows: eligible() ? [{ ...state }] : [] };
    if (sql.startsWith("SELECT pg_try")) return { rows: [{ acquired: true }] };
    if (sql.startsWith("SELECT j.*,d.payload"))
      return { rows: eligible() ? [{ ...state }] : [] };
    if (sql.startsWith("SELECT count(*)::int")) return { rows: [{ count: 0 }] };
    if (sql.startsWith("SELECT used")) return { rows: [{ used: state.used }] };
    if (sql.startsWith("INSERT INTO app_usage_daily")) state.used++;
    if (sql.startsWith("UPDATE extraction_jobs SET state='processing'")) {
      state.state = "processing";
      state.attempts++;
      state.lease_token = args[1];
      state.until = now + args[2] * 1000;
    }
    if (sql.startsWith("UPDATE extraction_jobs SET state='failed'")) {
      state.state = "failed";
      state.lease_token = null;
    }
    if (sql.startsWith("UPDATE extraction_jobs SET state='completed'")) {
      state.state = "completed";
      state.lease_token = null;
    }
    if (sql.startsWith("UPDATE extraction_jobs SET state='pending'")) {
      state.state = "pending";
      state.available = now + 86400000;
      state.lease_token = null;
    }
    if (sql.startsWith("UPDATE extraction_jobs SET state=$2")) {
      state.state = args[1];
      state.error = args[2];
      state.available = now + args[3] * 1000;
      state.lease_token = null;
    }
    if (sql.startsWith("SELECT j.document_id"))
      return {
        rows:
          !state.deleted &&
          state.state === "processing" &&
          state.lease_token === args[1] &&
          state.until > now
            ? [{ document_id: state.document_id }]
            : [],
      };
    if (sql.startsWith("SELECT document_id FROM extraction_jobs"))
      return {
        rows:
          state.state === "processing" &&
          state.lease_token === args[1] &&
          state.until > now
            ? [{ document_id: state.document_id }]
            : [],
      };
    if (sql.startsWith("DELETE FROM document_pages")) state.facts = [];
    if (sql.startsWith("INSERT INTO extracted_facts"))
      state.facts.push(JSON.parse(args[3]));
    return { rows: [] };
  }
  const db = {
    query,
    connect: async () => {
      let owned = false;
      return {
        query: async (sql: string, args: any[] = []) => {
          if (sql.startsWith("SELECT id FROM app_cases")) {
            if (sql.includes("SKIP LOCKED") && caseLocked) return { rows: [] };
            if (state.deleted) return { rows: [] };
            caseLocked = true;
            owned = true;
            return { rows: [{ id: state.case_id }] };
          }
          const result = await query(sql, args);
          if ((sql === "COMMIT" || sql === "ROLLBACK") && owned) {
            caseLocked = false;
            owned = false;
          }
          return result;
        },
        release: () => {
          if (owned) caseLocked = false;
        },
      };
    },
  } as unknown as Pick<Pool, "query" | "connect">;
  return {
    db,
    state,
    statements,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

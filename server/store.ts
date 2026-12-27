import "dotenv/config";
import { publicDemo, readOnlyError } from "./portfolio";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import type { PoolClient, Pool } from "pg";
import type { Case, Doc, Reference } from "./domain";
import { pool } from "./database";
import { caseOwner } from "./config";
import { requireOwnedCase, evidenceVersion } from "./buyer-report";
import { demo, workspaceOwner } from "./workspace";
import {
  applicable,
  maintenanceVersion,
  maintenanceQuestion,
} from "./maintenance-grounding";
import { reviewLegacyMileage } from "./mileage";
export { demo } from "./workspace";
// Demo is always local, even when development database credentials are present.
export type Store = {
  cases: Case[];
  documents: Doc[];
  answers?: { caseId: string; id: string; payload: any; createdAt: string }[];
};
async function readSql(
  client: Pick<PoolClient, "query">,
  owner: string,
  caseId?: string | string[],
  summary = false,
  projectMileage = true,
): Promise<Store> {
  const filter = (column: string) =>
    Array.isArray(caseId)
      ? `AND ${column}=ANY($2::text[])`
      : caseId
        ? `AND ${column}=$2`
        : "";
  const cases = await client.query(
    `SELECT owner_id,${summary ? "payload - 'buyerReport' AS payload" : "payload"} FROM app_cases WHERE owner_id=$1 AND deleted_at IS NULL ${filter("id")} ORDER BY id`,
    caseId ? [owner, caseId] : [owner],
  );
  const docs = await client.query(
    `SELECT d.payload, CASE WHEN j.document_id IS NOT NULL THEN jsonb_build_object('state',j.state,'attempts',j.attempts,'maxAttempts',j.max_attempts,'retryAt',j.available_at,'error',j.error) END AS job FROM app_documents d JOIN app_cases c ON c.id=d.case_id LEFT JOIN extraction_jobs j ON j.document_id=d.id WHERE c.owner_id=$1 AND c.deleted_at IS NULL AND d.deleted_at IS NULL ${filter("c.id")} ORDER BY d.id`,
    caseId ? [owner, caseId] : [owner],
  );
  const facts = summary
    ? { rows: [] }
    : await client.query(
        `SELECT f.document_id,f.fact FROM extracted_facts f JOIN app_documents d ON d.id=f.document_id JOIN app_cases c ON c.id=d.case_id WHERE c.owner_id=$1 AND c.deleted_at IS NULL AND d.deleted_at IS NULL ${filter("c.id")} ORDER BY f.document_id,f.fact_index`,
        caseId ? [owner, caseId] : [owner],
      );
  return {
    cases: cases.rows.map((r) => ({ ...r.payload, ownerId: r.owner_id })),
    documents: docs.rows.map((r) => {
      const document: Doc = {
        ...r.payload,
        ...(r.job ? { job: r.job } : {}),
        facts: facts.rows
          .filter((f) => f.document_id === r.payload.id)
          .map((f) => f.fact),
      };
      return projectMileage ? reviewLegacyMileage(document) : document;
    }),
  };
}
export async function read(
  caseId?: string | string[],
  summary = false,
): Promise<Store> {
  if (!demo) {
    if (!pool) throw Error("DATABASE_URL is required for live persistence");
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const state = await readSql(client, workspaceOwner(), caseId, summary);
      await client.query("COMMIT");
      return state;
    } catch {
      await client.query("ROLLBACK");
      throw Error("PostgreSQL case store is unavailable");
    } finally {
      client.release();
    }
  }
  if (publicDemo)
    return JSON.parse(await readFile("portfolio-data/store.json", "utf8"));
  return scopeDemo(await readDemoRaw(), workspaceOwner());
}
async function readDemoRaw(): Promise<Store> {
  try {
    return JSON.parse(await readFile("data/demo-store.json", "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { cases: [], documents: [] };
    throw error;
  }
}
function scopeDemo(state: Store, owner: string): Store {
  const cases = state.cases.filter((c) => (c.ownerId || "local") === owner),
    ids = new Set(cases.map((c) => c.id));
  return {
    cases,
    documents: state.documents.filter((d) => ids.has(d.caseId)),
    answers: state.answers?.filter((a) => ids.has(a.caseId)),
  };
}

export async function writeSql(
  client: PoolClient,
  state: Store,
  previous?: Store,
) {
  for (const c of state.cases) {
    if (
      previous?.cases.some(
        (old) => old.id === c.id && JSON.stringify(old) === JSON.stringify(c),
      )
    )
      continue;
    const owner = c.ownerId || caseOwner;
    const r = await client.query(
      "INSERT INTO app_cases(id,owner_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE app_cases.owner_id=excluded.owner_id AND app_cases.deleted_at IS NULL RETURNING id",
      [c.id, owner, JSON.stringify(c)],
    );
    if (!r.rows.length) throw Error("Case ownership conflict");
  }
  for (const d of state.documents) {
    const old = previous?.documents.find((old) => old.id === d.id);
    if (old && JSON.stringify(old) === JSON.stringify(d)) continue;
    const { facts, ...payload } = d;
    delete payload.job;
    const scope = await client.query(
      "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL",
      [
        d.caseId,
        state.cases.find((c) => c.id === d.caseId)?.ownerId || caseOwner,
      ],
    );
    if (!scope.rows.length) throw Error("Document case missing");
    const conflict = await client.query(
      "SELECT case_id FROM app_documents WHERE id=$1",
      [d.id],
    );
    if (conflict.rows.length && conflict.rows[0].case_id !== d.caseId)
      throw Error("Document identity conflict");
    const stored = await client.query(
      "INSERT INTO app_documents(id,case_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE app_documents.deleted_at IS NULL RETURNING id",
      [d.id, d.caseId, JSON.stringify(payload)],
    );
    if (!stored.rows.length)
      throw Error("Document is deleted; original data was preserved");
    if (old && JSON.stringify(old.facts) === JSON.stringify(facts)) continue;
    await client.query("DELETE FROM extracted_facts WHERE document_id=$1", [
      d.id,
    ]);
    for (const [i, fact] of facts.entries()) {
      await client.query(
        "INSERT INTO document_pages(document_id,page) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [d.id, fact.page],
      );
      await client.query(
        "INSERT INTO extracted_facts(document_id,fact_index,page,fact) VALUES($1,$2,$3,$4)",
        [d.id, i, fact.page, JSON.stringify(fact)],
      );
    }
  }
}
let queue = Promise.resolve();
export function mutate(fn: (s: Store) => void) {
  if (publicDemo) throw readOnlyError();
  const owner = workspaceOwner();
  const next = queue.then(async () => {
    if (!demo) {
      if (!pool) throw Error("DATABASE_URL is required");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT id FROM app_cases WHERE owner_id=$1 AND deleted_at IS NULL ORDER BY id FOR UPDATE",
          [owner],
        );
        const s = await readSql(client, owner, undefined, false, false);
        const previous = structuredClone(s);
        fn(s);
        if (s.cases.some((c) => c.ownerId !== owner))
          throw Error("Workspace ownership conflict");
        await writeSql(client, s, previous);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        if (
          error instanceof Error &&
          [401, 404, 409].includes((error as Error & { status: number }).status)
        )
          throw error;
        throw Object.assign(
          Error(
            "PostgreSQL case update unavailable; existing data was preserved",
          ),
          { status: 503 },
        );
      } finally {
        client.release();
      }
    } else {
      const all = await readDemoRaw(),
        s = scopeDemo(all, owner);
      const previous = new Set(s.cases.map((c) => c.id));
      fn(s);
      if (
        s.cases.some(
          (c) =>
            (c.ownerId || "local") !== owner ||
            all.cases.some(
              (other) =>
                other.id === c.id && (other.ownerId || "local") !== owner,
            ),
        )
      )
        throw Error("Workspace ownership conflict");
      const current = new Set(s.cases.map((c) => c.id));
      if (
        s.documents.some(
          (d) =>
            !current.has(d.caseId) ||
            all.documents.some(
              (other) => other.id === d.id && !previous.has(other.caseId),
            ),
        )
      )
        throw Error("Document ownership conflict");
      const merged = {
        cases: [
          ...all.cases.filter((c) => (c.ownerId || "local") !== owner),
          ...s.cases,
        ],
        documents: [
          ...all.documents.filter((d) => !previous.has(d.caseId)),
          ...s.documents,
        ],
        answers: [
          ...(all.answers || []).filter((a) => !previous.has(a.caseId)),
          ...(s.answers || []),
        ],
      };
      await mkdir("data", { recursive: true });
      await writeFile(
        "data/demo-store.json.tmp",
        JSON.stringify(merged, null, 2),
      );
      await rename("data/demo-store.json.tmp", "data/demo-store.json");
    }
  });
  queue = next.catch(() => {});
  return next;
}

// Every ordinary live mutation locks only its case row and writes changed records.
export async function caseTransaction<T>(
  id: string,
  owner: string,
  fn: (client: PoolClient) => Promise<T>,
  database: Pick<Pool, "connect"> | null = pool,
): Promise<T> {
  if (!database)
    throw Object.assign(Error("DATABASE_URL is required"), { status: 503 });
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const found = await client.query(
      "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL FOR UPDATE",
      [id, owner],
    );
    if (!found.rows.length)
      throw Object.assign(Error("Case not found"), { status: 404 });
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (
      (error as Error).name === "ZodError" ||
      [400, 404, 409, 429].includes((error as { status: number }).status)
    )
      throw error;
    throw Object.assign(
      Error(
        "Case update temporarily unavailable; existing data was preserved.",
      ),
      { status: 503 },
    );
  } finally {
    client.release();
  }
}
export async function updateOwnedCase(
  id: string,
  fn: (c: Case, docs: Doc[]) => void,
) {
  if (demo)
    return mutate((s) => {
      const c = requireOwnedCase(s.cases, id, workspaceOwner());
      fn(
        c,
        s.documents.filter((d) => d.caseId === id),
      );
    });
  return caseTransaction(id, workspaceOwner(), async (client) => {
    const state = await readSql(client, workspaceOwner(), id);
    const c = state.cases[0];
    fn(c, state.documents);
    await client.query("UPDATE app_cases SET payload=$2 WHERE id=$1", [
      id,
      JSON.stringify(c),
    ]);
  });
}
export async function createCase(c: Case) {
  if (demo) return mutate((s) => s.cases.push(c));
  await pool!.query(
    "INSERT INTO app_cases(id,owner_id,payload) VALUES($1,$2,$3)",
    [
      c.id,
      workspaceOwner(),
      JSON.stringify({ ...c, ownerId: workspaceOwner() }),
    ],
  );
}
async function readDocumentSql(
  client: Pick<PoolClient, "query">,
  id: string,
  owner: string,
): Promise<Doc | undefined> {
  const r = await client.query(
    "SELECT d.payload,COALESCE((SELECT jsonb_agg(f.fact ORDER BY f.fact_index) FROM extracted_facts f WHERE f.document_id=d.id),'[]'::jsonb) AS facts,CASE WHEN j.document_id IS NOT NULL THEN jsonb_build_object('state',j.state,'attempts',j.attempts,'maxAttempts',j.max_attempts,'retryAt',j.available_at,'error',j.error) END AS job FROM app_documents d JOIN app_cases c ON c.id=d.case_id LEFT JOIN extraction_jobs j ON j.document_id=d.id WHERE d.id=$1 AND c.owner_id=$2 AND c.deleted_at IS NULL AND d.deleted_at IS NULL",
    [id, owner],
  );
  const row = r.rows[0];
  return row
    ? { ...row.payload, facts: row.facts, ...(row.job ? { job: row.job } : {}) }
    : undefined;
}
export async function readDocument(id: string): Promise<Doc | undefined> {
  if (demo) return (await read()).documents.find((d) => d.id === id);
  const document = await readDocumentSql(pool!, id, workspaceOwner());
  return document && reviewLegacyMileage(document);
}
export async function updateDocument(id: string, fn: (d: Doc) => void) {
  if (demo)
    return mutate((s) => {
      const d = s.documents.find((d) => d.id === id);
      if (!d) throw Object.assign(Error("Document not found"), { status: 404 });
      fn(d);
    });
  const d = await readDocument(id);
  if (!d) throw Object.assign(Error("Document not found"), { status: 404 });
  await caseTransaction(d.caseId, workspaceOwner(), async (client) => {
    const current = await readDocumentSql(client, id, workspaceOwner());
    if (!current)
      throw Object.assign(Error("Document not found"), { status: 404 });
    const before = current.facts.map((f) => JSON.stringify(f));
    fn(current);
    const { facts, ...payload } = current;
    delete payload.job;
    await client.query(
      "UPDATE app_documents SET payload=$2 WHERE id=$1 AND deleted_at IS NULL",
      [id, JSON.stringify(payload)],
    );
    for (const [index, fact] of facts.entries())
      if (JSON.stringify(fact) !== before[index])
        await client.query(
          "UPDATE extracted_facts SET fact=$3 WHERE document_id=$1 AND fact_index=$2",
          [id, index, JSON.stringify(fact)],
        );
  });
}

export async function saveAnswer(
  caseId: string,
  result: any,
  version?: string,
) {
  const owner = workspaceOwner();
  if (demo)
    return mutate((s) => {
      const c = requireOwnedCase(s.cases, caseId, owner);
      if (
        version &&
        evidenceVersion(
          c,
          s.documents.filter((d) => d.caseId === caseId),
        ) !== version
      )
        throw Object.assign(
          Error("Evidence changed. Ask your question again."),
          { status: 409 },
        );
      s.answers ||= [];
      s.answers.push({
        caseId,
        id: result.requestId,
        payload: result,
        createdAt: new Date().toISOString(),
      });
    });
  await caseTransaction(caseId, owner, async (client) => {
    if (version) {
      const state = await readSql(client, owner, caseId);
      const { evidenceVersion } = await import("./buyer-report");
      if (evidenceVersion(state.cases[0], state.documents) !== version)
        throw Object.assign(
          Error("Evidence changed. Ask your question again."),
          { status: 409 },
        );
    }
    await client.query(
      "INSERT INTO app_answers(id,case_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [result.requestId, caseId, JSON.stringify(result)],
    );
  });
}
// Project historical guidance at read time only. The stored answer, private
// citations and ownership remain unchanged. Also guard a later variant edit.
export function visibleAnswer(c: Case, payload: any) {
  if (!payload || payload.state !== "answered") return payload;
  const refs = payload.references || [];
  const historical =
    payload.maintenanceVersion !== maintenanceVersion &&
    (refs.length ||
      maintenanceQuestion.test(payload.text) ||
      maintenanceQuestion.test(payload.question) ||
      payload.calls?.includes("search_maintenance_reference"));
  if (!historical && refs.every((r: Reference) => applicable(r, c)))
    return payload;
  return {
    state: "grounding_failed",
    question: payload.question,
    requestId: payload.requestId,
    text: "This saved answer predates current validation or vehicle details. Ask again to check the applicable references.",
    mode: payload.mode,
    citations: [],
    references: [],
    retryable: true,
  };
}
export async function readAnswer(caseId: string, id: string) {
  const owner = workspaceOwner();
  if (demo) {
    const state = await read();
    const c = requireOwnedCase(state.cases, caseId, owner);
    return visibleAnswer(
      c,
      state.answers?.find((a) => a.caseId === caseId && a.id === id)?.payload ||
        null,
    );
  }
  const r = await pool!.query(
    "SELECT a.payload, c.payload AS vehicle FROM app_answers a JOIN app_cases c ON c.id=a.case_id WHERE a.id=$1 AND c.id=$2 AND c.owner_id=$3 AND c.deleted_at IS NULL",
    [id, caseId, owner],
  );
  return r.rows.length
    ? visibleAnswer(r.rows[0].vehicle, r.rows[0].payload)
    : null;
}
export async function listAnswers(caseId: string) {
  const owner = workspaceOwner();
  if (demo) {
    const state = await read();
    requireOwnedCase(state.cases, caseId, owner);
    return (state.answers || [])
      .filter((a) => a.caseId === caseId)
      .slice(-20)
      .reverse()
      .map((a) => ({
        id: a.id,
        question: a.payload.question,
        state: a.payload.state,
      }));
  }
  const owned = await pool!.query(
    "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2 AND deleted_at IS NULL",
    [caseId, owner],
  );
  if (!owned.rows.length)
    throw Object.assign(Error("Case not found"), { status: 404 });
  const r = await pool!.query(
    "SELECT a.id,a.payload->>'question' AS question,a.payload->>'state' AS state FROM app_answers a JOIN app_cases c ON c.id=a.case_id WHERE c.id=$1 AND c.owner_id=$2 AND c.deleted_at IS NULL ORDER BY a.created_at DESC LIMIT 20",
    [caseId, owner],
  );
  return r.rows;
}

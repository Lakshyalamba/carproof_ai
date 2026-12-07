import "dotenv/config";
import { publicDemo, readOnlyError } from "./portfolio";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { Case, Doc } from "./domain";
import { pool } from "./database";
import { caseOwner } from "./config";
import { requireOwnedCase } from "./buyer-report";
import { demo, workspaceOwner } from "./workspace";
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
): Promise<Store> {
  const cases = await client.query(
    "SELECT owner_id,payload FROM app_cases WHERE owner_id=$1 ORDER BY id",
    [owner],
  );
  const docs = await client.query(
    "SELECT d.payload FROM app_documents d JOIN app_cases c ON c.id=d.case_id WHERE c.owner_id=$1 ORDER BY d.id",
    [owner],
  );
  const facts = await client.query(
    "SELECT f.document_id,f.fact FROM extracted_facts f JOIN app_documents d ON d.id=f.document_id JOIN app_cases c ON c.id=d.case_id WHERE c.owner_id=$1 ORDER BY f.document_id,f.fact_index",
    [owner],
  );
  return {
    cases: cases.rows.map((r) => ({ ...r.payload, ownerId: r.owner_id })),
    documents: docs.rows.map((r) => ({
      ...r.payload,
      facts: facts.rows
        .filter((f) => f.document_id === r.payload.id)
        .map((f) => f.fact),
    })),
  };
}
export async function read(): Promise<Store> {
  if (!demo) {
    if (!pool) throw Error("DATABASE_URL is required for live persistence");
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const state = await readSql(client, workspaceOwner());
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

export async function writeSql(client: PoolClient, state: Store) {
  for (const c of state.cases) {
    const owner = c.ownerId || caseOwner;
    const r = await client.query(
      "INSERT INTO app_cases(id,owner_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload WHERE app_cases.owner_id=excluded.owner_id RETURNING id",
      [c.id, owner, JSON.stringify(c)],
    );
    if (!r.rows.length) throw Error("Case ownership conflict");
  }
  for (const d of state.documents) {
    const { facts, ...payload } = d;
    const scope = await client.query(
      "SELECT id FROM app_cases WHERE id=$1 AND owner_id=$2",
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
    await client.query(
      "INSERT INTO app_documents(id,case_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
      [d.id, d.caseId, JSON.stringify(payload)],
    );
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
          "SELECT pg_advisory_xact_lock(hashtext('carproof-case-store'))",
        );
        const s = await readSql(client, owner);
        fn(s);
        if (s.cases.some((c) => c.ownerId !== owner))
          throw Error("Workspace ownership conflict");
        await writeSql(client, s);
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

// Report updates share the workspace mutation lock but write only their case payload.
// This preserves unrelated evidence and avoids rewriting every document for a note.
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
  if (!pool) throw Error("DATABASE_URL is required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('carproof-case-store'))",
    );
    const state = await readSql(client, workspaceOwner());
    const c = requireOwnedCase(state.cases, id, workspaceOwner());
    fn(
      c,
      state.documents.filter((d) => d.caseId === id),
    );
    await client.query(
      "UPDATE app_cases SET payload=$3 WHERE id=$1 AND owner_id=$2",
      [id, workspaceOwner(), JSON.stringify(c)],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    if (
      error instanceof Error &&
      (error.name === "ZodError" ||
        [404, 409].includes((error as Error & { status: number }).status))
    )
      throw error;
    // Never expose database errors containing case payloads or private notes.
    throw Object.assign(
      Error(
        "Report update is temporarily unavailable; existing data was preserved.",
      ),
      { status: 503 },
    );
  } finally {
    client.release();
  }
}

export async function saveAnswer(caseId: string, result: any) {
  const owner = workspaceOwner();
  if (demo)
    return mutate((s) => {
      requireOwnedCase(s.cases, caseId, owner);
      s.answers ||= [];
      s.answers.push({
        caseId,
        id: result.requestId,
        payload: result,
        createdAt: new Date().toISOString(),
      });
    });
  const r = await pool!.query(
    "INSERT INTO app_answers(id,case_id,payload) SELECT $1,id,$3 FROM app_cases WHERE id=$2 AND owner_id=$4 ON CONFLICT DO NOTHING RETURNING id",
    [result.requestId, caseId, JSON.stringify(result), owner],
  );
  if (!r.rows.length)
    throw Object.assign(Error("Case not found"), { status: 404 });
}
export async function readAnswer(caseId: string, id: string) {
  const owner = workspaceOwner();
  const state = await read();
  requireOwnedCase(state.cases, caseId, owner);
  if (demo)
    return (
      state.answers?.find((a) => a.caseId === caseId && a.id === id)?.payload ||
      null
    );
  const r = await pool!.query(
    "SELECT a.payload FROM app_answers a JOIN app_cases c ON c.id=a.case_id WHERE a.id=$1 AND c.id=$2 AND c.owner_id=$3",
    [id, caseId, owner],
  );
  return r.rows[0]?.payload || null;
}
export async function listAnswers(caseId: string) {
  const owner = workspaceOwner();
  const state = await read();
  requireOwnedCase(state.cases, caseId, owner);
  if (demo)
    return (state.answers || [])
      .filter((a) => a.caseId === caseId)
      .slice(-20)
      .reverse()
      .map((a) => ({
        id: a.id,
        question: a.payload.question,
        state: a.payload.state,
      }));
  const r = await pool!.query(
    "SELECT a.id,a.payload->>'question' AS question,a.payload->>'state' AS state FROM app_answers a JOIN app_cases c ON c.id=a.case_id WHERE c.id=$1 AND c.owner_id=$2 ORDER BY a.created_at DESC LIMIT 20",
    [caseId, owner],
  );
  return r.rows;
}

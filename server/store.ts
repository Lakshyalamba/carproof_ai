import "dotenv/config";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { Case, Doc } from "./domain";
import { pool } from "./database";
import { caseOwner } from "./config";
export const demo = process.env.DEMO_MODE !== "false";
// Demo is always local, even when development database credentials are present.
export type Store = { cases: Case[]; documents: Doc[] };
async function readSql(client: Pick<PoolClient, "query">): Promise<Store> {
  const cases = await client.query(
    "SELECT payload FROM app_cases WHERE owner_id=$1 ORDER BY id",
    [caseOwner],
  );
  const docs = await client.query(
    "SELECT d.payload FROM app_documents d JOIN app_cases c ON c.id=d.case_id WHERE c.owner_id=$1 ORDER BY d.id",
    [caseOwner],
  );
  const facts = await client.query(
    "SELECT f.document_id,f.fact FROM extracted_facts f JOIN app_documents d ON d.id=f.document_id JOIN app_cases c ON c.id=d.case_id WHERE c.owner_id=$1 ORDER BY f.document_id,f.fact_index",
    [caseOwner],
  );
  return {
    cases: cases.rows.map((r) => r.payload),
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
      const state = await readSql(client);
      await client.query("COMMIT");
      return state;
    } catch {
      await client.query("ROLLBACK");
      throw Error("PostgreSQL case store is unavailable");
    } finally {
      client.release();
    }
  }
  try {
    return JSON.parse(await readFile("data/store.json", "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT")
      return { cases: [], documents: [] };
    throw e;
  }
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
  const next = queue.then(async () => {
    if (!demo) {
      if (!pool) throw Error("DATABASE_URL is required");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtext('carproof-case-store'))",
        );
        const s = await readSql(client);
        fn(s);
        await writeSql(client, s);
        await client.query("COMMIT");
      } catch {
        await client.query("ROLLBACK");
        throw Error(
          "PostgreSQL case update failed; existing data was preserved",
        );
      } finally {
        client.release();
      }
    } else {
      const s = await read();
      fn(s);
      await mkdir("data", { recursive: true });
      await writeFile("data/store.json.tmp", JSON.stringify(s, null, 2));
      await rename("data/store.json.tmp", "data/store.json");
    }
  });
  queue = next.catch(() => {});
  return next;
}

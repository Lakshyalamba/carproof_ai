import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { FactSchema } from "../server/domain";
import { writeSql } from "../server/store";
import { pool, closeDatabase } from "../server/database";
const schema = z.object({
  cases: z.array(
    z
      .object({
        id: z.string().min(1),
        name: z.string(),
        make: z.string(),
        model: z.string(),
        year: z.number().int(),
        variant: z.string(),
        ownerId: z.string().optional(),
      })
      .passthrough(),
  ),
  documents: z.array(
    z
      .object({
        id: z.string().min(1),
        caseId: z.string(),
        name: z.string(),
        kind: z.string(),
        status: z.string(),
        file: z.string(),
        facts: z.array(FactSchema),
        error: z.string().optional(),
      })
      .passthrough(),
  ),
});
try {
  if (!pool) {
    console.log("BLOCKED: configure DATABASE_URL");
    process.exitCode = 2;
  } else {
    const file =
      process.argv.find((v) => v.startsWith("--file="))?.slice(7) ||
      "data/store.json";
    const source = schema.parse(JSON.parse(await readFile(file, "utf8")));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('carproof-case-store'))",
      );
      for (const c of source.cases) {
        const old = await client.query(
          "SELECT payload FROM app_cases WHERE id=$1",
          [c.id],
        );
        if (old.rows.length && !isDeepStrictEqual(old.rows[0].payload, c))
          throw Error("Import conflicts with an existing case");
      }
      for (const d of source.documents) {
        const old = await client.query(
          "SELECT payload FROM app_documents WHERE id=$1",
          [d.id],
        );
        if (old.rows.length) {
          const facts = await client.query(
            "SELECT fact FROM extracted_facts WHERE document_id=$1 ORDER BY fact_index",
            [d.id],
          );
          if (
            !isDeepStrictEqual(
              { ...old.rows[0].payload, facts: facts.rows.map((r) => r.fact) },
              d,
            )
          )
            throw Error("Import conflicts with an existing document");
        }
      }
      await writeSql(client, source);
      await client.query("COMMIT");
      console.log(
        `PASS: imported or verified ${source.cases.length} cases and ${source.documents.length} documents without changing IDs, owners, pages or original files`,
      );
    } catch {
      await client.query("ROLLBACK");
      throw Error(
        "Import failed or an ID collision differs; existing data was not overwritten",
      );
    } finally {
      client.release();
    }
  }
} catch {
  console.error(
    "FAIL: import failed. Check input schema, database migrations and conflicting IDs; source data is unchanged.",
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

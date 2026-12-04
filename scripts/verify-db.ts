import assert from "node:assert/strict";
import { pool, closeDatabase } from "../server/database";
import { writeSql } from "../server/store";
import { vectorQuery } from "../server/vector-store";
import {
  embeddingDimensions,
  embeddingModel,
  maintenanceDataset,
} from "../server/config";
try {
  if (!pool) {
    console.log("BLOCKED: configure DATABASE_URL");
    process.exitCode = 2;
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const id = `db-check-${crypto.randomUUID()}`;
      const c = {
        id,
        name: "Synthetic database check",
        make: "Maruti Suzuki",
        model: "Swift",
        year: 2019,
        variant: "Petrol",
      };
      const fact = {
        date: "2025-06-14",
        km: 58000,
        identity: "DEMO",
        items: [],
        notes: [],
        page: 2,
        excerpt: "Synthetic page 2: 58000 km",
      };
      await writeSql(client, {
        cases: [c],
        documents: [
          {
            id,
            caseId: id,
            name: "synthetic.pdf",
            file: "uploads/synthetic.pdf",
            kind: "service",
            status: "ready",
            facts: [fact],
          },
        ],
      });
      const record = await client.query(
        "SELECT f.fact FROM extracted_facts f JOIN document_pages p USING(document_id,page) WHERE f.document_id=$1",
        [id],
      );
      assert.deepEqual(record.rows[0].fact, fact);
      const vector = Array(embeddingDimensions).fill(0);
      vector[0] = 1;
      // Synthetic vectors verify SQL/database behavior only, never Gemini embedding success.
      for (const variant of ["Petrol", "Diesel"]) {
        const passageId = `${id}-${variant}`;
        const payload = {
          sourceId: passageId,
          passageId,
          synthetic: true,
          make: c.make,
          model: c.model,
          variant,
          yearFrom: 2018,
          yearTo: 2021,
          title: "Synthetic database probe",
          section: "Test",
          text: "Database-only synthetic probe",
        };
        await client.query(
          "INSERT INTO carproof_eval.maintenance_passages(dataset,passage_id,source_id,make,model,year_from,year_to,variant,embedding_model,embedding_dimensions,embedding,content_hash,payload) VALUES($1,$2,$2,$3,$4,2018,2021,$5,$6,$7,$8::vector,$9,$10)",
          [
            maintenanceDataset,
            passageId,
            c.make,
            c.model,
            variant,
            embeddingModel,
            embeddingDimensions,
            JSON.stringify(vector),
            "db-check",
            JSON.stringify(payload),
          ],
        );
      }
      const query = vectorQuery(c, vector);
      const results = await client.query(query);
      assert.ok(results.rows.length);
      assert.ok(results.rows.every((r) => r.payload.variant === "Petrol"));
      await client.query("ROLLBACK");
      console.log(
        "PASS: Neon application/page/fact roundtrip and filtered vector(768) cosine retrieval. Synthetic test rows rolled back. Gemini and OCR NOT VERIFIED.",
      );
    } catch {
      await client.query("ROLLBACK");
      throw Error("Database verification failed");
    } finally {
      client.release();
    }
  }
} catch {
  console.error(
    "FAIL: PostgreSQL application/vector verification failed; check migrations and connection",
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

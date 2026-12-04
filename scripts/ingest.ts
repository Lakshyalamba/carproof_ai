import { createHash } from "node:crypto";
import { closeDatabase, requireDatabase } from "../server/database";
import { demo } from "../server/store";
import { embed } from "../server/providers";
import { loadReferences } from "../server/retrieval";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
  maintenanceDataset,
} from "../server/config";
try {
  const blockers = configurationBlockers();
  if (demo) blockers.push("DEMO_MODE=false");
  if (blockers.length) {
    console.log(JSON.stringify({ status: "BLOCKED", blockers }, null, 2));
    process.exitCode = 2;
  } else {
    const db = requireDatabase();
    let count = 0;
    for (const ref of await loadReferences()) {
      const words = ref.text.split(/\s+/);
      for (let offset = 0; offset < words.length; offset += 180) {
        const text = words.slice(offset, offset + 220).join(" ");
        const passageId = `${ref.sourceId}:${offset}`;
        const payload = { ...ref, passageId, text };
        const hash = createHash("sha256")
          .update(
            JSON.stringify({
              payload,
              embeddingModel,
              embeddingDimensions,
              task: "RETRIEVAL_DOCUMENT",
            }),
          )
          .digest("hex");
        const old = await db.query(
          "SELECT content_hash FROM carproof_eval.maintenance_passages WHERE dataset=$1 AND passage_id=$2",
          [maintenanceDataset, passageId],
        );
        if (old.rows[0]?.content_hash === hash) {
          count++;
          continue;
        }
        const vector = await embed(text, "RETRIEVAL_DOCUMENT");
        await db.query(
          `INSERT INTO carproof_eval.maintenance_passages(dataset,passage_id,source_id,make,model,year_from,year_to,variant,embedding_model,embedding_dimensions,embedding,content_hash,payload)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::vector,$12,$13)
   ON CONFLICT(dataset,passage_id) DO UPDATE SET embedding=excluded.embedding,embedding_model=excluded.embedding_model,embedding_dimensions=excluded.embedding_dimensions,content_hash=excluded.content_hash,payload=excluded.payload,make=excluded.make,model=excluded.model,year_from=excluded.year_from,year_to=excluded.year_to,variant=excluded.variant,source_id=excluded.source_id`,
          [
            maintenanceDataset,
            passageId,
            ref.sourceId,
            ref.make,
            ref.model,
            ref.yearFrom,
            ref.yearTo,
            ref.variant,
            embeddingModel,
            embeddingDimensions,
            JSON.stringify(vector),
            hash,
            JSON.stringify(payload),
          ],
        );
        count++;
      }
    }
    console.log(
      JSON.stringify(
        {
          status: "SEEDED",
          synthetic: true,
          table: "carproof_eval.maintenance_passages",
          embeddingModel,
          embeddingDimensions,
          passages: count,
        },
        null,
        2,
      ),
    );
  }
} catch {
  console.error(
    "FAIL: ingestion failed; check DATABASE_URL, GEMINI_API_KEY, migrations and model access. No user data was deleted.",
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

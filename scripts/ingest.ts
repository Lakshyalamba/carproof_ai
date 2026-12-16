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
  maintenancePilotDataset,
} from "../server/config";
import { pilotReferences } from "./maintenance-pilot";

const pilot = process.argv.includes("--pilot");
const dataset = pilot ? maintenancePilotDataset : maintenanceDataset;
try {
  const blockers = configurationBlockers();
  if (demo) blockers.push("DEMO_MODE=false");
  if (blockers.length) {
    console.log(
      JSON.stringify({ status: "BLOCKED", dataset, blockers }, null, 2),
    );
    process.exitCode = 2;
  } else {
    const db = requireDatabase();
    const passages = pilot
      ? pilotReferences
      : (await loadReferences()).flatMap((ref) => {
          const words = ref.text.split(/\s+/);
          const chunks = [];
          for (let offset = 0; offset < words.length; offset += 180) {
            chunks.push({
              ...ref,
              passageId: `${ref.sourceId}:${offset}`,
              text: words.slice(offset, offset + 220).join(" "),
            });
          }
          return chunks;
        });
    let written = 0;
    let reused = 0;
    for (const payload of passages) {
      const { passageId, text } = payload;
      const embeddingInput = pilot ? `${payload.serviceItem}\n${text}` : text;
      const hash = createHash("sha256")
        .update(
          JSON.stringify({
            payload,
            embeddingModel,
            embeddingDimensions,
            task: "RETRIEVAL_DOCUMENT",
            ...(pilot ? { embeddingInput } : {}),
          }),
        )
        .digest("hex");
      const old = await db.query(
        "SELECT content_hash FROM carproof_eval.maintenance_passages WHERE dataset=$1 AND passage_id=$2",
        [dataset, passageId],
      );
      if (old.rows[0]?.content_hash === hash) {
        reused++;
        continue;
      }
      const vector = await embed(embeddingInput, "RETRIEVAL_DOCUMENT");
      const write = await db.query(
        `INSERT INTO carproof_eval.maintenance_passages AS existing(dataset,passage_id,source_id,make,model,year_from,year_to,variant,embedding_model,embedding_dimensions,embedding,content_hash,payload)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::vector,$12,$13)
   ON CONFLICT(dataset,passage_id) DO UPDATE SET embedding=excluded.embedding,embedding_model=excluded.embedding_model,embedding_dimensions=excluded.embedding_dimensions,content_hash=excluded.content_hash,payload=excluded.payload,make=excluded.make,model=excluded.model,year_from=excluded.year_from,year_to=excluded.year_to,variant=excluded.variant,source_id=excluded.source_id
   WHERE existing.content_hash IS DISTINCT FROM excluded.content_hash`,
        [
          dataset,
          passageId,
          payload.sourceId,
          payload.make,
          payload.model,
          payload.yearFrom,
          payload.yearTo,
          payload.variant,
          embeddingModel,
          embeddingDimensions,
          JSON.stringify(vector),
          hash,
          JSON.stringify(payload),
        ],
      );
      if (write.rowCount) written++;
      else reused++;
    }
    console.log(
      JSON.stringify(
        {
          status: "SEEDED",
          dataset,
          synthetic: !pilot,
          table: "carproof_eval.maintenance_passages",
          embeddingModel,
          embeddingDimensions,
          passages: passages.length,
          written,
          reused,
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

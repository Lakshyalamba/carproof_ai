import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { db, demo, mongoClient } from "../server/store";
import { embed } from "../server/providers";
import { loadReferences } from "../server/retrieval";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
  maintenanceCollection,
  maintenanceDataset,
  maintenanceIndex,
} from "../server/config";
class SetupError extends Error {}
try {
  const blockers = configurationBlockers();
  if (demo) blockers.push("DEMO_MODE=false");
  if (blockers.length) {
    console.log(JSON.stringify({ status: "BLOCKED", blockers }, null, 2));
    process.exitCode = 2;
  } else {
    try {
      await db!.createCollection(maintenanceCollection);
    } catch (e) {
      if ((e as { code?: number }).code !== 48) throw e;
    }
    const collection = db!.collection(maintenanceCollection);
    const refs = await loadReferences();
    let count = 0;
    const index = JSON.parse(await readFile("data/vector-index.json", "utf8"));
    if (
      index.definition.fields.find((f: any) => f.type === "vector")
        .numDimensions !== embeddingDimensions
    )
      throw new SetupError(
        "EMBEDDING_DIMENSIONS differs from data/vector-index.json; update the index definition and recreate its named index before ingesting.",
      );
    const existingIndex = await collection
      .listSearchIndexes(maintenanceIndex)
      .toArray()
      .catch(() => []);
    if (existingIndex.length) {
      const def =
        (existingIndex[0] as Record<string, any>).latestDefinition ||
        (existingIndex[0] as Record<string, any>).definition;
      if (!def || JSON.stringify(def) !== JSON.stringify(index.definition)) {
        // Compare semantic fields, ignoring JSON object property ordering.
        const expected = index.definition.fields;
        const actual = def?.fields;
        if (
          !actual ||
          expected.length !== actual.length ||
          expected.some(
            (f: any) =>
              !actual.some((a: any) =>
                Object.entries(f).every(([k, v]) => a[k] === v),
              ),
          )
        )
          throw new SetupError(
            "Existing Atlas index has a different definition. Update maintenance_vector on the dedicated evaluation collection using data/vector-index.json.",
          );
      }
    } else if (process.argv.includes("--create-index"))
      await collection.createSearchIndex(index);
    for (const ref of refs) {
      const words = ref.text.split(/\s+/);
      for (let offset = 0; offset < words.length; offset += 180) {
        const text = words.slice(offset, offset + 220).join(" ");
        const passageId = `${ref.sourceId}:${offset}`;
        const contentHash = createHash("sha256")
          .update(
            JSON.stringify({
              ...ref,
              text,
              embeddingModel,
              embeddingDimensions,
            }),
          )
          .digest("hex");
        const existing = await collection.findOne({
          dataset: maintenanceDataset,
          passageId,
        });
        if (existing?.contentHash === contentHash) {
          count++;
          continue;
        }
        // Deterministic _id makes re-ingestion idempotent without deleting other documents.
        await collection.updateOne(
          { _id: `${maintenanceDataset}:${passageId}` as any },
          {
            $set: {
              ...ref,
              passageId,
              text,
              dataset: maintenanceDataset,
              embeddingModel,
              embeddingDimensions,
              contentHash,
              embedding: await embed(text),
            },
          },
          { upsert: true },
        );
        count++;
      }
    }
    console.log(
      JSON.stringify(
        {
          status: "SEEDED",
          synthetic: true,
          collection: maintenanceCollection,
          embeddingModel,
          embeddingDimensions,
          passages: count,
          index: maintenanceIndex,
          next: "Wait until the Atlas index is queryable, then run npm run evaluate:rag. No live success is inferred from ingestion alone.",
        },
        null,
        2,
      ),
    );
  }
} catch (e) {
  console.error(
    e instanceof SetupError
      ? e.message
      : "Ingestion failed. Check connectivity, credentials, collection and index definition. Existing data was not deleted.",
  );
  process.exitCode = 1;
} finally {
  await mongoClient?.close();
}

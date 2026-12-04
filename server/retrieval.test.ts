import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  retrieve,
  loadReferences,
  vehicleFilter,
  vectorPipeline,
  type RetrievalAdapters,
} from "./retrieval";
import { embeddingDimensions } from "./config";
import type { Case } from "./domain";
const c: Case = {
  id: "scope",
  name: "synthetic test",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
};
function live(overrides: Partial<RetrievalAdapters> = {}): RetrievalAdapters {
  return {
    mode: "live",
    blockers: () => [],
    fixtures: loadReferences,
    variants: async () => ["Petrol", "Diesel"],
    embed: async () => Array(embeddingDimensions).fill(0.1),
    aggregate: async () =>
      (await loadReferences()).filter((r) => r.variant === "Petrol"),
    ...overrides,
  };
}

test("Atlas pipeline prefilters make, model, year, variant, dataset and embedding configuration", async () => {
  let actual: unknown;
  const r = await retrieve(
    c,
    "engine oil interval",
    live({
      aggregate: async (pipeline) => {
        actual = pipeline;
        return (await loadReferences()).filter((r) => r.variant === "Petrol");
      },
    }),
  );
  assert.equal(r.state, "matched");
  assert.equal(r.queryEmbedded, true);
  assert.equal(r.atlasQueried, true);
  assert.deepEqual(
    (actual as ReturnType<typeof vectorPipeline>)[0].$vectorSearch?.filter,
    vehicleFilter(c),
  );
  const filter = vehicleFilter(c);
  assert.equal(filter.variant, "Petrol");
  assert.equal(filter.make, c.make);
  assert.equal(filter.model, c.model);
  assert.deepEqual(filter.yearFrom, { $lte: 2019 });
  assert.deepEqual(filter.yearTo, { $gte: 2019 });
  const index = JSON.parse(await readFile("data/vector-index.json", "utf8"));
  for (const key of Object.keys(filter))
    assert.ok(
      index.definition.fields.some(
        (f: any) => f.type === "filter" && f.path === key,
      ),
      `Missing index field ${key}`,
    );
  assert.equal(
    index.definition.fields.find((f: any) => f.type === "vector").numDimensions,
    embeddingDimensions,
  );
});
test("wrong variant from a vector provider is rejected, not silently shown", async () => {
  const r = await retrieve(
    c,
    "oil",
    live({
      aggregate: async () =>
        (await loadReferences()).filter((r) => r.variant === "Diesel"),
    }),
  );
  assert.equal(r.state, "retrieval_error");
  assert.deepEqual(r.passages, []);
});
test("missing variant asks for selection before embedding or vector search", async () => {
  let paid = 0;
  const r = await retrieve(
    { ...c, variant: "" },
    "oil",
    live({
      embed: async () => {
        paid++;
        return [];
      },
      aggregate: async () => {
        paid++;
        return [];
      },
    }),
  );
  assert.equal(r.state, "ambiguous_variant");
  assert.deepEqual(r.variants, ["Diesel", "Petrol"]);
  assert.equal(paid, 0);
});
test("no applicable reference and missing configuration never fall back to fixtures", async () => {
  let paid = 0;
  const noMatch = await retrieve(
    { ...c, model: "Baleno" },
    "oil",
    live({
      variants: async () => [],
      embed: async () => {
        paid++;
        return [];
      },
    }),
  );
  assert.equal(noMatch.state, "unavailable");
  assert.equal(paid, 0);
  const blocked = await retrieve(
    c,
    "oil",
    live({
      blockers: () => ["OPENAI_API_KEY"],
      fixtures: async () => {
        throw Error("Fallback forbidden");
      },
    }),
  );
  assert.equal(blocked.state, "configuration_missing");
  assert.equal(blocked.executionMode, "live");
  assert.equal(blocked.queryEmbedded, false);
});
test("unavailable Atlas and wrong embedding dimensions are explicit errors", async () => {
  const unavailable = await retrieve(
    c,
    "oil",
    live({
      variants: async () => {
        throw Error("private-host-secret");
      },
    }),
  );
  assert.equal(unavailable.state, "retrieval_error");
  assert.ok(!JSON.stringify(unavailable).includes("private-host-secret"));
  const wrong = await retrieve(c, "oil", live({ embed: async () => [0.1] }));
  assert.equal(wrong.state, "retrieval_error");
  assert.equal(wrong.atlasQueried, false);
});

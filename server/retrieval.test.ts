import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  retrieve,
  loadReferences,
  vehicleFilter,
  vectorQuery,
  type RetrievalAdapters,
} from "./retrieval";
import {
  embeddingDimensions,
  maintenanceDataset,
  maintenancePilotDataset,
} from "./config";
import { pilotReferences, pilotSource } from "../scripts/maintenance-pilot";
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

test("SQL query prefilters make, model, year, variant, dataset and embedding configuration", async () => {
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
  assert.equal(r.postgresQueried, true);
  const query = actual as ReturnType<typeof vectorQuery>;
  assert.match(query.text, /WITH scoped AS MATERIALIZED/);
  assert.match(query.text, /year_from <= \$4 AND year_to >= \$4/);
  assert.match(query.text, /variant=\$5/);
  assert.match(query.text, /embedding <=> \$8::vector/);
  assert.equal(query.values[0], maintenanceDataset);
  assert.deepEqual(query.values.slice(1, 5), [
    c.make,
    c.model,
    c.year,
    c.variant,
  ]);
  assert.equal(vehicleFilter(c).year, 2019);
  const sql = await readFile("migrations/002_maintenance_vectors.sql", "utf8");
  assert.match(sql, /vector\(768\)/);
  assert.equal(embeddingDimensions, 768);
});
test("the pilot uses its own dataset for variant discovery and vector lookup", async () => {
  const pilotCase = {
    ...c,
    make: pilotSource.make,
    model: pilotSource.model,
    year: pilotSource.yearFrom,
    variant: pilotSource.variant,
  };
  let vectorReads = 0;
  const adapters = live({
    variants: async (filter) => {
      assert.equal(filter.dataset, maintenancePilotDataset);
      assert.equal(filter.variant, undefined);
      return [pilotSource.variant];
    },
    aggregate: async (query) => {
      vectorReads++;
      assert.equal(query.values[0], maintenancePilotDataset);
      assert.equal(query.values[4], pilotSource.variant);
      return pilotReferences;
    },
  });
  const ask = (variant: string) =>
    retrieve(
      { ...pilotCase, variant },
      "grease cup interval",
      adapters,
      maintenancePilotDataset,
    );
  const match = await ask(pilotSource.variant);
  assert.equal(match.state, "matched");
  assert.deepEqual(match.passages, pilotReferences);
  assert.ok(match.queryEmbedded && match.postgresQueried);

  const wrong = await ask("Sedan");
  assert.equal(wrong.state, "unavailable");
  assert.deepEqual(wrong.passages, []);
  assert.equal(wrong.queryEmbedded, false);

  const missing = await ask("");
  assert.equal(missing.state, "ambiguous_variant");
  assert.deepEqual(missing.variants, [pilotSource.variant]);
  assert.deepEqual(missing.passages, []);
  assert.equal(missing.queryEmbedded, false);
  assert.equal(vectorReads, 1);

  const blocked = await retrieve(
    pilotCase,
    "grease cup interval",
    {
      ...adapters,
      mode: "demo",
    },
    maintenancePilotDataset,
  );
  assert.equal(blocked.state, "configuration_missing");
  assert.deepEqual(blocked.passages, []);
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
      blockers: () => ["GEMINI_API_KEY"],
      fixtures: async () => {
        throw Error("Fallback forbidden");
      },
    }),
  );
  assert.equal(blocked.state, "configuration_missing");
  assert.equal(blocked.executionMode, "live");
  assert.equal(blocked.queryEmbedded, false);
});
test("unavailable PostgreSQL and wrong embedding dimensions are explicit errors", async () => {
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
  assert.equal(wrong.postgresQueried, false);
});

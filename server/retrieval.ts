import { readFile } from "node:fs/promises";
import { ReferenceSchema, matches, type Reference, type Case } from "./domain";
import { demo, db } from "./store";
import { embed } from "./providers";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
  maintenanceCollection,
  maintenanceDataset,
  maintenanceIndex,
} from "./config";

export type RetrievalState =
  | "matched"
  | "ambiguous_variant"
  | "unavailable"
  | "configuration_missing"
  | "retrieval_error";
export type Retrieval = {
  state: RetrievalState;
  passages: Reference[];
  variants: string[];
  executionMode: "demo" | "live";
  queryEmbedded: boolean;
  atlasQueried: boolean;
  embeddingModel: string;
  embeddingDimensions: number;
  collection: string;
  sourceIds: string[];
  filter: Record<string, unknown>;
  message?: string;
};
export function vehicleFilter(
  c: Case,
  variant = true,
): Record<string, unknown> {
  return {
    make: c.make.trim(),
    model: c.model.trim(),
    yearFrom: { $lte: c.year },
    yearTo: { $gte: c.year },
    ...(variant ? { variant: c.variant.trim() } : {}),
    dataset: maintenanceDataset,
    embeddingModel,
    embeddingDimensions,
  };
}
export function vectorPipeline(c: Case, vector: number[]) {
  return [
    {
      $vectorSearch: {
        index: maintenanceIndex,
        path: "embedding",
        queryVector: vector,
        numCandidates: 40,
        limit: 4,
        filter: vehicleFilter(c),
      },
    },
    { $project: { embedding: 0, _id: 0 } },
  ];
}
export interface RetrievalAdapters {
  mode: "demo" | "live";
  blockers: () => string[];
  fixtures: () => Promise<Reference[]>;
  variants: (filter: Record<string, unknown>) => Promise<string[]>;
  embed: (query: string) => Promise<number[]>;
  aggregate: (
    pipeline: ReturnType<typeof vectorPipeline>,
  ) => Promise<unknown[]>;
}
export async function retrieve(
  c: Case,
  query: string,
  a: RetrievalAdapters,
): Promise<Retrieval> {
  const result: Retrieval = {
    state: "unavailable",
    passages: [],
    variants: [],
    executionMode: a.mode,
    queryEmbedded: false,
    atlasQueried: false,
    embeddingModel,
    embeddingDimensions,
    collection: maintenanceCollection,
    sourceIds: [],
    filter: vehicleFilter(c),
  };
  if (a.mode === "live" && a.blockers().length)
    return {
      ...result,
      state: "configuration_missing",
      message: `Configure locally: ${a.blockers().join(", ")}. No demo fallback was used.`,
    };
  try {
    if (a.mode === "demo") {
      const refs = await a.fixtures();
      result.variants = [
        ...new Set(
          refs
            .filter((r) => matches({ ...r, variant: c.variant }, c))
            .map((r) => r.variant),
        ),
      ].sort();
      if (!c.variant.trim())
        return {
          ...result,
          state: result.variants.length ? "ambiguous_variant" : "unavailable",
        };
      result.passages = refs.filter((r) => matches(r, c));
    } else {
      result.variants = (await a.variants(vehicleFilter(c, false))).sort();
      if (!c.variant.trim())
        return {
          ...result,
          state: result.variants.length ? "ambiguous_variant" : "unavailable",
        };
      // Match scope first. No embedding or LLM guidance when sources cannot apply.
      if (!result.variants.includes(c.variant.trim())) return result;
      const vector = await a.embed(query);
      result.queryEmbedded = true;
      if (
        vector.length !== embeddingDimensions ||
        vector.some((v) => !Number.isFinite(v))
      )
        throw Error("Embedding dimension mismatch");
      result.atlasQueried = true;
      result.passages = ReferenceSchema.array().parse(
        await a.aggregate(vectorPipeline(c, vector)),
      );
      if (result.passages.some((r) => !matches(r, c)))
        throw Error("Atlas returned an out-of-scope reference");
    }
    result.sourceIds = [...new Set(result.passages.map((r) => r.sourceId))];
    result.state = result.passages.length ? "matched" : "unavailable";
    return result;
  } catch {
    // Do not return driver errors: they may contain a database host or credentials.
    return {
      ...result,
      state: "retrieval_error",
      passages: [],
      sourceIds: [],
      message:
        "Maintenance retrieval failed. Check Atlas connectivity, collection, queryable index and embedding configuration. No demo fallback was used.",
    };
  }
}
export async function loadReferences() {
  return ReferenceSchema.array().parse(
    JSON.parse(await readFile("data/reference.json", "utf8")),
  );
}
export function search(c: Case, query: string) {
  return retrieve(c, query, {
    mode: demo ? "demo" : "live",
    blockers: configurationBlockers,
    fixtures: loadReferences,
    variants: async (filter) =>
      db!.collection(maintenanceCollection).distinct("variant", filter),
    embed,
    aggregate: async (pipeline) =>
      db!
        .collection(maintenanceCollection)
        .aggregate(pipeline, { maxTimeMS: 15000 })
        .toArray(),
  });
}

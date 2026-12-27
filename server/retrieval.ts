import { trustedPilot, applicable } from "./maintenance-grounding";
import { readFile } from "node:fs/promises";
import { ReferenceSchema, matches, type Reference, type Case } from "./domain";
import { demo } from "./store";
import { embed } from "./providers";
import {
  vehicleFilter,
  vectorQuery,
  variants,
  nearest,
  type VehicleFilter,
} from "./vector-store";
export { vehicleFilter, vectorQuery } from "./vector-store";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
  maintenanceDataset,
  maintenancePilotDataset,
  type MaintenanceDataset,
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
  postgresQueried: boolean;
  embeddingModel: string;
  embeddingDimensions: number;
  table: string;
  sourceIds: string[];
  filter: VehicleFilter;
  message?: string;
};
export interface RetrievalAdapters {
  mode: "demo" | "live";
  blockers: () => string[];
  fixtures: () => Promise<Reference[]>;
  variants: (filter: VehicleFilter) => Promise<string[]>;
  embed: (query: string) => Promise<number[]>;
  aggregate: (pipeline: ReturnType<typeof vectorQuery>) => Promise<unknown[]>;
}
export async function retrieve(
  c: Case,
  query: string,
  a: RetrievalAdapters,
  dataset: MaintenanceDataset = maintenanceDataset,
): Promise<Retrieval> {
  const result: Retrieval = {
    state: "unavailable",
    passages: [],
    variants: [],
    executionMode: a.mode,
    queryEmbedded: false,
    postgresQueried: false,
    embeddingModel,
    embeddingDimensions,
    table: "carproof_eval.maintenance_passages",
    sourceIds: [],
    filter: vehicleFilter(c, true, dataset),
  };
  const blockers =
    a.mode === "live"
      ? a.blockers()
      : dataset === maintenancePilotDataset
        ? ["DEMO_MODE=false"]
        : [];
  if (blockers.length)
    return {
      ...result,
      state: "configuration_missing",
      message: `Configure locally: ${blockers.join(", ")}. No demo fallback was used.`,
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
      ].sort((a, b) => a.localeCompare(b, "en"));
      if (!c.variant.trim())
        return {
          ...result,
          state: result.variants.length ? "ambiguous_variant" : "unavailable",
        };
      result.passages = refs.filter((r) => r.synthetic && applicable(r, c));
    } else {
      result.variants = (
        await a.variants(vehicleFilter(c, false, dataset))
      ).sort((a, b) => a.localeCompare(b, "en"));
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
      result.postgresQueried = true;
      result.passages = ReferenceSchema.array().parse(
        await a.aggregate(vectorQuery(c, vector, dataset)),
      );
      if (result.passages.some((r) => !applicable(r, c)))
        throw Error("PostgreSQL returned an out-of-scope reference");
      if (
        result.passages.some((r) =>
          dataset === maintenancePilotDataset ? !trustedPilot(r) : !r.synthetic,
        )
      )
        throw Error("Unexpected maintenance dataset provenance");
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
        "Maintenance retrieval failed. Check PostgreSQL connectivity, migrations and Gemini embedding configuration. No demo fallback was used.",
    };
  }
}
export async function loadReferences() {
  return ReferenceSchema.array().parse(
    JSON.parse(await readFile("data/reference.json", "utf8")),
  );
}
export function search(c: Case, query: string, dataset?: MaintenanceDataset) {
  return retrieve(
    c,
    query,
    {
      mode: demo ? "demo" : "live",
      blockers: configurationBlockers,
      fixtures: loadReferences,
      variants,
      embed,
      aggregate: nearest,
    },
    dataset,
  );
}

import { requireDatabase } from "./database";
import {
  embeddingModel,
  embeddingDimensions,
  maintenanceDataset,
  type MaintenanceDataset,
} from "./config";
import type { Case } from "./domain";
export function vehicleFilter(
  c: Case,
  variant = true,
  dataset: MaintenanceDataset = maintenanceDataset,
) {
  return {
    make: c.make.trim(),
    model: c.model.trim(),
    year: c.year,
    ...(variant ? { variant: c.variant.trim() } : {}),
    dataset,
    embeddingModel,
    embeddingDimensions,
  };
}
export type VehicleFilter = ReturnType<typeof vehicleFilter>;
export function vectorQuery(
  c: Case,
  vector: number[],
  dataset: MaintenanceDataset = maintenanceDataset,
) {
  const filter = vehicleFilter(c, true, dataset);
  return {
    text: `WITH scoped AS MATERIALIZED (
 SELECT payload,embedding FROM carproof_eval.maintenance_passages
 WHERE dataset=$1 AND make=$2 AND model=$3 AND year_from <= $4 AND year_to >= $4
 AND variant=$5 AND embedding_model=$6 AND embedding_dimensions=$7
 ) SELECT payload FROM scoped ORDER BY embedding <=> $8::vector LIMIT 4`,
    values: [
      filter.dataset,
      filter.make,
      filter.model,
      filter.year,
      filter.variant,
      filter.embeddingModel,
      filter.embeddingDimensions,
      JSON.stringify(vector),
    ],
  };
}
export async function variants(filter: VehicleFilter) {
  const r = await requireDatabase().query(
    "SELECT DISTINCT variant FROM carproof_eval.maintenance_passages WHERE dataset=$1 AND make=$2 AND model=$3 AND year_from <= $4 AND year_to >= $4 AND embedding_model=$5 AND embedding_dimensions=$6",
    [
      filter.dataset,
      filter.make,
      filter.model,
      filter.year,
      filter.embeddingModel,
      filter.embeddingDimensions,
    ],
  );
  return r.rows.map((r) => r.variant as string);
}
export async function nearest(query: ReturnType<typeof vectorQuery>) {
  return (await requireDatabase().query(query)).rows.map((r) => r.payload);
}

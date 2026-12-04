import "dotenv/config";
export const embeddingModel =
  process.env.EMBEDDING_MODEL || "text-embedding-3-small";
export const embeddingDimensions = Number(
  process.env.EMBEDDING_DIMENSIONS || 1536,
);
export const maintenanceCollection =
  process.env.MAINTENANCE_COLLECTION || "maintenance_eval_v1";
export const maintenanceIndex = "maintenance_vector";
export const maintenanceDataset = "carproof-maintenance-eval-v1";
export function configurationBlockers(): string[] {
  const missing = ["OPENAI_API_KEY", "MONGODB_URI"].filter(
    (key) => !process.env[key]?.trim(),
  );
  if (
    !Number.isInteger(embeddingDimensions) ||
    embeddingDimensions < 1 ||
    embeddingDimensions > 3072
  )
    missing.push("EMBEDDING_DIMENSIONS (integer 1–3072 required)");
  if (!/^maintenance_(dev|eval)[a-z0-9_]*$/.test(maintenanceCollection))
    missing.push(
      "MAINTENANCE_COLLECTION (must start maintenance_dev or maintenance_eval)",
    );
  return missing;
}

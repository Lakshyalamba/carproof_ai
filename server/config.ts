import "dotenv/config";
export const generationModel =
  process.env.GEMINI_GENERATION_MODEL || "gemini-3.5-flash-lite";
export const embeddingModel =
  process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001";
export const embeddingDimensions = 768;
export const maintenanceDataset = "carproof-maintenance-eval-v1";
export const maintenancePilotDataset =
  "carproof-maintenance-ford-1919-pilot-v1";
export type MaintenanceDataset =
  typeof maintenanceDataset | typeof maintenancePilotDataset;
export const caseOwner = process.env.CASE_OWNER_ID || "local";
export function configurationBlockers() {
  return ["GEMINI_API_KEY", "DATABASE_URL"].filter(
    (key) => !process.env[key]?.trim(),
  );
}

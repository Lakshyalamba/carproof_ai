// Explicit Node preload for local staging only. This directory is excluded
// from the deployment contexts. No production startup path imports this file.
import { existsSync } from "node:fs";
import { budgetGeminiFetch } from "./gemini-budget.ts";

const directory = process.env.CARPROOF_GEMINI_BUDGET_DIR;
if (
  !directory ||
  existsSync(".env") ||
  process.env.HOST !== "127.0.0.1" ||
  process.env.DEMO_MODE !== "false" ||
  process.env.PUBLIC_DEMO !== "false" ||
  process.env.NODE_ENV === "production" ||
  process.env.GOOGLE_GEMINI_BASE_URL ||
  process.env.GOOGLE_VERTEX_BASE_URL ||
  process.env.GOOGLE_GENAI_USE_VERTEXAI ||
  process.env.GOOGLE_GENAI_USE_ENTERPRISE
)
  throw Error(
    "Configure an isolated loopback staging run with the default Gemini API",
  );

globalThis.fetch = budgetGeminiFetch(directory, globalThis.fetch);

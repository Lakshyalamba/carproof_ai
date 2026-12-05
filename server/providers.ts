import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { embeddingModel, embeddingDimensions } from "./config";
export { generate } from "./generation";
export async function embed(
  input: string,
  taskType: "RETRIEVAL_QUERY" | "RETRIEVAL_DOCUMENT" = "RETRIEVAL_QUERY",
) {
  if (!process.env.GEMINI_API_KEY) throw Error("GEMINI_API_KEY is required");
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { timeout: 45000 },
  });
  const r = await ai.models.embedContent({
    model: embeddingModel,
    contents: input,
    config: { taskType, outputDimensionality: embeddingDimensions },
  });
  const vector = z
    .array(z.number().finite())
    .length(embeddingDimensions)
    .parse(r.embeddings?.[0]?.values);
  const norm = Math.hypot(...vector);
  if (!norm) throw Error("Embedding is a zero vector");
  return vector.map((v) => v / norm);
}
export { extractPdf as extract } from "./document-extraction";

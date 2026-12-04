import "dotenv/config";
import { MongoClient } from "mongodb";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { Case, Doc } from "./domain";
export const demo = process.env.DEMO_MODE !== "false";
export const mongoClient = process.env.MONGODB_URI
  ? new MongoClient(process.env.MONGODB_URI, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    })
  : null;
export const db =
  mongoClient?.db(process.env.MONGODB_DATABASE || "carproof") || null;
export type Store = { cases: Case[]; documents: Doc[] };
export async function read(): Promise<Store> {
  if (db) {
    const row = await db
      .collection("workspace")
      .findOne({ _id: "state" as any });
    return row
      ? { cases: row.cases, documents: row.documents }
      : { cases: [], documents: [] };
  }
  try {
    return JSON.parse(await readFile("data/store.json", "utf8"));
  } catch {
    return { cases: [], documents: [] };
  }
}
let queue = Promise.resolve();
export function mutate(fn: (s: Store) => void) {
  const next = queue.then(async () => {
    const s = await read();
    fn(s);
    if (db)
      await db
        .collection("workspace")
        .replaceOne({ _id: "state" as any }, { ...s } as any, { upsert: true });
    else {
      await mkdir("data", { recursive: true });
      await writeFile("data/store.json", JSON.stringify(s, null, 2));
    }
  });
  queue = next.catch(() => {});
  return next;
}

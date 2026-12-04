import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { requireDatabase } from "./database";
export async function migrate() {
  const client = await requireDatabase().connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('carproof-schema-migrations'))",
    );
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    for (const file of (await readdir("migrations"))
      .filter((f) => /^\d+.*\.sql$/.test(f))
      .sort()) {
      const sql = await readFile(`migrations/${file}`, "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      const existing = await client.query(
        "SELECT checksum FROM schema_migrations WHERE version=$1",
        [file],
      );
      if (existing.rows.length) {
        if (existing.rows[0].checksum !== checksum)
          throw Error("An applied migration was modified");
        continue;
      }
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations(version,checksum) VALUES($1,$2)",
        [file, checksum],
      );
    }
    await client.query("COMMIT");
  } catch {
    await client.query("ROLLBACK");
    throw Error(
      "Database migrations failed. Check DATABASE_URL, pgvector permissions and migration checksums.",
    );
  } finally {
    client.release();
  }
}

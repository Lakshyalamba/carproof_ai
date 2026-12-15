import { requireDatabase, closeDatabase } from "../server/database";
import { jobVerificationSql } from "../server/job-verification";
const client = await requireDatabase().connect();
try {
  await client.query("BEGIN");
  for (const sql of jobVerificationSql()) await client.query(sql);
  await client.query("COMMIT");
  console.log(
    "PASS job claim/recovery, completion fencing, ownership, targeted facts, deletion cascades and cleanup references; probe rows rolled back. No Gemini or object-storage calls.",
  );
} catch {
  await client.query("ROLLBACK").catch(() => {});
  console.error(
    "Job database checks failed. Verify DATABASE_URL and apply migrations 001–005. User data was preserved.",
  );
  process.exitCode = 1;
} finally {
  client.release();
  await closeDatabase();
}

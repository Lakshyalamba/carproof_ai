import { migrate } from "../server/migrations";
import { pool, closeDatabase } from "../server/database";
try {
  if (!pool) {
    console.log("BLOCKED: configure DATABASE_URL locally");
    process.exitCode = 2;
  } else {
    await migrate();
    console.log("PASS: versioned application and pgvector migrations applied");
  }
} catch {
  console.error(
    "FAIL: migrations could not be applied; check database connectivity and extension permissions.",
  );
  process.exitCode = 1;
} finally {
  await closeDatabase();
}

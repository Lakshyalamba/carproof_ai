import "dotenv/config";
import { createServer } from "node:http";
import { startServer } from "./startup";
import { pdfLimits } from "./pdf-limits";

let stage = "CONFIGURATION";
async function main() {
  pdfLimits(process.env);
  for (const name of ["PUBLIC_DEMO", "DEMO_MODE"])
    if (
      process.env[name] !== undefined &&
      !["true", "false"].includes(process.env[name]!)
    )
      throw Error("Mode");
  const { publicDemo } = await import("./portfolio");
  if (publicDemo) {
    stage = "PUBLIC_FIXTURES";
    const { validatePublic } = await import("./readiness");
    await validatePublic();
  }
  stage = "CONFIGURATION";
  const { demo, read } = await import("./store");
  const { pool, closeDatabase } = await import("./database");
  const { usageLimits } = await import("./usage");
  const { jobAttempts } = await import("./jobs");
  usageLimits();
  jobAttempts();
  if (!demo) {
    if (!["local", "s3"].includes(process.env.PDF_STORAGE ?? "local"))
      throw Error("Storage mode");
    const { authConfigured } = await import("./auth");
    if (!pool || !authConfigured()) throw Error("Workspace configuration");
    if (
      process.env.PDF_STORAGE === "s3" &&
      ![
        "PDF_STORAGE_BUCKET",
        "AWS_ENDPOINT_URL_S3",
        "AWS_REGION",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
      ].every((key) => process.env[key]?.trim())
    )
      throw Error("Storage configuration");
    stage = "WORKSPACE_DATABASE";
    try {
      await pool.query(
        "SELECT 1 FROM extraction_jobs, storage_cleanup_jobs LIMIT 0",
      );
    } catch {
      await closeDatabase();
      throw Error("Database unavailable");
    }
  }
  stage = "APPLICATION";
  if (!publicDemo && demo && !(await read()).cases.length)
    await import("../scripts/seed");
  const { app } = await import("./app");
  const { startWorkers } = await import("./worker");
  app.locals.ready = true;
  const server = createServer(app);
  server.requestTimeout = 60000;
  const port = Number(process.env.PORT || 3001);
  if (!(await startServer(server, port, process.env.HOST || "127.0.0.1")))
    await closeDatabase();
  else {
    const stop = startWorkers();
    for (const signal of ["SIGTERM", "SIGINT"] as const)
      process.once(signal, () => {
        app.locals.ready = false;
        const drained = new Promise<void>((resolve) =>
          server.close(() => resolve()),
        );
        const timer = setTimeout(() => {
          server.closeAllConnections();
          process.exit(0);
        }, 5000);
        void Promise.all([stop(), drained])
          .then(closeDatabase)
          .finally(() => {
            clearTimeout(timer);
            process.exit(0);
          });
      });
  }
}
try {
  await main();
} catch {
  console.error(
    "CarProof startup failed (" +
      stage +
      "). Check mode, resource limits and required deployment files or services.",
  );
  process.exitCode = 1;
}

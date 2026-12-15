import { publicDemo } from "./portfolio";
import { demo, read } from "./store";
if (!publicDemo && demo && !(await read()).cases.length)
  await import("../scripts/seed");
import { app } from "./app";
import { createServer } from "node:http";
import { startServer } from "./startup";
import { closeDatabase } from "./database";
import { startWorkers } from "./worker";
const server = createServer(app);
const port = Number(process.env.PORT || 3001);
if (!(await startServer(server, port, process.env.HOST || "127.0.0.1")))
  await closeDatabase();
else {
  const stop = startWorkers();
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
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

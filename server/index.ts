import { publicDemo } from "./portfolio";
import { demo, read } from "./store";
if (!publicDemo && demo && !(await read()).cases.length)
  await import("../scripts/seed");
import { app } from "./app";
import { createServer } from "node:http";
import { startServer } from "./startup";
import { closeDatabase } from "./database";
const port = Number(process.env.PORT || 3001);
if (
  !(await startServer(createServer(app), port, process.env.HOST || "127.0.0.1"))
)
  await closeDatabase();

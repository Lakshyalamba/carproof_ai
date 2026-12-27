// Outside both image contexts. Exercise session middleware against an empty synthetic store.
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
const root = process.cwd();
const temp = mkdtempSync(resolve(tmpdir(), "carproof-browser-"));
process.on("exit", () => {
  process.chdir(root);
  rmSync(temp, { recursive: true, force: true });
});
process.chdir(temp);
mkdirSync("uploads");
mkdirSync("data");
for (const name of ["parts.json", "reference.json", "maintenance-pilot.json"])
  copyFileSync(resolve(root, "data", name), "data/" + name);
symlinkSync(resolve(root, "dist"), "dist");
Object.assign(process.env, {
  DEMO_MODE: "true",
  PUBLIC_DEMO: "false",
  AUTH_ALLOWED_ORIGINS: "http://127.0.0.1:3216",
  PDF_STORAGE: "local",
});
const { createApp } = await import("../server/app");
const app = createApp({
  live: true,
  verifySession: async (req) => {
    const fixture = req.headers.cookie?.match(/^fixture=(buyer|other)$/)?.[1];
    return fixture
      ? {
          id: `test-${fixture}`,
          name: fixture,
          email: `${fixture}@example.test`,
          emailVerified: true,
        }
      : null;
  },
});
app.listen(3216, "127.0.0.1");
process.once("SIGTERM", () => process.exit(0));

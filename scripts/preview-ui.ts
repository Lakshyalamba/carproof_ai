// Local-only visual QA: isolated temporary synthetic store. Never part of the release.
import { mkdtemp, mkdir, writeFile, cp, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const root = process.cwd();
process.env.DEMO_MODE = "true";
process.env.PUBLIC_DEMO = "false";
const temp = await mkdtemp(path.join(os.tmpdir(), "carproof-ui-"));
await mkdir(path.join(temp, "data"));
await mkdir(path.join(temp, "uploads"));
for (const file of ["reference.json", "parts.json"])
  await cp(path.join(root, "data", file), path.join(temp, "data", file));
await symlink(path.join(root, "dist"), path.join(temp, "dist"));
await cp(
  path.join(root, "release/portfolio/portfolio-data"),
  path.join(temp, "portfolio-data"),
  { recursive: true },
);
const sample = JSON.parse(
  await (
    await import("node:fs/promises")
  ).readFile(path.join(temp, "portfolio-data/store.json"), "utf8"),
);
const cases = [
  ...sample.cases,
  {
    ...sample.cases[0],
    id: "missing",
    name: "Synthetic · identity and variant unknown",
    variant: "",
  },
  {
    ...sample.cases[0],
    id: "unmatched",
    name: "Synthetic · no matching reference",
    model: "Baleno",
  },
  {
    ...sample.cases[0],
    id: "states",
    name: "Synthetic · document review states",
  },
];
const fact = {
  date: null,
  km: null,
  identity: null,
  items: [],
  notes: [],
  page: 1,
  excerpt: "Synthetic unreadable document",
  reviewReasons: ["Mileage and date are unreadable."],
};
const documents = [
  ...sample.documents,
  {
    id: "unavailable-pdf",
    caseId: "states",
    name: "synthetic-unavailable.pdf",
    kind: "listing",
    status: "ready",
    file: "portfolio-data/not-present.pdf",
    facts: [{ ...fact, reviewReasons: [] }],
  },
  ...["processing", "review", "failed"].map((status) => ({
    id: status,
    caseId: "states",
    name: `synthetic-${status}.pdf`,
    kind: "service",
    status,
    file: "portfolio-data/listing.pdf",
    facts: status === "review" ? [fact] : [],
    ...(status === "failed"
      ? { error: "Simulated provider HTTP 503. Retry this synthetic document." }
      : {}),
  })),
];
await writeFile(
  path.join(temp, "data/demo-store.json"),
  JSON.stringify({ cases, documents, answers: [] }),
);
process.chdir(temp);
const { createApp } = await import("../server/app");
const { answer } = await import("../server/agent");
let failed = false;
createApp({
  answerCase: async (c, q) => {
    if (q.toLowerCase().includes("temporary") && !failed) {
      failed = true;
      return {
        text: "Simulated Gemini HTTP 503. The provider is temporarily unavailable. Automatic retries stopped. Retry the question.",
        state: "provider_unavailable",
        retryable: true,
        question: q,
        mode: "SIMULATED UI CHECK · no provider call",
        executionMode: "demo",
        requestId: crypto.randomUUID(),
        citations: [],
        references: [],
        calls: [],
      } as any;
    }
    return answer(c, q);
  },
}).listen(3007, "127.0.0.1", () =>
  console.log(
    "SIMULATED UI ONLY http://127.0.0.1:3007 · isolated synthetic temporary store",
  ),
);

import { testPdf } from "../scripts/test-pdf";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

test("public portfolio is immutable and cannot read private local data, even with a forged session", async () => {
  process.env.PUBLIC_DEMO = "true";
  process.env.DEMO_MODE = "true";
  // Poison configuration proves the public path never contacts a database/provider.
  process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/private";
  process.env.GEMINI_API_KEY = "not-a-real-key";
  const cwd = process.cwd(),
    dir = await mkdtemp(path.join(os.tmpdir(), "carproof-public-"));
  process.chdir(dir);
  await mkdir("portfolio-data");
  await mkdir("data");
  const sample = {
    cases: [
      {
        id: "mileage",
        name: "Synthetic sample",
        make: "Maruti Suzuki",
        model: "Swift",
        year: 2019,
        variant: "Petrol",
      },
    ],
    documents: [
      {
        id: "mileage-service",
        caseId: "mileage",
        name: "scan.pdf",
        kind: "service",
        status: "ready",
        file: "portfolio-data/scan.pdf",
        facts: [
          {
            page: 2,
            km: 58000,
            date: "2025-06-14",
            identity: "SYNTHETIC",
            items: [],
            notes: [],
            excerpt: "58000 km",
          },
        ],
      },
    ],
    answers: [],
  };
  const original = JSON.stringify(sample);
  await writeFile("portfolio-data/store.json", original);
  await writeFile("portfolio-data/scan.pdf", await testPdf(2));
  const privateData = JSON.stringify({
    cases: [{ id: "secret-case", ownerId: "local", name: "PRIVATE_SENTINEL" }],
    documents: [
      { id: "secret-pdf", caseId: "secret-case", file: "private.pdf" },
    ],
    answers: [
      {
        id: "secret-answer",
        caseId: "secret-case",
        payload: { text: "PRIVATE_SENTINEL" },
      },
    ],
  });
  await writeFile("data/demo-store.json", privateData);
  await writeFile("data/store.json", privateData);
  const { createApp } = await import("./app");
  const app = createApp(),
    server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address() as { port: number },
    base = `http://127.0.0.1:${address.port}`;
  const request = (url: string, method = "GET") =>
    fetch(base + url, {
      method,
      headers: {
        Cookie: "forged-session=private",
        "X-CarProof-User": "victim",
        ...(method !== "GET" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method !== "GET" ? { body: "{}" } : {}),
    });
  try {
    assert.equal(
      (await (await request("/api/session")).json()).publicDemo,
      true,
    );
    assert.deepEqual(
      (await (await request("/api/cases")).json()).cases,
      sample.cases,
    );
    for (const route of [
      "/api/cases/secret-case",
      "/api/documents/secret-pdf/file",
      "/api/cases/secret-case/report",
      "/api/cases/secret-case/answers/secret-answer",
      "/api/cases/secret-case/answers",
    ]) {
      const r = await request(route);
      assert.equal(r.status, 404, route);
      assert.ok(!(await r.text()).includes("PRIVATE_SENTINEL"));
    }
    for (const [route, method] of [
      ["/api/cases", "POST"],
      ["/api/cases/mileage/documents", "POST"],
      ["/api/documents/mileage-service/retry", "POST"],
      ["/api/documents/mileage-service/facts/0", "PATCH"],
      ["/api/cases/mileage/report/items/mileage", "PATCH"],
      ["/api/cases/mileage/variant", "PATCH"],
      ["/api/auth/sign-in/email", "POST"],
    ])
      assert.equal((await request(route, method)).status, 403, route);
    assert.equal(
      (await request("/api/documents/mileage-service/file")).status,
      200,
    );
    assert.equal(await readFile("portfolio-data/store.json", "utf8"), original);
    const second = await fetch(base + "/api/cases/mileage/report");
    assert.equal(second.status, 200);
    assert.ok(!(await second.text()).includes("PRIVATE_SENTINEL"));
    assert.equal(await readFile("data/demo-store.json", "utf8"), privateData);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
});

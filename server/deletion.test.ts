import { testPdf } from "../scripts/test-pdf";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import type { Pool } from "pg";
import { createApp } from "./app";
import { call } from "./http-test-support";
import { inWorkspace } from "./workspace";
import { mutate } from "./store";
import { PostgresCleanup } from "./deletion";
import { removeStoredPdf } from "./document-storage";
function cleanupDatabase(shared = false) {
  const row = {
    file: "synthetic.pdf",
    state: "pending",
    token: "",
    attempts: 0,
    expired: false,
    removed: false,
    error: "",
  };
  const commands: any[] = [];
  const query = async (sql: string, args: any[] = []) => {
    commands.push({ sql, args });
    if (sql.startsWith("UPDATE storage_cleanup_jobs SET state='processing'")) {
      if (
        row.state !== "pending" &&
        !(row.state === "processing" && row.expired)
      )
        return { rows: [] };
      row.state = "processing";
      row.token = args[0];
      row.attempts++;
      row.expired = false;
      return { rows: [{ file: row.file, attempts: row.attempts }] };
    }
    if (sql.startsWith("SELECT 1 FROM app_documents"))
      return { rows: shared ? [{ one: 1 }] : [] };
    if (sql.startsWith("SELECT file FROM storage_cleanup_jobs"))
      return {
        rows: row.token === args[1] && !row.expired ? [{ file: row.file }] : [],
      };
    if (sql.startsWith("DELETE FROM app_documents")) {
      row.removed = true;
      return { rows: [{ case_id: "synthetic-case" }] };
    }
    if (sql.startsWith("UPDATE storage_cleanup_jobs SET state='completed'"))
      row.state = "completed";
    if (sql.startsWith("UPDATE storage_cleanup_jobs SET state=$3")) {
      row.state = args[2];
      row.error = sql;
    }
    return { rows: [] };
  };
  const db = {
    query,
    connect: async () => ({ query, release() {} }),
  } as unknown as Pick<Pool, "query" | "connect">;
  return { db, row, commands };
}
test("deletion HTTP ownership and dependent invalidation: foreign records remain private, deleted IDs cannot be retried or opened", async () => {
  const cwd = process.cwd(),
    folder = await mkdtemp(path.join(tmpdir(), "carproof-delete-"));
  try {
    process.chdir(folder);
    await mkdir("data");
    await mkdir("uploads");
    const app = createApp({
      live: true,
      verifySession: async (req) =>
        ["a", "b"].includes(req.headers.cookie || "")
          ? {
              id: req.headers.cookie!,
              name: "Synthetic",
              email: "synthetic@example.invalid",
              emailVerified: true,
            }
          : null,
    });
    const c = await call(app, "/api/cases", {
      make: "Synthetic",
      model: "Synthetic",
      name: "Delete fixture",
      year: 2019,
    });
    const caseId = c.body.id;
    const fact = {
      page: 1,
      date: "2025-06-14",
      km: 58000,
      identity: "SYNTHETIC",
      items: [],
      notes: [],
      excerpt: "Synthetic 58000 km",
    };
    await writeFile("uploads/synthetic.pdf", "%PDF-SYNTHETIC-TEST");
    await inWorkspace("user:a", () =>
      mutate((s) => {
        s.documents.push({
          id: "delete-doc",
          caseId,
          name: "synthetic.pdf",
          kind: "service",
          file: "uploads/synthetic.pdf",
          status: "ready",
          facts: [fact],
        });
        s.answers = [
          {
            id: "delete-answer",
            caseId,
            payload: { text: "synthetic" },
            createdAt: new Date().toISOString(),
          },
        ];
        s.cases[0].buyerReport = {
          progress: {
            private: {
              fingerprint: "old",
              addressed: true,
              note: "PRIVATE-NOTE",
              updatedAt: "now",
            },
          },
        };
      }),
    );
    assert.equal(
      (await call(app, "/api/documents/delete-doc", {}, "b", "DELETE")).status,
      404,
    );
    assert.equal(
      (await call(app, `/api/cases/${caseId}`, {}, "b", "DELETE")).status,
      404,
    );
    assert.equal(
      (await call(app, "/api/documents/delete-doc", {}, "", "DELETE")).status,
      401,
    );
    assert.equal(
      (await call(app, "/api/documents/delete-doc", {}, "a", "DELETE")).status,
      202,
    );
    assert.equal(
      (await call(app, "/api/documents/delete-doc/retry", {})).status,
      404,
    );
    assert.equal(
      (await call(app, "/api/documents/delete-doc/file", {}, "a", "GET"))
        .status,
      404,
    );
    const state = await call(app, `/api/cases/${caseId}`, {}, "a", "GET");
    assert.deepEqual(state.body.documents, []);
    assert.equal(state.body.case.buyerReport, undefined);
    assert.deepEqual(
      (await call(app, `/api/cases/${caseId}/answers`, {}, "a", "GET")).body,
      [],
    );
    assert.equal(
      (
        await call(
          app,
          `/api/cases/${caseId}/answers/delete-answer`,
          {},
          "a",
          "GET",
        )
      ).status,
      404,
    );
    assert.equal(
      (await call(app, `/api/cases/${caseId}`, {}, "a", "DELETE")).status,
      202,
    );
    assert.equal(
      (await call(app, `/api/cases/${caseId}`, {}, "a", "GET")).status,
      404,
    );
    assert.match(await readFile("uploads/synthetic.pdf", "utf8"), /SYNTHETIC/); // reusable local demo fixture
  } finally {
    process.chdir(cwd);
    await rm(folder, { recursive: true, force: true });
  }
});
test("storage cleanup recovers expired leases and is idempotent after an interrupted object deletion", async () => {
  const store = cleanupDatabase();
  let deletes = 0;
  const worker = new PostgresCleanup(store.db, async () => {
    deletes++;
  });
  const old = (await worker.claim())!;
  assert.equal(await worker.claim(), null);
  store.row.expired = true;
  const fresh = (await new PostgresCleanup(store.db).claim())!;
  assert.notEqual(fresh.token, old.token);
  await worker.process(old);
  assert.equal(store.row.state, "processing");
  await worker.process(fresh);
  assert.equal(store.row.state, "completed");
  assert.equal(store.row.removed, true);
  assert.equal(deletes, 2);
  assert.equal(await worker.claim(), null);
});
test("cleanup preserves shared originals; storage errors retry safely and stop after eight attempts", async () => {
  const shared = cleanupDatabase(true);
  let deletes = 0;
  const keep = new PostgresCleanup(shared.db, async () => {
    deletes++;
  });
  await keep.process((await keep.claim())!);
  assert.equal(deletes, 0);
  assert.equal(shared.row.removed, true);
  assert.equal(shared.row.state, "completed");
  const store = cleanupDatabase(),
    worker = new PostgresCleanup(store.db, async () => {
      throw Error("SECRET-storage-error");
    });
  await worker.process((await worker.claim())!);
  assert.equal(store.row.state, "pending");
  store.row.attempts = 7;
  await worker.process((await worker.claim())!);
  assert.equal(store.row.state, "failed");
  assert.equal(await worker.claim(), null);
  assert.doesNotMatch(store.row.error, /SECRET/);
});
test("local original removal tolerates missing files, allowing cleanup replay", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "carproof-remove-")),
    file = path.join(folder, "synthetic.pdf");
  try {
    await writeFile(file, "%PDF-SYNTHETIC");
    await removeStoredPdf(file);
    await removeStoredPdf(file);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("public portfolio rejects deletion and private identifiers without touching providers or storage", async () => {
  const cwd = process.cwd(),
    folder = await mkdtemp(path.join(tmpdir(), "carproof-public-delete-"));
  try {
    await mkdir(path.join(folder, "portfolio-data"));
    await writeFile(
      path.join(folder, "portfolio-data/store.json"),
      JSON.stringify({
        cases: [
          {
            id: "mileage",
            make: "Synthetic",
            model: "Synthetic",
            year: 2019,
            name: "Synthetic sample",
            variant: "Petrol",
          },
        ],
        documents: [],
      }),
    );
    execFileSync(
      process.execPath,
      [
        "--import",
        path.join(cwd, "node_modules/tsx/dist/loader.mjs"),
        "--input-type=module",
        "-e",
        `
      import assert from 'node:assert/strict';
      import {createApp} from ${JSON.stringify(pathToFileURL(path.join(cwd, "server/app.ts")).href)};
      import {call} from ${JSON.stringify(pathToFileURL(path.join(cwd, "server/http-test-support.ts")).href)};
      const app=createApp();
      assert.equal((await call(app,'/api/cases/mileage',{},'forged','DELETE')).status,403);
      assert.equal((await call(app,'/api/documents/private',{},'forged','DELETE')).status,403);
      assert.equal((await call(app,'/api/documents/private/file',{},'forged','GET')).status,404);
      assert.equal((await call(app,'/api/cases',{},'forged','GET')).body.cases[0].id,'mileage');
    `,
      ],
      {
        cwd: folder,
        env: {
          ...process.env,
          PUBLIC_DEMO: "true",
          DEMO_MODE: "true",
          DATABASE_URL: "postgresql://unused:unused@127.0.0.1:1/unused",
          GEMINI_API_KEY: "not-a-real-key",
        },
        stdio: "pipe",
        timeout: 10000,
      },
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("normal multipart upload keeps asynchronous extraction progress and original page facts in the credential-free adapter", async () => {
  const cwd = process.cwd(),
    folder = await mkdtemp(path.join(tmpdir(), "carproof-upload-jobs-"));
  try {
    process.chdir(folder);
    await mkdir("data");
    await mkdir("uploads");
    const fact = {
      page: 2,
      date: "2025-06-14",
      km: 58000,
      identity: "SYNTHETIC",
      items: [],
      notes: [],
      excerpt: "Synthetic 58000 km",
    };
    const app = createApp({
      live: true,
      verifySession: async () => ({
        id: "a",
        name: "Synthetic",
        email: "synthetic@example.invalid",
        emailVerified: true,
      }),
      extractDocument: async () => [fact],
    });
    const c = await call(app, "/api/cases", {
      name: "Synthetic upload",
      make: "Synthetic",
      model: "Synthetic",
      year: 2019,
    });
    const boundary = "synthetic-carproof-boundary";
    const bytes = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nservice\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic.pdf"\r\nContent-Type: application/pdf\r\n\r\n${(await testPdf(2)).toString("latin1")}\r\n--${boundary}--\r\n`,
      "latin1",
    );
    const uploaded = await call(
      app,
      `/api/cases/${c.body.id}/documents`,
      bytes,
      "a",
      "POST",
      { "content-type": `multipart/form-data; boundary=${boundary}` },
    );
    assert.equal(uploaded.status, 202, JSON.stringify(uploaded.body));
    assert.equal(uploaded.body.status, "processing");
    let complete = false;
    for (let i = 0; i < 20; i++) {
      const state = await call(app, `/api/cases/${c.body.id}`, {}, "a", "GET");
      const doc = state.body.documents[0];
      if (doc?.status === "ready") {
        assert.equal(doc.facts[0].km, 58000);
        assert.equal(doc.facts[0].page, 2);
        complete = true;
        break;
      }
      await new Promise<void>((r) => setImmediate(r));
    }
    assert.equal(complete, true);
  } finally {
    process.chdir(cwd);
    await rm(folder, { recursive: true, force: true });
  }
});

test("S3 cleanup treats a missing key as success but preserves recoverable storage errors", async () => {
  const { removeUncommittedPdf } = await import("./document-storage");
  const original = process.env.PDF_STORAGE_BUCKET;
  process.env.PDF_STORAGE_BUCKET = "synthetic-bucket";
  let destroyed = 0;
  const missing = {
    send: async () => {
      throw Object.assign(Error("synthetic missing key"), {
        name: "NoSuchKey",
      });
    },
    destroy: () => {
      destroyed++;
    },
  } as unknown as Pick<
    import("@aws-sdk/client-s3").S3Client,
    "send" | "destroy"
  >;
  try {
    await removeUncommittedPdf("s3://synthetic-bucket/synthetic.pdf", missing);
    const unavailable = {
      ...missing,
      send: async () => {
        throw Object.assign(Error("synthetic storage unavailable"), {
          name: "ServiceUnavailable",
        });
      },
    } as typeof missing;
    await assert.rejects(
      removeUncommittedPdf("s3://synthetic-bucket/synthetic.pdf", unavailable),
      /storage unavailable/,
    );
    assert.equal(destroyed, 2);
  } finally {
    if (original === undefined) delete process.env.PDF_STORAGE_BUCKET;
    else process.env.PDF_STORAGE_BUCKET = original;
  }
});

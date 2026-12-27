import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app";
import { call } from "./http-test-support";
import { readPdf, MAX_PDF_BYTES } from "./document-storage";
import { Readable } from "node:stream";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import PDFKit from "pdfkit";
import { PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import { testPdf } from "../scripts/test-pdf";
import { inspectPdf } from "./pdf-parser";
import { PdfError, pdfLimits } from "./pdf-limits";
import { limits, admission, boundedBytes } from "./pdf-resources";
import { extractPdfBytes } from "./document-extraction";
import { jobDatabase } from "./jobs-test-support";
import { PostgresJobs, runExtractionJob } from "./jobs";
import { retryGeneration } from "./generation-retry";
import { UsageError } from "./usage";

const start = (cwd: string, env: Record<string, string> = {}) =>
  spawnSync(
    process.execPath,
    [
      "--import",
      import.meta.resolve("tsx"),
      fileURLToPath(new URL("./index.ts", import.meta.url)),
    ],
    {
      cwd,
      env: {
        PATH: process.env.PATH,
        PUBLIC_DEMO: "true",
        DEMO_MODE: "true",
        PORT: "0",
        HOST: "127.0.0.1",
        ...env,
      },
      timeout: 4500,
      encoding: "utf8",
    },
  );
test("public startup refuses an unpackaged directory before listening", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "carproof-missing-"));
  try {
    const r = start(cwd);
    assert.doesNotMatch(r.stdout, /listening/);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /PUBLIC_FIXTURES/);
    assert.ok(!r.stderr.includes(cwd));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("unexpected filesystem failures are sanitized across report routes", async () => {
  const app = createApp({
    reportStore: {
      read: async () => {
        throw Error("ENOENT /private/demo/store.json synthetic-sentinel");
      },
      update: async () => {},
    },
  });
  const r = await call(app, "/api/cases/mileage/report", {}, "a", "GET");
  assert.doesNotMatch(
    JSON.stringify(r.body),
    /ENOENT|private|store.json|synthetic-sentinel/,
  );
  assert.equal(r.status, 500);
  assert.equal(r.body.code, "INTERNAL_ERROR");
});
test("stored originals cannot bypass the upload byte limit", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "carproof-size-"));
  try {
    const file = path.join(dir, "over.pdf");
    await writeFile(file, Buffer.alloc(MAX_PDF_BYTES + 1));
    await assert.rejects(readPdf(file), { code: "PDF_TOO_LARGE" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("server-only budgets reject malformed, zero and excessive settings before listen", () => {
  for (const config of [
    { PDF_MAX_BYTES: "1e4" },
    { PDF_PARSE_MS: "-1" },
    { PDF_TRANSFERS: "1.5" },
    { PDF_PARSERS: "0" },
    { PDF_PAGE_CHARS: "999999999" },
    { EXTRACTION_WORKERS: "5" },
  ])
    assert.throws(() => pdfLimits(config));
  const r = start(process.cwd(), { PDF_PARSE_MS: "invalid-value" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /CONFIGURATION/);
  assert.doesNotMatch(r.stdout + r.stderr, /listening|invalid-value/);
});
test("read limits count actual stream bytes with absent or inaccurate object metadata", async () => {
  for (const metadata of [undefined, 2, 500]) {
    let sent = 0;
    const source = Readable.from(
      (async function* () {
        for (let i = 0; i < 10; i++) {
          sent++;
          yield Buffer.alloc(4);
        }
      })(),
    );
    await assert.rejects(boundedBytes(source, 8, metadata), {
      code: "PDF_TOO_LARGE",
    });
    assert.ok(source.destroyed);
    assert.ok(sent <= 4);
  }
  assert.equal(
    (await boundedBytes(Readable.from([Buffer.alloc(8)]), 8, 8)).length,
    8,
  );
  await assert.rejects(boundedBytes(Readable.from([Buffer.alloc(4)]), 8, 6), {
    code: "PDF_STORAGE",
  });
});
test("aborting a stalled stream destroys its underlying reader", async () => {
  const source = new Readable({ read() {} });
  const abort = new AbortController();
  const result = boundedBytes(source, 4096, undefined, abort.signal);
  abort.abort();
  await assert.rejects(result);
  assert.ok(source.destroyed);
});
test("transfer admission rejects concurrent overflow and releases exactly once", () => {
  const take = admission(1),
    release = take();
  assert.throws(take, { code: "PDF_BUSY" });
  release();
  release();
  const next = take();
  assert.throws(take, { code: "PDF_BUSY" });
  next();
});
test("private and public readiness defaults to unavailable until boot finishes", async () => {
  const app = createApp({
    live: true,
    verifySession: async () => {
      throw Error("no auth probe allowed");
    },
  });
  const get = (route: string) => call(app, route, {}, "", "GET");
  assert.equal((await get("/api/live")).status, 200);
  assert.equal((await get("/api/ready")).status, 503);
  app.locals.ready = true;
  assert.deepEqual((await get("/api/ready")).body, { ready: true });
});
test("safe status mapping excludes provider URLs, stack traces and credentials", async () => {
  for (const status of [401, 403, 404, 409, 413, 429, 503, 504]) {
    const app = createApp({
      live: true,
      verifySession: async () => {
        throw Object.assign(
          Error(
            "https://signed.invalid/path?secret=sentinel bucket/raw postgresql://password@private",
          ),
          { status },
        );
      },
    });
    const result = await call(app, "/api/session", {}, "", "GET");
    assert.equal(result.status, status);
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /signed|sentinel|bucket|password|postgresql|stack|private/,
    );
  }
  assert.equal(
    (
      await call(createApp(), "/api/cases", {
        large: "x".repeat(limits.jsonBytes),
      })
    ).status,
    413,
  );
});
for (const [name, budget] of [
  ["page count", { pages: 1 }],
  ["per-page text", { pageChars: 25 }],
  ["cumulative text", { totalChars: 70 }],
  ["viewport dimensions", { pixels: 500000 }],
  ["document pixel sum", { totalPixels: 3000000 }],
] as const)
  test(
    "PDF enforces " + name + " without returning partial pages",
    async () => {
      await assert.rejects(
        inspectPdf(await testPdf(2), { budget: { ...limits, ...budget } }),
        { code: "PDF_BUDGET" },
      );
    },
  );
test("near-limit valid pages preserve complete evidence", async () => {
  const text = "SYNTHETIC mileage service invoice. Odometer: 42000 km";
  const data = await testPdf(2, text);
  const pages = await inspectPdf(data, {
    budget: {
      ...limits,
      bytes: data.byteLength,
      pages: 2,
      totalChars: text.length * 2,
      pageChars: text.length,
    },
  });
  assert.deepEqual(
    pages.map((p) => p.text),
    [text, text],
  );
});
test("oversized declared image is rejected before pixel decoding", async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const stream = doc.context.stream(new Uint8Array([1]));
  stream.dict.set(PDFName.of("Subtype"), PDFName.of("Image"));
  stream.dict.set(PDFName.of("Width"), PDFNumber.of(20000));
  stream.dict.set(PDFName.of("Height"), PDFNumber.of(1));
  doc.context.register(stream);
  await assert.rejects(inspectPdf(await doc.save()), { code: "PDF_BUDGET" });
});
test("scan limit precedes any OCR call, including mixed documents", async () => {
  await assert.rejects(
    inspectPdf(await testPdf(2, ""), { budget: { ...limits, scanPages: 1 } }),
    { code: "PDF_BUDGET" },
  );
});
test("encrypted, malformed and truncated originals cannot yield facts", async () => {
  const locked = new PDFKit({ userPassword: "fixture-only" });
  const chunks: Buffer[] = [];
  locked.on("data", (chunk) => chunks.push(chunk));
  const done = once(locked, "end");
  locked.text("Synthetic privacy fixture");
  locked.end();
  await done;
  for (const input of [
    Buffer.concat(chunks),
    Buffer.from("%PDF-1.7\ninvalid\nstartxref\n0\n%%EOF"),
    (await testPdf()).subarray(0, 200),
  ]) {
    await assert.rejects(inspectPdf(input), { code: "PDF_INVALID" });
  }
});
test("parser deadline kills the process before rejection, then a new document succeeds", async () => {
  const data = await testPdf();
  let pid: number | undefined,
    exit: string | null = null;
  await assert.rejects(
    inspectPdf(data, {
      budget: { ...limits, parseMs: 20 },
      onSpawn: (child) => {
        pid = child.pid;
        child.on("exit", (_code, signal) => {
          exit = signal;
        });
      },
    }),
    { code: "PDF_TIMEOUT" },
  );
  assert.equal(exit, "SIGKILL");
  assert.ok(pid);
  assert.throws(() => process.kill(pid!, 0), { code: "ESRCH" });
  assert.equal((await inspectPdf(data)).length, 1);
});
test("concurrent parsers serialize, recover after a worker crash and honor cancellation", async () => {
  const data = await testPdf();
  let active = 0,
    peak = 0;
  function track(child: import("node:child_process").ChildProcess) {
    peak = Math.max(peak, ++active);
    child.once("exit", () => active--);
  }
  await Promise.all([
    assert.rejects(
      inspectPdf(data, {
        onSpawn: (c) => {
          track(c);
          c.kill("SIGKILL");
        },
      }),
      { code: "PDF_WORKER" },
    ),
    inspectPdf(data, { onSpawn: track }),
  ]);
  assert.ok(peak <= limits.parallel);
  const controller = new AbortController();
  await assert.rejects(
    inspectPdf(data, {
      signal: controller.signal,
      onSpawn: (c) => {
        track(c);
        controller.abort();
      },
    }),
    { code: "PDF_CANCELLED" },
  );
  assert.equal(active, 0);
});
test("oversized OCR and vision transcripts never reach a successful partial result", async () => {
  const bytes = await testPdf(1, "");
  const transcript = "x".repeat(limits.pageChars + 1);
  await assert.rejects(
    extractPdfBytes(bytes, {
      mode: "live",
      ocrUrl: "synthetic",
      ocr: async () => transcript,
      complete: async () => assert.fail(),
    }),
    { code: "PDF_BUDGET" },
  );
  await assert.rejects(
    extractPdfBytes(bytes, {
      mode: "live",
      complete: async () => ({
        text: JSON.stringify({ transcript, facts: [] }),
      }),
    }),
    { code: "PDF_BUDGET" },
  );
});
test("deletion cancels in-flight OCR over loopback and no further provider runs", async () => {
  const oldKey = process.env.OCR_API_KEY;
  delete process.env.OCR_API_KEY;
  const abort = new AbortController();
  let closed = false;
  const server = createServer((_req, res) => {
    res.on("close", () => {
      closed = true;
    });
    abort.abort();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    await assert.rejects(
      extractPdfBytes(await testPdf(1, ""), {
        mode: "live",
        signal: abort.signal,
        ocrUrl: "http://127.0.0.1:" + addr.port,
        complete: async () => assert.fail(),
      }),
    );
    for (let i = 0; !closed && i < 50; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(closed, true);
  } finally {
    if (oldKey !== undefined) process.env.OCR_API_KEY = oldKey;
    server.closeAllConnections();
    server.close();
  }
});
test("permanent resource failures stop; transient worker loss remains recoverable", async () => {
  for (const code of [
    "PDF_INVALID",
    "PDF_BUDGET",
    "PDF_TIMEOUT",
    "PDF_WORKER",
    "PDF_STORAGE",
  ] as const) {
    const store = jobDatabase(),
      queue = new PostgresJobs(store.db);
    const job = (await queue.claim())!;
    await runExtractionJob(queue, job, async () => {
      throw new PdfError(code);
    });
    assert.equal(
      store.state.state,
      ["PDF_WORKER", "PDF_STORAGE"].includes(code) ? "pending" : "failed",
    );
    assert.deepEqual(store.state.facts, []);
  }
});
test("a deleted job aborts running work and cannot publish facts", async () => {
  const store = jobDatabase(),
    queue = new PostgresJobs(store.db);
  const job = (await queue.claim())!;
  await runExtractionJob(queue, job, async (_file, context) => {
    store.state.deleted = true;
    await once(context!.signal!, "abort", {
      signal: AbortSignal.timeout(3000),
    });
    return [];
  });
  assert.deepEqual(store.state.facts, []);
  assert.notEqual(store.state.state, "completed");
});
test("normal uploads validate actual bytes and omit disk paths and rejected files", async () => {
  const original = process.cwd(),
    dir = await mkdtemp(path.join(tmpdir(), "carproof-uploads-"));
  try {
    process.chdir(dir);
    await mkdir("uploads");
    await mkdir("data");
    const app = createApp({ extractDocument: async () => [] });
    const c = await call(app, "/api/cases", {
      name: "Synthetic",
      make: "Test",
      model: "Demo",
      year: 2019,
    });
    const route = "/api/cases/" + c.body.id + "/documents";
    const send = (
      bytes: Buffer,
      type = "application/pdf",
      name = "sample.pdf",
      headers: Record<string, string> = {},
    ) =>
      call(
        app,
        route,
        Buffer.concat([
          Buffer.from(
            '--sample\r\nContent-Disposition: form-data; name="kind"\r\n\r\nservice\r\n--sample\r\nContent-Disposition: form-data; name="file"; filename="' +
              name +
              '"\r\nContent-Type: ' +
              type +
              "\r\n\r\n",
          ),
          bytes,
          Buffer.from("\r\n--sample--\r\n"),
        ]),
        "a",
        "POST",
        { "content-type": "multipart/form-data; boundary=sample", ...headers },
      );
    const valid = await testPdf();
    for (const bytes of [
      Buffer.alloc(0),
      Buffer.from("bad"),
      valid.subarray(0, 80),
    ])
      assert.equal((await send(bytes)).status, 422);
    assert.equal((await send(valid, "image/png")).status, 415);
    assert.equal(
      (await send(valid, "application/pdf", "test.png")).status,
      415,
    );
    assert.equal(
      (
        await send(
          Buffer.alloc(limits.bytes + 1),
          "application/pdf",
          "file.pdf",
          { "content-length": "5" },
        )
      ).status,
      413,
    );
    assert.equal((await send(Buffer.alloc(limits.bytes + 65537))).status, 413);
    // Exercise Node's real chunked HTTP path without Content-Length.
    const http = app.listen(0, "127.0.0.1");
    await once(http, "listening");
    try {
      const addr = http.address();
      assert.ok(addr && typeof addr !== "string");
      const request = await import("node:http");
      const status = await new Promise<number | undefined>(
        (resolve, reject) => {
          const req = request.request(
            {
              host: "127.0.0.1",
              port: addr.port,
              method: "POST",
              path: route,
              headers: {
                "content-type": "multipart/form-data; boundary=chunked",
              },
            },
            (res) => {
              res.resume();
              resolve(res.statusCode);
            },
          );
          req.on("error", reject);
          req.write(
            '--chunked\r\nContent-Disposition: form-data; name="file"; filename="chunk.pdf"\r\nContent-Type: application/pdf\r\n\r\n',
          );
          req.write(Buffer.alloc(limits.bytes + 1));
          req.end("\r\n--chunked--\r\n");
        },
      );
      assert.equal(status, 413);
    } finally {
      http.closeAllConnections();
      http.close();
    }
    assert.deepEqual(await readdir("uploads"), []);
    const uploaded = await send(
      valid,
      "application/pdf",
      "../../strange%0A name.pdf",
    );
    assert.equal(uploaded.status, 202);
    assert.ok(!("file" in uploaded.body));
    assert.doesNotMatch(uploaded.body.name, /\r|\n|\/|%/);
    const id = uploaded.body.id;
    for (let i = 0; i < 50; i++) {
      const state = await call(app, "/api/cases/" + c.body.id, {}, "a", "GET");
      assert.ok(!("file" in state.body.documents[0]));
      if (state.body.documents[0].status !== "processing") break;
      await new Promise((r) => setTimeout(r, 5));
    }
    const files = await readdir("uploads");
    assert.equal(files.length, 1);
    assert.deepEqual(await readFile("uploads/" + files[0]), valid);
    await writeFile("uploads/" + files[0], Buffer.alloc(limits.bytes + 1));
    assert.equal(
      (await call(app, "/api/documents/" + id + "/file", {}, "a", "GET"))
        .status,
      413,
    );
  } finally {
    process.chdir(original);
    await rm(dir, { recursive: true, force: true });
  }
});

test("a cross-reference offset outside the document is not silently repaired", async () => {
  const valid = await testPdf();
  const damaged = Buffer.from(
    valid.toString("latin1").replace(/startxref\s+\d+/, "startxref\n999999"),
    "latin1",
  );
  await assert.rejects(inspectPdf(damaged), { code: "PDF_INVALID" });
});
test("cancelling a retry delay stops backoff before the next call", async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = retryGeneration(
    async () => {
      calls++;
      throw { status: 503, retryAfter: "4" };
    },
    { signal: controller.signal },
  );
  setTimeout(() => controller.abort(), 25);
  const start = performance.now();
  await assert.rejects(result);
  assert.equal(calls, 1);
  assert.ok(performance.now() - start < 2000);
});
test("quota and storage error messages cannot smuggle private strings", async () => {
  const app = createApp({
    live: true,
    verifySession: async () => {
      throw new UsageError("sentinel/private", 5);
    },
  });
  const r = await call(app, "/api/session", {}, "", "GET");
  assert.equal(r.status, 429);
  assert.equal(r.retry, "5");
  assert.doesNotMatch(JSON.stringify(r.body), /sentinel/);
});
test("invalid public manifest fails closed; workspace boot does not load it", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "carproof-integrity-"));
  try {
    await writeFile(
      path.join(cwd, "manifest.json"),
      '{"synthetic":false,"readOnly":false,"files":[]}',
    );
    const untrusted = start(cwd);
    assert.equal(untrusted.status, 1);
    assert.match(untrusted.stderr, /PUBLIC_FIXTURES/);
    assert.doesNotMatch(untrusted.stdout, /listening/);
    const privateApp = start(cwd, { PUBLIC_DEMO: "false", DEMO_MODE: "false" });
    assert.equal(privateApp.status, 1);
    assert.match(privateApp.stderr, /CONFIGURATION/);
    assert.doesNotMatch(privateApp.stderr, /PUBLIC_FIXTURES/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("whole document timeout interrupts an active generation and prevents further pages", async () => {
  const data = await testPdf();
  let cancelled = false,
    calls = 0;
  await assert.rejects(
    extractPdfBytes(data, {
      mode: "live",
      deadlineAt: performance.now() + 2500,
      complete: async (_body, signal) => {
        calls++;
        assert.ok(signal);
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 4000);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              cancelled = true;
              reject(signal.reason);
            },
            { once: true },
          );
        });
        return { text: '{"facts":[]}' };
      },
    }),
  );
  assert.equal(calls, 1);
  assert.ok(cancelled);
});

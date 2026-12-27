import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { createGenerator } from "../server/generation";
import { embed } from "../server/providers";
import { budgetGeminiFetch, GeminiBudgetExceeded } from "./gemini-budget.ts";

const gemini = "https://generativelanguage.googleapis.com";
const model = "gemini-3.5-flash-lite";
const runProcess = promisify(execFile);

async function budgetDirectory(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "carproof-budget-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("allows ten attempts and rejects the eleventh before transport", async (t) => {
  const directory = await budgetDirectory(t);
  let dispatched = 0;
  const transport: typeof fetch = async (_input, init) => {
    assert.equal(init?.redirect, "error");
    dispatched++;
    return new Response();
  };
  const request = budgetGeminiFetch(directory, transport);
  for (let attempt = 0; attempt < 10; attempt++) await request(gemini);
  // Reopening the same run after a process restart cannot reset usage.
  await assert.rejects(
    budgetGeminiFetch(directory, transport)(gemini),
    GeminiBudgetExceeded,
  );
  assert.equal(dispatched, 10);
});

test("two overlapping processes share ten atomic reservations", async (t) => {
  const directory = await budgetDirectory(t);
  const moduleUrl = new URL("./gemini-budget.ts", import.meta.url).href;
  const code = `
    import { budgetGeminiFetch } from ${JSON.stringify(moduleUrl)};
    let dispatched = 0;
    const request = budgetGeminiFetch(process.argv[1], async () => {
      dispatched++;
      return new Response();
    });
    const results = await Promise.allSettled(
      Array.from({ length: 15 }, () => request(${JSON.stringify(gemini)}))
    );
    console.log(JSON.stringify({
      dispatched,
      rejected: results.filter(r => r.status === "rejected" &&
        r.reason.name === "GeminiBudgetExceeded").length,
    }));
  `;
  const results = await Promise.all(
    Array.from({ length: 2 }, () =>
      runProcess(process.execPath, [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        code,
        directory,
      ]),
    ),
  );
  const counts = results.map(({ stdout }) => JSON.parse(stdout));
  assert.equal(counts[0].dispatched + counts[1].dispatched, 10);
  assert.equal(counts[0].rejected + counts[1].rejected, 20);
  assert.equal((await readdir(directory)).length, 10);
});

test("failed transport counts and non-Gemini requests are outside the budget", async (t) => {
  const directory = await budgetDirectory(t);
  const request = budgetGeminiFetch(directory, async (input) => {
    if (String(input) === gemini) throw Error("Mock connection failure");
    return new Response();
  });
  await assert.rejects(request(gemini), /Mock connection failure/);
  await request("http://127.0.0.1:3315/api/ready");
  assert.deepEqual(await readdir(directory), ["attempt-1"]);
});

test("real SDK generation, PDF input, tool turns and embeddings share the budget including retries", async (t) => {
  const directory = await budgetDirectory(t);
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.GEMINI_API_KEY;
  t.after(() => {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });
  process.env.GEMINI_API_KEY = "mock-only";
  let generations = 0;
  let embeddings = 0;
  globalThis.fetch = budgetGeminiFetch(directory, async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith(":batchEmbedContents")) {
      embeddings++;
      return Response.json({ embeddings: [{ values: Array(768).fill(1) }] });
    }
    assert.match(url, /:generateContent$/);
    generations++;
    if (generations === 1)
      return Response.json(
        { error: { code: 503, message: "Mock unavailable" } },
        { status: 503 },
      );
    return Response.json({
      candidates: [
        { content: { role: "model", parts: [{ text: "Mock result" }] } },
      ],
    });
  });
  const generate = createGenerator({
    policy: { baseDelayMs: 1, maxDelayMs: 1 },
  });
  await generate({ model, contents: "Synthetic document text" });
  await generate({
    model,
    contents: [
      { inlineData: { mimeType: "application/pdf", data: "JVBERg==" } },
    ],
  });
  await generate({
    model,
    contents: [
      {
        role: "user",
        parts: [
          {
            functionResponse: {
              name: "get_case_evidence",
              response: { synthetic: true },
            },
          },
        ],
      },
    ],
  });
  for (let attempt = 0; attempt < 6; attempt++)
    await embed("Synthetic passage");
  await assert.rejects(embed("Over budget"));
  await assert.rejects(generate({ model, contents: "Over budget" }));
  assert.equal(generations, 4);
  assert.equal(embeddings, 6);
  assert.equal((await readdir(directory)).length, 10);
});

test("staging preload refuses production mode, alternate Gemini routes, and a default .env", async (t) => {
  const directory = await budgetDirectory(t);
  const preload = new URL("./install-gemini-budget.ts", import.meta.url).href;
  const options = {
    cwd: directory,
    env: {
      PATH: process.env.PATH,
      HOST: "127.0.0.1",
      DEMO_MODE: "false",
      PUBLIC_DEMO: "false",
      CARPROOF_GEMINI_BUDGET_DIR: directory,
    },
  };
  for (const overrides of [
    { NODE_ENV: "production" },
    { GOOGLE_GEMINI_BASE_URL: "https://alternative.invalid" },
    { GOOGLE_GENAI_USE_ENTERPRISE: "true" },
  ]) {
    await assert.rejects(
      runProcess(process.execPath, ["--import", preload, "-e", ""], {
        ...options,
        env: { ...options.env, ...overrides },
      }),
      /Configure an isolated loopback staging run/,
    );
  }
  const { writeFile } = await import("node:fs/promises");
  await writeFile(join(directory, ".env"), "");
  await assert.rejects(
    runProcess(process.execPath, ["--import", preload, "-e", ""], options),
    /Configure an isolated loopback staging run/,
  );
});

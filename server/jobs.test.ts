import { test } from "node:test";
import assert from "node:assert/strict";
import type { PoolClient } from "pg";
import {
  PostgresJobs,
  runExtractionJob,
  enqueueExtraction,
  retryableJobFailure,
} from "./jobs";
import { jobDatabase } from "./jobs-test-support";
const limits = () => ({
  uploads: 10,
  extractions: 20,
  questions: 30,
  concurrent: 1,
  timeoutSeconds: 30,
});
const fact = {
  page: 2,
  date: "2025-06-14",
  km: 58000,
  identity: "SYNTHETIC",
  items: [],
  notes: [],
  excerpt: "Synthetic 58000 km",
};
test("two workers atomically claim one durable job, then a fresh worker recovers its expired lease", async () => {
  const store = jobDatabase(),
    first = new PostgresJobs(store.db, limits),
    second = new PostgresJobs(store.db, limits);
  const claimed = await Promise.all([first.claim(), second.claim()]);
  assert.equal(claimed.filter(Boolean).length, 1);
  const old = claimed.find(Boolean)!;
  assert.equal(await second.claim(), null);
  store.advance(61000);
  const recovered = await new PostgresJobs(store.db, limits).claim();
  assert.ok(recovered);
  assert.notEqual(recovered.token, old.token);
  assert.equal(recovered.attempts, 2);
  assert.equal(store.state.used, 2);
  assert.equal(await first.active(old), false);
  assert.equal(await first.finish(old, [fact]), false);
  assert.equal(await second.finish(recovered, [fact]), true);
  assert.equal(store.state.state, "completed");
  assert.deepEqual(store.state.facts, [fact]);
  assert.equal(await new PostgresJobs(store.db, limits).claim(), null);
});
test("interrupted jobs exhaust their bounded attempts; quota exhaustion waits for UTC reset", async () => {
  const store = jobDatabase();
  store.state.attempts = 3;
  assert.equal(await new PostgresJobs(store.db, limits).claim(), null);
  assert.equal(store.state.state, "failed");
  const limited = jobDatabase();
  limited.state.attempts = 1;
  limited.state.used = 20;
  assert.equal(await new PostgresJobs(limited.db, limits).claim(), null);
  assert.equal(limited.state.state, "pending");
  assert.equal(limited.state.attempts, 1);
  assert.equal(await new PostgresJobs(limited.db, limits).claim(), null);
});
test("transient job failure queues bounded retry; invalid provider credentials do not retry", async () => {
  const store = jobDatabase(),
    queue = new PostgresJobs(store.db, limits);
  const job = (await queue.claim())!;
  await runExtractionJob(queue, job, async () => {
    throw Object.assign(Error("private-provider-body"), { status: 503 });
  });
  assert.equal(store.state.state, "pending");
  assert.doesNotMatch(store.state.error, /private-provider/);
  store.advance(3000);
  const retried = (await queue.claim())!;
  await runExtractionJob(queue, retried, async () => {
    throw Object.assign(Error("private-key"), { status: 401 });
  });
  assert.equal(store.state.state, "failed");
  assert.equal(retryableJobFailure({ status: 400 }), false);
});
test("deletion fences both extraction and late results; database completion failure stays recoverable", async () => {
  const store = jobDatabase(),
    queue = new PostgresJobs(store.db, limits),
    job = (await queue.claim())!;
  let calls = 0;
  store.state.deleted = true;
  await runExtractionJob(queue, job, async () => {
    calls++;
    return [fact];
  });
  assert.equal(calls, 0);
  assert.equal(await queue.finish(job, [fact]), false);
  store.state.deleted = false;
  await assert.rejects(
    runExtractionJob(
      {
        active: async () => true,
        finish: async () => {
          throw Error("database unavailable");
        },
      },
      job,
      async (_file, context) => {
        assert.equal(context?.deadlineAt, job.deadlineAt);
        return [fact];
      },
    ),
    /database unavailable/,
  );
});
test("enqueue refuses overlapping retries and documents deleted while admission was in flight", async () => {
  const document = {
    id: "synthetic",
    caseId: "synthetic-case",
    file: "synthetic.pdf",
    name: "synthetic.pdf",
    kind: "service",
    status: "processing",
    facts: [],
  };
  for (const state of ["pending", "processing"]) {
    const client = {
      query: async (sql: string) => ({
        rows: sql.startsWith("SELECT id") ? [{ id: document.id }] : [{ state }],
      }),
    } as unknown as PoolClient;
    await assert.rejects(
      enqueueExtraction(client, document, "user:synthetic", true),
      /already queued/,
    );
  }
  await assert.rejects(
    enqueueExtraction(
      { query: async () => ({ rows: [] }) } as unknown as PoolClient,
      document,
      "user:synthetic",
      true,
    ),
    /Document not found/,
  );
});

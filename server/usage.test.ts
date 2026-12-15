import { test } from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import { reserveUsage, usageLimits, UsageError, useQuota } from "./usage";
import { inWorkspace } from "./workspace";
// A transactional SQL double exercises the actual reservation function, including
// parallel connections and rollback. PostgreSQL SQL validation is a separate check.
function database() {
  let state = { daily: [] as any[], leases: [] as any[] };
  let tail = Promise.resolve();
  let now = Date.UTC(2026, 11, 15, 12);
  const statements: string[] = [];
  async function execute(sql: string, args: any[] = []) {
    statements.push(sql);
    const day = new Date(now).toISOString().slice(0, 10);
    let rows: any[] = [];
    if (sql.startsWith("DELETE FROM app_extraction_leases WHERE owner_id"))
      state.leases = state.leases.filter(
        (r) => r.owner !== args[0] || r.expires > now,
      );
    else if (sql.startsWith("SELECT document_id"))
      rows = state.leases
        .filter((r) => r.owner === args[0])
        .map((r) => ({ document_id: r.document, retry_after: 60 }));
    else if (sql.startsWith("SELECT kind"))
      rows = state.daily
        .filter((r) => r.owner === args[0] && r.day === day)
        .map((r) => ({ ...r, retry_after: 43200 }));
    else if (sql.startsWith("INSERT INTO app_usage_daily")) {
      const row = state.daily.find(
        (r) => r.owner === args[0] && r.day === day && r.kind === args[1],
      );
      if (row) row.used++;
      else state.daily.push({ owner: args[0], day, kind: args[1], used: 1 });
    } else if (sql.startsWith("INSERT INTO app_extraction_leases"))
      state.leases.push({
        id: args[0],
        owner: args[1],
        document: args[2],
        expires: now + args[3] * 1000,
      });
    else if (sql.startsWith("SELECT id"))
      rows = state.leases.filter(
        (r) => r.id === args[0] && r.owner === args[1] && r.expires > now,
      );
    else if (sql.startsWith("DELETE FROM app_extraction_leases WHERE id"))
      state.leases = state.leases.filter(
        (r) => r.id !== args[0] || r.owner !== args[1],
      );
    return { rows };
  }
  const db = {
    query: execute,
    connect: async () => {
      let unlock: (() => void) | undefined;
      let snapshot: typeof state | undefined;
      return {
        query: async (sql: string, args?: any[]) => {
          if (sql.includes("pg_advisory_xact_lock")) {
            const previous = tail;
            tail = new Promise<void>((resolve) => {
              unlock = resolve;
            });
            await previous;
            snapshot = structuredClone(state);
          }
          if (sql === "ROLLBACK" && snapshot) state = snapshot;
          const result = await execute(sql, args);
          if (sql === "COMMIT" || sql === "ROLLBACK") unlock?.();
          return result;
        },
        release: () => {},
      };
    },
  } as unknown as Pick<Pool, "connect" | "query">;
  return {
    db,
    state: () => state,
    statements,
    advance: (ms: number) => {
      now += ms;
    },
  };
}
const limits = {
  uploads: 2,
  extractions: 3,
  questions: 1,
  concurrent: 1,
  timeoutSeconds: 30,
};
test("persistent daily question limits serialize concurrent requests and isolate owners", async () => {
  const store = database();
  const results = await Promise.allSettled([
    reserveUsage(store.db, "user:a", ["questions"], undefined, limits),
    reserveUsage(store.db, "user:a", ["questions"], undefined, limits),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.find(
    (r) => r.status === "rejected",
  ) as PromiseRejectedResult;
  assert.ok(rejected.reason instanceof UsageError);
  assert.equal(rejected.reason.status, 429);
  assert.match(rejected.reason.message, /00:00 UTC/);
  await reserveUsage(store.db, "user:b", ["questions"], undefined, limits);
  assert.equal(store.state().daily.length, 2);
  // Another controller connection still sees the persisted count.
  await assert.rejects(
    reserveUsage(store.db, "user:a", ["questions"], undefined, limits),
    UsageError,
  );
  store.advance(86400000);
  await reserveUsage(store.db, "user:a", ["questions"], undefined, limits);
});
test("upload and extraction reservations are atomic, with bounded parallel slots and no double charge on denial", async () => {
  const parallel = database();
  const simultaneous = await Promise.allSettled([
    reserveUsage(
      parallel.db,
      "parallel-owner",
      ["uploads", "extractions"],
      "first",
      limits,
    ),
    reserveUsage(
      parallel.db,
      "parallel-owner",
      ["uploads", "extractions"],
      "second",
      limits,
    ),
  ]);
  assert.equal(
    simultaneous.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    simultaneous.filter((result) => result.status === "rejected").length,
    1,
  );
  assert.deepEqual(
    parallel.state().daily.map((row) => row.used),
    [1, 1],
  );
  assert.equal(parallel.state().leases.length, 1);
  const store = database();
  const lease = await reserveUsage(
    store.db,
    "a",
    ["uploads", "extractions"],
    "doc-a",
    limits,
  );
  assert.ok(await lease.active());
  assert.ok(lease.deadlineAt > performance.now());
  await assert.rejects(
    reserveUsage(store.db, "a", ["uploads", "extractions"], "doc-b", limits),
    UsageError,
  );
  assert.deepEqual(
    store.state().daily.map((r) => r.used),
    [1, 1],
  );
  await lease.release();
  assert.equal(await lease.active(), false);
  const retry = await reserveUsage(
    store.db,
    "a",
    ["extractions"],
    "doc-a",
    limits,
  );
  await retry.release();
  await reserveUsage(
    store.db,
    "a",
    ["uploads", "extractions"],
    "doc-b",
    limits,
  );
  assert.deepEqual(
    store.state().daily.map((r) => r.used),
    [2, 3],
  );
});
test("duplicate document retries, expired leases and old completion tokens are fenced", async () => {
  const store = database();
  const options = { ...limits, concurrent: 2 };
  const old = await reserveUsage(
    store.db,
    "a",
    ["extractions"],
    "same-doc",
    options,
  );
  await assert.rejects(
    reserveUsage(store.db, "a", ["extractions"], "same-doc", options),
    UsageError,
  );
  store.advance(61000);
  assert.equal(await old.active(), false);
  const current = await reserveUsage(
    store.db,
    "a",
    ["extractions"],
    "same-doc",
    options,
  );
  await old.release();
  assert.equal(await current.active(), true);
  await current.release();
});
test("daily exhaustion rolls back every counter and concurrency reservation", async () => {
  const store = database();
  await assert.rejects(
    reserveUsage(store.db, "a", ["uploads", "extractions"], "doc", {
      ...limits,
      extractions: 0,
    }),
    UsageError,
  );
  assert.deepEqual(store.state(), { daily: [], leases: [] });
  assert.ok(store.statements.includes("ROLLBACK"));
  await assert.rejects(
    reserveUsage(store.db, "a", ["extractions"], "doc", {
      ...limits,
      concurrent: 0,
    }),
    UsageError,
  );
});
test("database errors fail closed without exposing SQL or secrets", async () => {
  const store = database();
  store.db.query = async () => {
    throw Error("secret-connection-url");
  };
  const broken = {
    ...store.db,
    connect: async () => ({
      query: async () => {
        throw Error("secret-connection-url");
      },
      release: () => {},
    }),
  } as unknown as Pick<Pool, "connect" | "query">;
  await assert.rejects(
    reserveUsage(broken, "a", ["questions"], undefined, limits),
    (error) =>
      (error as any).status === 503 &&
      !(error as Error).message.includes("secret"),
  );
});
test("limits are configurable, validate unsafe settings, and demo requires no database", async () => {
  assert.equal(usageLimits({}).uploads, 10);
  assert.equal(usageLimits({ AI_QUESTIONS_PER_DAY: "0" }).questions, 0);
  assert.equal(usageLimits({ AI_CONCURRENT_EXTRACTIONS: "3" }).concurrent, 3);
  for (const env of [
    { AI_UPLOADS_PER_DAY: "-1" },
    { AI_EXTRACTIONS_PER_DAY: "NaN" },
    { AI_CONCURRENT_EXTRACTIONS: "1.5" },
    { AI_EXTRACTION_TIMEOUT_SECONDS: "1" },
  ])
    assert.throws(() => usageLimits(env), /Invalid server configuration/);
  const lease = await inWorkspace("local", () =>
    useQuota(["uploads", "extractions"], "synthetic"),
  );
  assert.equal(await lease.active(), true);
  await lease.release();
});

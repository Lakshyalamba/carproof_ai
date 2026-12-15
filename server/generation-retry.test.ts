import { test } from "node:test";
import assert from "node:assert/strict";
import { createGenerator } from "./generation";
import {
  GenerationFailure,
  retryAfterMs,
  type RetryClock,
} from "./generation-retry";
import { runAnswer, type AgentAdapters } from "./agent";
import { loadReferences, retrieve } from "./retrieval";
import type { Case, Doc } from "./domain";
class FakeClock implements RetryClock {
  time = 0;
  next = 0;
  timers = new Map<number, { at: number; fn: () => void }>();
  waits: number[] = [];
  now = () => this.time;
  wallNow = () => 1700000000000 + this.time;
  random = () => 0.5;
  setTimer = (fn: () => void, ms: number) => {
    const id = ++this.next;
    this.timers.set(id, { at: this.time + ms, fn });
    return id;
  };
  clearTimer = (id: unknown) => {
    this.timers.delete(id as number);
  };
  sleep = (ms: number) => {
    this.waits.push(ms);
    return new Promise<void>((r) => this.setTimer(r, ms));
  };
  async run<T>(promise: Promise<T>): Promise<T> {
    let done = false,
      value: T | undefined,
      error: unknown;
    promise.then(
      (v) => {
        done = true;
        value = v;
      },
      (e) => {
        done = true;
        error = e;
      },
    );
    for (let i = 0; i < 1000 && !done; i++) {
      for (let j = 0; j < 30; j++) await Promise.resolve();
      if (done) break;
      const next = [...this.timers.entries()].sort(
        (a, b) => a[1].at - b[1].at,
      )[0];
      assert.ok(next, "Unsettled promise without a clock timer");
      this.time = next[1].at;
      this.timers.delete(next[0]);
      next[1].fn();
    }
    assert.ok(done, "Clock did not settle");
    if (error) throw error;
    return value!;
  }
}
const response = (parts: any[]) =>
  ({ candidates: [{ content: { role: "model", parts } }] }) as any;
const unavailable = () =>
  Object.assign(new Error("private provider details"), { status: 503 });
const policy = {
  maxAttempts: 4,
  deadlineMs: 10000,
  attemptTimeoutMs: 1000,
  baseDelayMs: 100,
  maxDelayMs: 1000,
};
test("503 then success retries the same inputs and leaves SDK retries disabled", async () => {
  const clock = new FakeClock(),
    calls: any[] = [];
  const body = {
    model: "stub",
    contents: [{ role: "user", parts: [{ text: "synthetic request" }] }],
  };
  const generate = createGenerator({
    clock,
    policy,
    client: {
      models: {
        generateContent: async (request) => {
          calls.push(request);
          if (calls.length === 1) throw unavailable();
          return response([{ text: "{}" }]);
        },
      },
    },
  });
  await clock.run(generate(body));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].contents, calls[1].contents);
  assert.deepEqual(body.contents, calls[0].contents);
  assert.equal(calls[0].config.httpOptions.retryOptions.attempts, 1);
  assert.deepEqual(clock.waits, [100]);
  assert.equal(clock.timers.size, 0);
});
test("persistent 503s stop at the attempt cap and surface temporary unavailability", async () => {
  const clock = new FakeClock();
  let calls = 0;
  const generate = createGenerator({
    clock,
    policy,
    client: {
      models: {
        generateContent: async () => {
          calls++;
          throw unavailable();
        },
      },
    },
  });
  await assert.rejects(
    clock.run(generate({})),
    (e: unknown) =>
      e instanceof GenerationFailure &&
      e.status === 503 &&
      e.attempts === 4 &&
      e.retryable &&
      e.elapsedMs === 700,
  );
  assert.equal(calls, 4);
  assert.deepEqual(clock.waits, [100, 200, 400]);
});
test("overall deadline limits retries, including a client that never resolves", async () => {
  const clock = new FakeClock();
  let calls = 0;
  const generate = createGenerator({
    clock,
    policy: { ...policy, deadlineMs: 250, attemptTimeoutMs: 100 },
    client: {
      models: {
        generateContent: () => {
          calls++;
          return new Promise(() => {});
        },
      },
    },
  });
  await assert.rejects(
    clock.run(generate({})),
    (e: unknown) =>
      e instanceof GenerationFailure &&
      e.deadlineExceeded &&
      e.elapsedMs === 250 &&
      e.attempts === 2,
  );
  assert.equal(calls, 2);
  assert.equal(clock.timers.size, 0);
});
test("invalid credentials and invalid requests fail on the first attempt", async () => {
  for (const status of [400, 401, 403, 404]) {
    const clock = new FakeClock();
    let calls = 0;
    const generate = createGenerator({
      clock,
      policy,
      client: {
        models: {
          generateContent: async () => {
            calls++;
            throw { status };
          },
        },
      },
    });
    await assert.rejects(
      clock.run(generate({})),
      (e: unknown) =>
        e instanceof GenerationFailure && e.status === status && !e.retryable,
    );
    assert.equal(calls, 1);
    assert.deepEqual(clock.waits, []);
  }
});
test("Retry-After seconds and dates are honored; values beyond the deadline prevent retry", async () => {
  const clock = new FakeClock();
  let calls = 0;
  const generate = createGenerator({
    clock,
    policy,
    client: {
      models: {
        generateContent: async () => {
          if (++calls === 1)
            throw { status: 503, headers: new Headers({ "Retry-After": "2" }) };
          return response([{ text: "{}" }]);
        },
      },
    },
  });
  await clock.run(generate({}));
  assert.deepEqual(clock.waits, [2000]);
  assert.equal(
    retryAfterMs(
      new Date(clock.wallNow() + 4000).toUTCString(),
      clock.wallNow(),
    ),
    4000,
  );
  const blocked = new FakeClock();
  calls = 0;
  const tooLong = createGenerator({
    clock: blocked,
    policy,
    client: {
      models: {
        generateContent: async () => {
          calls++;
          throw { status: 503, retryAfter: "99" };
        },
      },
    },
  });
  await assert.rejects(
    blocked.run(tooLong({})),
    (e: unknown) => e instanceof GenerationFailure && e.deadlineExceeded,
  );
  assert.equal(calls, 1);
  assert.deepEqual(blocked.waits, []);
});
test("exponential backoff includes bounded jitter", async () => {
  const clock = new FakeClock();
  clock.random = () => 0;
  let calls = 0;
  const generate = createGenerator({
    clock,
    policy,
    client: {
      models: {
        generateContent: async () => {
          if (++calls < 3) throw unavailable();
          return response([{ text: "{}" }]);
        },
      },
    },
  });
  await clock.run(generate({}));
  assert.deepEqual(clock.waits, [50, 100]);
});
test("an exhausted final generation retains completed tool evidence without rerunning retrieval", async () => {
  for (const succeeds of [true, false]) {
    const clock = new FakeClock();
    const refs = await loadReferences();
    const ref = refs[0];
    const c: Case = {
      id: "retry-case",
      name: "Synthetic retry test",
      make: ref.make,
      model: ref.model,
      year: 2019,
      variant: ref.variant,
    };
    const d: Doc = {
      id: "synthetic-service",
      caseId: c.id,
      name: "synthetic.pdf",
      file: "synthetic.pdf",
      kind: "service",
      status: "ready",
      facts: [
        {
          date: "2025-01-01",
          km: 38000,
          identity: "DEMO",
          items: ["Oil filter"],
          notes: [],
          page: 1,
          excerpt: "Synthetic oil filter service record",
        },
      ],
    };
    let retrievals = 0,
      evidenceReads = 0,
      finalCalls = 0;
    const finalInputs: unknown[] = [];
    const generate = createGenerator({
      clock,
      policy,
      client: {
        models: {
          generateContent: async (request) => {
            if ((request.contents as any[]).length === 1)
              return response([
                {
                  functionCall: {
                    name: "get_case_evidence",
                    args: { caseId: c.id },
                  },
                },
                {
                  functionCall: {
                    name: "search_maintenance_reference",
                    args: { caseId: c.id, query: "oil" },
                  },
                },
              ]);
            finalInputs.push(structuredClone(request.contents));
            if (++finalCalls === 1 || !succeeds) throw unavailable();
            return response([
              {
                text: JSON.stringify({
                  text: "Synthetic reference: inspect engine oil every 10,000 km or 12 months. Documented oil filter work is recorded; current maintenance completion is unknown.",
                  citations: [
                    { documentId: d.id, page: 1, excerpt: d.facts[0].excerpt },
                  ],
                  references: [{ passageId: ref.passageId, excerpt: ref.text }],
                }),
              },
            ]);
          },
        },
      },
    });
    const adapters: AgentAdapters = {
      mode: "live",
      blockers: () => [],
      evidence: async () => {
        evidenceReads++;
        return { documents: [d], findings: [] };
      },
      search: async (vehicle, q) => {
        retrievals++;
        return retrieve(vehicle, q, {
          mode: "demo",
          blockers: () => [],
          fixtures: async () => refs,
          variants: async () => [],
          embed: async () => [],
          aggregate: async () => [],
        });
      },
      complete: generate,
      parts: async () => ({}),
    };
    const result = await clock.run(
      runAnswer(c, "What maintenance might be due?", adapters),
    );
    assert.equal(retrievals, 1);
    assert.equal(evidenceReads, 1);
    assert.equal(result.trace.llmCalls, 2);
    assert.deepEqual(finalInputs[0], finalInputs[1]);
    if (succeeds) {
      assert.equal(result.state, "answered");
      assert.equal(result.references[0].passageId, ref.passageId);
      assert.equal(result.citations[0].excerpt, d.facts[0].excerpt);
      assert.equal(finalCalls, 2);
    } else {
      assert.equal(result.state, "provider_unavailable");
      assert.equal(result.retryable, true);
      assert.equal(result.trace.providerAttempts, 4);
      assert.deepEqual(result.references, []);
      assert.ok(!JSON.stringify(result).includes("private provider details"));
    }
  }
});

test("a cancelled extraction never sends another Gemini request", async () => {
  let calls = 0;
  const generator = createGenerator({
    client: {
      models: {
        generateContent: async () => {
          calls++;
          return { text: "should not run" } as any;
        },
      },
    },
  });
  await assert.rejects(
    generator({}, { isActive: async () => false }),
    (error) =>
      error instanceof GenerationFailure &&
      error.status === 410 &&
      !error.retryable,
  );
  assert.equal(calls, 0);
});

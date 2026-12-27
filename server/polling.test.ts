import { test } from "node:test";
import assert from "node:assert/strict";
import { createPoller } from "../client/src/polling";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
function clock() {
  let next = 0;
  const tasks = new Map<number, () => void>();
  return {
    tasks,
    schedule: (fn: () => void) => {
      tasks.set(++next, fn);
      return next;
    },
    cancel: (id: unknown) => {
      tasks.delete(id as number);
    },
    tick: () => {
      const first = tasks.entries().next().value;
      if (first) {
        tasks.delete(first[0]);
        first[1]();
      }
    },
  };
}
test("progress polls stop at terminal state; visibility pauses and resumes a full refresh", async () => {
  const time = clock();
  let visible = true,
    calls = 0;
  const modes: boolean[] = [];
  const poll = createPoller({
    ...time,
    visible: () => visible,
    run: async (full) => {
      modes.push(full);
      return ++calls < 2;
    },
  });
  await poll.refresh();
  assert.equal(time.tasks.size, 1);
  time.tick();
  await flush();
  assert.equal(time.tasks.size, 0);
  assert.deepEqual(modes, [true, false]);
  visible = false;
  poll.visibilityChanged();
  assert.equal(time.tasks.size, 0);
  visible = true;
  poll.visibilityChanged();
  await flush();
  assert.deepEqual(modes, [true, false, true]);
  poll.stop();
});
test("actions coalesce during an active request and never overlap; stopping aborts stale requests", async () => {
  const time = clock();
  let finish: (() => void) | undefined,
    running = 0,
    max = 0,
    calls = 0;
  let signal: AbortSignal | undefined;
  const poll = createPoller({
    ...time,
    visible: () => true,
    run: async (_full, s) => {
      signal = s;
      max = Math.max(max, ++running);
      calls++;
      if (calls === 1)
        await new Promise<void>((r) => {
          finish = r;
        });
      running--;
      return false;
    },
  });
  const first = poll.refresh(),
    second = poll.refresh(),
    third = poll.refresh();
  assert.equal(calls, 1);
  finish!();
  await Promise.all([first, second, third]);
  assert.equal(calls, 2);
  assert.equal(max, 1);
  poll.stop();
  assert.equal(signal?.aborted, true);
  assert.equal(time.tasks.size, 0);
});
test("a hidden tab aborts current work and defers user refreshes until visible", async () => {
  const time = clock();
  let visible = true,
    signal: AbortSignal | undefined;
  let finish: (() => void) | undefined;
  const poll = createPoller({
    ...time,
    visible: () => visible,
    run: async (_full, s) => {
      signal = s;
      await new Promise<void>((r) => {
        finish = r;
      });
      return true;
    },
  });
  const initial = poll.refresh();
  visible = false;
  poll.visibilityChanged();
  assert.equal(signal?.aborted, true);
  finish!();
  await initial;
  assert.equal(time.tasks.size, 0);
  const pending = poll.refresh();
  await flush();
  assert.equal(time.tasks.size, 0);
  visible = true;
  poll.visibilityChanged();
  finish!();
  await pending;
  poll.stop();
  assert.equal(time.tasks.size, 0);
});

test("case teardown releases refresh callers even when the transport ignores cancellation", async () => {
  const time = clock();
  let finish!: () => void;
  let signal: AbortSignal | undefined;
  let calls = 0;
  const poll = createPoller({
    ...time,
    visible: () => true,
    run: async (_full, request) => {
      calls++;
      signal = request;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return true;
    },
  });
  let released = 0;
  void poll.refresh().then(() => released++);
  void poll.refresh().then(() => released++);
  poll.stop();
  await flush();
  assert.equal(signal?.aborted, true);
  assert.equal(released, 2);
  finish();
  await flush();
  assert.equal(time.tasks.size, 0);
  await poll.refresh();
  assert.equal(calls, 1);
});

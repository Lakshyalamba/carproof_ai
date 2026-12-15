import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { startServer } from "./startup";
import type { Server } from "node:http";
function socket() {
  const events = new EventEmitter();
  return Object.assign(events, {
    listen: () => events,
    address: () => ({ port: 3210 }),
  });
}
test("startup reports success only after listening, using the bound port", async () => {
  const server = socket(),
    messages: string[] = [];
  const pending = startServer(
    server as unknown as Server,
    0,
    "127.0.0.1",
    (m) => messages.push(m),
  );
  assert.deepEqual(messages, []);
  server.emit("listening");
  assert.equal(await pending, true);
  assert.match(messages[0], /3210/);
  assert.equal(server.listenerCount("error"), 0);
});
test("failed socket bind reports its code, no successful startup and nonzero exit", async () => {
  const server = socket(),
    messages: string[] = [],
    errors: string[] = [];
  const pending = startServer(
    server as unknown as Server,
    3001,
    "127.0.0.1",
    (m) => messages.push(m),
    (m) => {
      errors.push(m);
      process.exitCode = 1;
    },
  );
  server.emit(
    "error",
    Object.assign(Error("private details"), { code: "EADDRINUSE" }),
  );
  assert.equal(await pending, false);
  assert.equal(process.exitCode, 1);
  process.exitCode = 0;
  assert.deepEqual(messages, []);
  assert.match(errors[0], /EADDRINUSE.*127.0.0.1:3001/);
  assert.doesNotMatch(errors[0], /private details/);
  assert.equal(server.listenerCount("listening"), 0);
});
test("synchronous socket errors and invalid ports fail", async () => {
  const server = socket(),
    errors: string[] = [];
  server.listen = () => {
    throw Object.assign(Error(), { code: "EPERM" });
  };
  assert.equal(
    await startServer(
      server as unknown as Server,
      3001,
      "0.0.0.0",
      () => assert.fail(),
      (m) => errors.push(m),
    ),
    false,
  );
  assert.equal(
    await startServer(
      server as unknown as Server,
      NaN,
      "0.0.0.0",
      () => assert.fail(),
      (m) => errors.push(m),
    ),
    false,
  );
  assert.match(errors[0], /EPERM/);
  assert.match(errors[1], /INVALID_PORT/);
});

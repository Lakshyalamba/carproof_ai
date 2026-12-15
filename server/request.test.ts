import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "../client/src/request";
test("frontend surfaces quota reason and retry delay without hiding the server message", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      {
        error:
          "Your extraction slots are busy. Wait for processing to finish, then retry.",
      },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  try {
    await assert.rejects(
      request("/documents/synthetic/retry"),
      /extraction slots are busy.*Try again in 1 minute\./,
    );
  } finally {
    globalThis.fetch = original;
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createApp } from "./app";
import { mutate } from "./store";
import { inWorkspace } from "./workspace";
import { UsageError } from "./usage";
import { call } from "./http-test-support";
test("password recovery HTTP routes normalize unknown users, validate links and proxy trusted reset inputs", async () => {
  const saved = {
    url: process.env.NEON_AUTH_BASE_URL,
    secret: process.env.NEON_AUTH_COOKIE_SECRET,
  };
  process.env.NEON_AUTH_BASE_URL = "https://auth.example.invalid";
  process.env.NEON_AUTH_COOKIE_SECRET =
    "synthetic-test-secret-at-least-thirty-two-characters";
  const captured: { path: string; body: any }[] = [];
  const app = createApp({
    live: true,
    verifySession: async () => null,
    authProxy: async ({ path, request }) => {
      const body = await request.json();
      captured.push({ path, body });
      if (body.email === "smtp-error@example.invalid")
        throw Error(
          "SMTP credential failure must not disclose account existence",
        );
      const status =
        path === "request-password-reset"
          ? body.email === "known@example.invalid"
            ? 200
            : 404
          : body.token === "valid"
            ? 200
            : 400;
      return Response.json({ token: "NEVER-RETURN-THIS" }, { status });
    },
  });
  try {
    const known = await call(app, "/api/auth/request-password-reset", {
      email: "known@example.invalid",
      redirectTo: "https://attacker.invalid",
    });
    const unknown = await call(app, "/api/auth/request-password-reset", {
      email: "unknown@example.invalid",
    });
    const smtp = await call(app, "/api/auth/request-password-reset", {
      email: "smtp-error@example.invalid",
    });
    assert.deepEqual(known, smtp);
    assert.deepEqual(known, unknown);
    assert.equal(known.status, 200);
    assert.equal(
      captured[0].body.redirectTo,
      "http://127.0.0.1:3001/?auth=reset-password",
    );
    assert.equal(
      (
        await call(app, "/api/auth/reset-password", {
          token: "expired",
          newPassword: "synthetic-new-password",
        })
      ).status,
      400,
    );
    assert.deepEqual(
      (
        await call(app, "/api/auth/reset-password", {
          token: "valid",
          newPassword: "synthetic-new-password",
        })
      ).body,
      { success: true },
    );
    const before = captured.length;
    assert.equal(
      (
        await call(app, "/api/auth/reset-password", {
          token: "valid",
          newPassword: "short",
        })
      ).status,
      400,
    );
    assert.equal(captured.length, before);
  } finally {
    if (saved.url === undefined) delete process.env.NEON_AUTH_BASE_URL;
    else process.env.NEON_AUTH_BASE_URL = saved.url;
    if (saved.secret === undefined) delete process.env.NEON_AUTH_COOKIE_SECRET;
    else process.env.NEON_AUTH_COOKIE_SECRET = saved.secret;
  }
});
test("private HTTP routes enforce usage before upload, extraction retry, question and direct retrieval", async () => {
  const cwd = process.cwd(),
    folder = await mkdtemp(path.join(tmpdir(), "carproof-controls-"));
  let calls = 0;
  try {
    process.chdir(folder);
    await mkdir("data");
    await mkdir("uploads");
    const app = createApp({
      live: true,
      verifySession: async (req) =>
        req.headers.cookie === "a"
          ? {
              id: "a",
              email: "synthetic@example.invalid",
              name: "Synthetic",
              emailVerified: true,
            }
          : null,
      reserveUsage: async () => {
        calls++;
        throw new UsageError(
          "Daily questions limit reached. Retry after 00:00 UTC.",
          60,
        );
      },
      answerCase: async () => {
        assert.fail("Generation must not run after quota denial");
      },
    });
    const created = await call(app, "/api/cases", {
      make: "Synthetic",
      model: "Synthetic",
      year: 2019,
      name: "Quota case",
    });
    assert.equal(created.status, 201);
    const id = created.body.id;
    await inWorkspace("user:a", () =>
      mutate((s) =>
        s.documents.push({
          id: "owned-doc",
          caseId: id,
          name: "synthetic.pdf",
          kind: "service",
          status: "failed",
          facts: [],
          file: "synthetic-not-read.pdf",
        }),
      ),
    );
    for (const route of [
      `/api/cases/${id}/questions`,
      `/api/cases/${id}/maintenance-search`,
      `/api/cases/${id}/documents`,
      "/api/documents/owned-doc/retry",
    ]) {
      const result = await call(app, route, { question: "Maintenance?" });
      assert.equal(result.status, 429);
      assert.equal(result.retry, "60");
    }
    assert.equal(calls, 4);
    assert.equal(
      (
        await call(
          app,
          `/api/cases/${id}/questions`,
          { question: "Maintenance?" },
          "signed-out",
        )
      ).status,
      401,
    );
    assert.equal(
      (await call(app, "/api/documents/not-owned/retry", {})).status,
      404,
    );
    assert.equal(calls, 4);
  } finally {
    process.chdir(cwd);
    await rm(folder, { recursive: true, force: true });
  }
});

test("an owned manual correction records buyer provenance and preserves the source", async () => {
  const cwd = process.cwd();
  const folder = await mkdtemp(
    path.join(tmpdir(), "carproof-mileage-correction-"),
  );
  const original = {
    date: "2025-06-14",
    km: null,
    identity: "MH02AB1234",
    items: [],
    notes: [],
    page: 2,
    excerpt: "Odometer: [unreadable]",
    reviewReasons: ["Odometer reading is unknown; review the original page."],
  };
  try {
    process.chdir(folder);
    const app = createApp({
      live: true,
      verifySession: async (req) => ({
        id: req.headers.cookie === "a" ? "a" : "b",
        email: "synthetic@example.invalid",
        name: "Synthetic",
        emailVerified: true,
      }),
    });
    const created = await call(app, "/api/cases", {
      make: "Synthetic",
      model: "Synthetic",
      year: 2019,
      name: "Mileage correction",
    });
    assert.equal(created.status, 201);
    await inWorkspace("user:a", () =>
      mutate((state) => {
        state.documents.push({
          id: "synthetic-doc",
          caseId: created.body.id,
          name: "invoice.pdf",
          kind: "service",
          status: "review",
          file: "not-read.pdf",
          facts: [{ ...original, extractionMethod: "gemini-vision" }],
        });
      }),
    );
    const body = {
      ...original,
      km: 42000,
      page: 99,
      excerpt: "Caller-supplied quote",
      extractionMethod: "gemini-text",
      mileageProvenance: "source-text",
      corrected: false,
    };
    const route = "/api/documents/synthetic-doc/facts/0";
    assert.equal((await call(app, route, body, "b", "PATCH")).status, 404);
    assert.equal((await call(app, route, body, "a", "PATCH")).status, 200);
    const result = await call(
      app,
      `/api/cases/${created.body.id}`,
      {},
      "a",
      "GET",
    );
    const [document] = result.body.documents;
    const [saved] = document.facts;
    assert.equal(document.status, "ready");
    assert.equal(saved.km, 42000);
    assert.equal(saved.mileageProvenance, "buyer");
    assert.equal(saved.corrected, true);
    assert.equal(saved.page, original.page);
    assert.equal(saved.excerpt, original.excerpt);
    assert.equal(saved.extractionMethod, "gemini-vision");
  } finally {
    process.chdir(cwd);
    await rm(folder, { recursive: true, force: true });
  }
});

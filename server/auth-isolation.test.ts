import { testPdf } from "../scripts/test-pdf";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "./app";
import { read, mutate } from "./store";
import { inWorkspace, workspaceOwner } from "./workspace";
import { bindReferences } from "./reference-citations";
import { loadReferences } from "./retrieval";
const fact = {
  date: "2026-11-20",
  km: 42000,
  identity: "MH02AB1234",
  items: [],
  notes: [],
  page: 1,
  excerpt: "SYNTHETIC 42000 km",
};
test("private API integration: isolated verified identities, original files, answers, notes and all writes; signed-out paths never use legacy owner", async () => {
  const original = process.cwd(),
    folder = await mkdtemp(path.join(tmpdir(), "carproof-auth-")),
    reference = (await loadReferences()).find((r) => r.variant === "Petrol")!;
  const sessions = new Map([
    ["a", "test-A"],
    ["b", "test-B"],
  ]);
  let server: Server | undefined;
  process.chdir(folder);
  await mkdir("uploads", { recursive: true });
  await mkdir("data");
  // Pre-auth legacy local data must never be opened as the public demo.
  await writeFile(
    "data/store.json",
    JSON.stringify({
      cases: [{ id: "legacy-private", name: "PRIVATE_LEGACY" }],
      documents: [],
    }),
  );
  const app = createApp({
    live: true,
    verifySession: async (req) => {
      const id = sessions.get(req.headers.cookie || "");
      return id
        ? {
            id,
            name: "Synthetic",
            email: id + "@example.test",
            emailVerified: false,
          }
        : null;
    },
    extractDocument: async () => [fact],
    answerCase: async (c, question) => {
      const documents = (await read()).documents.filter(
        (d) => d.caseId === c.id,
      );
      return {
        state: "answered",
        question,
        text: reference.text,
        citations: documents.flatMap((d) =>
          d.facts.map((f) => ({
            documentId: d.id,
            page: f.page,
            excerpt: f.excerpt,
          })),
        ),
        ...bindReferences(c, [{ ...reference, excerpt: reference.text }]),
        executionMode: "demo",
        mode: "STUBBED TEST ONLY",
        calls: [],
        trace: {},
      } as any;
    },
  });
  try {
    server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server!.once("listening", r));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    async function call(
      cookie: string,
      url: string,
      body?: unknown,
      method?: string,
    ) {
      return fetch(base + "/api" + url, {
        method: method || (body === undefined ? "GET" : "POST"),
        headers: {
          Cookie: cookie,
          Origin: "http://127.0.0.1:3001",
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    }
    const make = (name: string) => ({
      name,
      make: "Maruti Suzuki",
      model: "Swift",
      year: 2019,
      variant: "Petrol",
      ownerId: "local",
    });
    const [ar, br] = await Promise.all([
      call("a", "/cases", make("Synthetic A")),
      call("b", "/cases", make("Synthetic B")),
    ]);
    assert.equal(ar.status, 201);
    assert.equal(br.status, 201);
    const a = await ar.json(),
      b = await br.json();
    assert.equal(a.ownerId, "user:test-A");
    assert.equal(b.ownerId, "user:test-B");
    const listA = await (await call("a", "/cases")).json(),
      listB = await (await call("b", "/cases")).json();
    assert.deepEqual(
      listA.cases.map((c: any) => c.id),
      [a.id],
    );
    assert.deepEqual(
      listB.cases.map((c: any) => c.id),
      [b.id],
    );
    const form = new FormData();
    form.append("kind", "listing");
    form.append(
      "file",
      new Blob([new Uint8Array(await testPdf())], { type: "application/pdf" }),
      "synthetic.pdf",
    );
    const ur = await fetch(base + `/api/cases/${a.id}/documents`, {
      method: "POST",
      headers: { Cookie: "a", Origin: "http://127.0.0.1:3001" },
      body: form,
    });
    assert.equal(ur.status, 202);
    const doc = await ur.json();
    let state: any;
    for (let i = 0; i < 40; i++) {
      state = await (await call("a", `/cases/${a.id}`)).json();
      if (state.documents[0]?.status === "ready") break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(state.documents[0].status, "ready");
    assert.equal((await call("a", `/documents/${doc.id}/file`)).status, 200);
    const report = await (await call("a", `/cases/${a.id}/report`)).json(),
      item = report.items[0];
    const progress = {
      fingerprint: item.fingerprint,
      addressed: true,
      note: "A private synthetic note",
    };
    assert.equal(
      (
        await call(
          "a",
          `/cases/${a.id}/report/items/${item.id}`,
          progress,
          "PATCH",
        )
      ).status,
      200,
    );
    const answer = await (
      await call("a", `/cases/${a.id}/questions`, {
        question: "engine oil maintenance?",
      })
    ).json();
    assert.equal(answer.state, "answered");
    assert.equal(
      (await call("a", `/cases/${a.id}/answers/${answer.requestId}`)).status,
      200,
    );
    const reads = [
      `/cases/${a.id}`,
      `/documents/${doc.id}/file`,
      `/cases/${a.id}/report`,
      `/cases/${a.id}/answers`,
      `/cases/${a.id}/answers/${answer.requestId}`,
      answer.references[0].url.replace("/api", ""),
    ];
    for (const url of reads) {
      assert.equal((await call("b", url)).status, 404, url);
      assert.equal((await call("", url)).status, 401, url);
    }
    const writes = [
      { url: `/documents/${doc.id}/retry`, body: {} },
      { url: `/documents/${doc.id}/facts/0`, body: fact, method: "PATCH" },
      {
        url: `/cases/${a.id}/variant`,
        body: { variant: "Diesel" },
        method: "PATCH",
      },
      { url: `/cases/${a.id}/questions`, body: { question: "steal evidence" } },
      {
        url: `/cases/${a.id}/report/items/${item.id}`,
        body: progress,
        method: "PATCH",
      },
    ];
    for (const w of writes) {
      assert.equal(
        (await call("b", w.url, w.body, w.method)).status,
        404,
        w.url,
      );
      assert.equal(
        (await call("", w.url, w.body, w.method)).status,
        401,
        w.url,
      );
    }
    assert.equal((await call("b", `/cases/${a.id}/documents`, {})).status, 404);
    assert.equal((await call("a", "/cases/legacy-private")).status, 404);
    assert.equal(
      (await fetch(base + "/api/cases", { headers: { "X-User-Id": "test-A" } }))
        .status,
      401,
    );
    assert.equal(
      (
        await fetch(base + "/api/cases", {
          method: "POST",
          headers: {
            Cookie: "a",
            Origin: "https://evil.example",
            "Content-Type": "application/json",
          },
          body: "{}",
        })
      ).status,
      403,
    );
    sessions.delete("a");
    assert.equal((await call("a", `/cases/${a.id}`)).status, 401);
    sessions.set("a", "test-A");
    const restored = await (await call("a", `/cases/${a.id}/report`)).json();
    assert.equal(restored.items[0].note, progress.note);
    assert.equal(
      (await (await call("b", `/cases/${b.id}/report`)).json()).items.some(
        (i: any) => i.note === progress.note,
      ),
      false,
    );
    assert.equal(
      await inWorkspace("user:test-A", async () => {
        await new Promise((r) => setTimeout(r, 1));
        return workspaceOwner();
      }),
      "user:test-A",
    );
    await inWorkspace("local", () =>
      mutate((s) =>
        s.cases.push({
          id: "demo",
          name: "Synthetic demo",
          make: "Maruti Suzuki",
          model: "Swift",
          year: 2019,
          variant: "Petrol",
        }),
      ),
    );
    const demoApp = createApp();
    const demoServer = demoApp.listen(0, "127.0.0.1");
    await new Promise<void>((r) => demoServer.once("listening", r));
    const da = demoServer.address();
    assert.ok(da && typeof da !== "string");
    try {
      const demo = await (
        await fetch(`http://127.0.0.1:${da.port}/api/cases`)
      ).json();
      assert.deepEqual(
        demo.cases.map((c: any) => c.id),
        ["demo"],
      );
    } finally {
      await new Promise<void>((r) => demoServer.close(() => r()));
    }
  } finally {
    if (server) await new Promise<void>((r) => server!.close(() => r()));
    process.chdir(original);
    await rm(folder, { recursive: true, force: true });
  }
});
test("unauthenticated live requests are denied without provider/database credentials or a fixed owner", async () => {
  const server = createApp({
    live: true,
    verifySession: async () => null,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    for (const path of [
      "/api/cases",
      "/api/cases/mileage",
      "/api/documents/mileage-service/file",
      "/api/cases/mileage/report",
    ]) {
      const r: globalThis.Response = await fetch(
        `http://127.0.0.1:${address.port}` + path,
      );
      assert.equal(r.status, 401);
      assert.match(r.headers.get("cache-control")!, /no-store/);
      assert.ok(!(await r.text()).includes("58000"));
    }
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});

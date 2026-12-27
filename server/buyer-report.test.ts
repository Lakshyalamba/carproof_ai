import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import {
  buildBuyerReport,
  updateReportProgress,
  captureMaintenance,
  requireOwnedCase,
  evidenceVersion,
} from "./buyer-report";
import type { Case, Doc } from "./domain";
import { loadReferences } from "./retrieval";
import { caseOwner } from "./config";
const vehicle = (): Case => ({
  id: "report-case",
  ownerId: caseOwner,
  name: "Synthetic mileage report",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
});
const docs = (): Doc[] => [
  {
    id: "invoice",
    caseId: "report-case",
    kind: "service",
    name: "scan-invoice.pdf",
    file: "uploads/synthetic.pdf",
    status: "ready",
    facts: [
      {
        date: "2025-06-14",
        km: 58000,
        identity: "MH02AB1234",
        items: ["Engine oil"],
        notes: [],
        page: 2,
        excerpt: "Synthetic invoice odometer 58000 km",
      },
    ],
  },
  {
    id: "listing",
    caseId: "report-case",
    kind: "listing",
    name: "listing.pdf",
    file: "uploads/synthetic.pdf",
    status: "ready",
    facts: [
      {
        date: "2026-11-20",
        km: 42000,
        identity: "MH02AB1234",
        items: [],
        notes: [],
        page: 1,
        excerpt: "Synthetic listing odometer 42000 km",
      },
    ],
  },
];
test("report uses backend mileage rules and specific seller question with both original pages", () => {
  const report = buildBuyerReport(vehicle(), docs());
  const item = report.items.find((i) => i.category === "discrepancy")!;
  assert.equal(item.severity, "alert");
  assert.equal(
    item.action,
    "The older invoice shows 58,000 km, but the listing says 42,000 km. Can you explain the difference and provide a dated odometer photo or an updated service record?",
  );
  assert.deepEqual(
    item.citations.map((c) => [c.documentId, c.page]),
    [
      ["invoice", 2],
      ["listing", 1],
    ],
  );
});
test("saved follow-ups survive serialization; changed evidence reopens them and rejects stale saves", () => {
  const c = vehicle(),
    documents = docs();
  let item = buildBuyerReport(c, documents).items[0];
  updateReportProgress(c, documents, item.id, {
    fingerprint: item.fingerprint,
    addressed: true,
    note: "Private seller discussion",
  });
  const restored = JSON.parse(JSON.stringify(c));
  item = buildBuyerReport(restored, documents).items[0];
  assert.equal(item.addressed, true);
  assert.equal(item.note, "Private seller discussion");
  const old = item;
  documents[0].facts[0].km = 59000;
  documents[0].facts[0].excerpt = "Synthetic invoice odometer 59000 km";
  item = buildBuyerReport(restored, documents).items[0];
  assert.equal(item.id, old.id);
  assert.equal(item.addressed, false);
  assert.equal(item.needsReview, true);
  assert.equal(item.note, old.note);
  assert.throws(
    () =>
      updateReportProgress(restored, documents, item.id, {
        fingerprint: old.fingerprint,
        addressed: true,
        note: "",
      }),
    /Evidence changed/,
  );
  assert.throws(() =>
    updateReportProgress(restored, documents, item.id, {
      fingerprint: item.fingerprint,
      addressed: true,
      note: "x".repeat(1001),
    }),
  );
});
test("missing and consistent reports distinguish uncertainty from a confirmed discrepancy", () => {
  const c = vehicle(),
    documents = docs();
  c.variant = "";
  documents[1].facts[0].identity = null;
  const missing = buildBuyerReport(c, [documents[1]]);
  assert.ok(!missing.items.some((i) => i.category === "discrepancy"));
  assert.ok(
    missing.items.some(
      (i) => i.title === "Service history is missing evidence",
    ),
  );
  assert.ok(missing.items.some((i) => i.title.includes("variant")));
  assert.ok(missing.items.some((i) => i.title.includes("identity")));
  documents[0].facts[0].km = 38000;
  const consistent = buildBuyerReport(vehicle(), documents);
  assert.ok(!consistent.items.some((i) => i.category === "discrepancy"));
  assert.match(consistent.summary, /2 documents reviewed/);
  assert.match(consistent.summary, /does not establish a complete history/);
});
test("maintenance snapshot uses validated same-variant sources and becomes stale with changed evidence", async () => {
  const c = vehicle(),
    documents = docs(),
    ref = (await loadReferences()).find((r) => r.variant === "Petrol")!;
  const result = {
    state: "answered",
    mode: "Live providers",
    executionMode: "live",
    text: ref.text,
    citations: documents.map((d) => ({
      documentId: d.id,
      page: d.facts[0].page,
      excerpt: d.facts[0].excerpt,
    })),
    references: [{ ...ref, excerpt: ref.text }],
  };
  captureMaintenance(c, documents, result);
  let report = buildBuyerReport(c, documents);
  assert.equal(report.maintenance?.mode, "Live providers");
  assert.equal(
    report.items.find((i) => i.category === "maintenance follow-up")
      ?.references[0].synthetic,
    true,
  );
  const oldVersion = evidenceVersion(c, documents);
  c.variant = "Diesel";
  report = buildBuyerReport(c, documents);
  assert.notEqual(report.version, oldVersion);
  assert.equal(report.maintenance, null);
  assert.equal(
    report.items.find((i) => i.category === "maintenance follow-up")?.references
      .length,
    0,
  );
  assert.throws(
    () => captureMaintenance(c, documents, result),
    /Invalid maintenance citation/,
  );
});
test("report HTTP routes enforce case ownership, persist notes across app recreation and reject obsolete citations", async () => {
  const { createApp } = await import("./app");
  const folder = await mkdtemp(path.join(tmpdir(), "carproof-report-"));
  const file = path.join(folder, "store.json");
  const initial = {
    cases: [vehicle(), { ...vehicle(), id: "foreign", ownerId: "other-owner" }],
    documents: docs(),
  };
  await writeFile(file, JSON.stringify(initial));
  const store = {
    read: async () =>
      JSON.parse(await readFile(file, "utf8")) as typeof initial,
    update: async (id: string, fn: (c: Case, docs: Doc[]) => void) => {
      const s = await store.read();
      const c = s.cases.find((c) => c.id === id)!;
      fn(
        c,
        s.documents.filter((d) => d.caseId === id),
      );
      await writeFile(file, JSON.stringify(s));
    },
  };
  let server: Server | undefined;
  async function start() {
    server = createApp({
      reportStore: store,
      answerCase: async () => {
        throw Error("Report reads must not invoke an LLM");
      },
    }).listen(0, "127.0.0.1");
    await new Promise<void>((r) => server!.once("listening", r));
    const a = server.address();
    assert.ok(a && typeof a !== "string");
    return `http://127.0.0.1:${a.port}`;
  }
  async function stop() {
    await new Promise<void>((resolve, reject) =>
      server!.close((e) => (e ? reject(e) : resolve())),
    );
  }
  try {
    let base = await start();
    let report = await (
      await fetch(base + "/api/cases/report-case/report")
    ).json();
    const item = report.items[0];
    const patch = {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fingerprint: item.fingerprint,
        addressed: true,
        note: "PRIVATE_TEST_NOTE",
      }),
    };
    assert.equal(
      (
        await fetch(
          base + `/api/cases/report-case/report/items/${item.id}`,
          patch,
        )
      ).status,
      200,
    );
    assert.equal((await fetch(base + "/api/cases/foreign/report")).status, 404);
    assert.equal(
      (await fetch(base + `/api/cases/foreign/report/items/${item.id}`, patch))
        .status,
      404,
    );
    assert.equal(
      (await fetch(base + "/api/cases/foreign/report/references/secret"))
        .status,
      404,
    );
    await stop();
    base = await start();
    report = await (await fetch(base + "/api/cases/report-case/report")).json();
    assert.equal(report.items[0].addressed, true);
    assert.equal(report.items[0].note, "PRIVATE_TEST_NOTE");
    const state = await store.read();
    state.documents[0].facts[0].km = 59000;
    await writeFile(file, JSON.stringify(state));
    assert.equal(
      (
        await fetch(
          base + `/api/cases/report-case/report/items/${item.id}`,
          patch,
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await fetch(
          base +
            "/api/cases/report-case/report/references/nonexistent?version=obsolete",
        )
      ).status,
      410,
    );
    assert.throws(
      () => requireOwnedCase(state.cases, "foreign", caseOwner),
      /Case not found/,
    );
  } finally {
    if (server?.listening) await stop();
    await rm(folder, { recursive: true, force: true });
  }
});

test("progress is isolated per case and never changes evidence fingerprints", () => {
  const first = vehicle(),
    second = { ...vehicle(), id: "another-case" },
    documents = docs();
  const originalVersion = evidenceVersion(first, documents);
  const item = buildBuyerReport(first, documents).items.find(
    (i) => i.category === "maintenance follow-up",
  )!;
  updateReportProgress(first, documents, item.id, {
    fingerprint: item.fingerprint,
    addressed: true,
    note: "Private case one note",
  });
  assert.equal(evidenceVersion(first, documents), originalVersion);
  const untouched = buildBuyerReport(second, documents).items.find(
    (i) => i.category === "maintenance follow-up",
  )!;
  assert.equal(untouched.addressed, false);
  assert.equal(untouched.note, "");
});

test("distinct mileage events on the same source pages keep separate checklist progress", () => {
  const c = vehicle();
  const documents = docs();
  documents[0].facts.push({
    ...documents[0].facts[0],
    date: "2025-07-14",
    km: 60000,
    excerpt: "Synthetic invoice odometer 60000 km",
  });
  const items = buildBuyerReport(c, documents).items.filter(
    (item) => item.severity === "alert",
  );
  assert.equal(items.length, 2);
  assert.equal(new Set(items.map((item) => item.id)).size, 2);
  updateReportProgress(c, documents, items[1].id, {
    fingerprint: items[1].fingerprint,
    addressed: true,
    note: "Only the second event has been reviewed",
  });
  const refreshed = buildBuyerReport(c, documents).items.filter(
    (item) => item.severity === "alert",
  );
  assert.deepEqual(
    refreshed.map((item) => item.addressed),
    [false, true],
  );
  assert.equal(refreshed[0].note, "");
});

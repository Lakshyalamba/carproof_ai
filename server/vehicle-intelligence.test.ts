import assert from "node:assert/strict";
import { test } from "node:test";
import { cite, type Case, type Doc, type Fact } from "./domain";
import { investigateVehicle } from "./vehicle-intelligence";
import { vehicleEvidence } from "./vehicle-evidence";
import { loadReferences } from "./retrieval";
import { buildBuyerReport, captureMaintenance } from "./buyer-report";
import { validateExtractedMileage } from "./mileage";

const car: Case = {
  id: "case-a",
  name: "Synthetic",
  make: "Maruti Suzuki",
  model: "Swift",
  variant: "Petrol",
  year: 2019,
};
function doc(
  id: string,
  km: number,
  date: string | null,
  input: Partial<Fact> = {},
): Doc {
  return {
    id,
    name: id + ".pdf",
    caseId: car.id,
    kind: "service",
    file: "private-location",
    status: "ready",
    facts: [
      {
        km,
        date,
        identity: "MH02AB1234",
        page: 1,
        items: ["Engine oil"],
        notes: [],
        mileageProvenance: "source-text",
        excerpt: `Odometer: ${km} km`,
        ...input,
      },
    ],
  };
}

test("intelligence records observed change, identical observations and explicit miles conversion", () => {
  const first = doc("a", 16093, "2025-01-01", {
    excerpt: "Odometer: 10,000 miles",
  });
  const next = doc("b", 17093, "2025-01-11");
  const duplicate = doc("b-copy", 17093, "2025-01-11");
  const analysis = investigateVehicle(car, [next, duplicate, first]);
  const [group] = analysis.mileage;
  assert.deepEqual(
    group.points.map((item) => item.km),
    [16093, 17093],
  );
  assert.equal(group.points[1].evidence.length, 2);
  assert.deepEqual(
    group.intervals.map(({ days, changeKm, kmPerDay }) => ({
      days,
      changeKm,
      kmPerDay,
    })),
    [{ days: 10, changeKm: 1000, kmPerDay: 100 }],
  );
  assert.equal(
    analysis.actions.some((item) => item.priority === "Important discrepancy"),
    false,
  );
});

test("a decrease is a sourced discrepancy, not a rate; deleting its evidence recalculates priority", () => {
  const older = doc("invoice", 58000, "2025-06-14");
  const newer = { ...doc("listing", 42000, "2026-11-20"), kind: "listing" };
  const disputed = investigateVehicle(car, [older, newer]);
  assert.deepEqual(
    disputed.mileage[0].intervals.map(({ changeKm, kmPerDay }) => [
      changeKm,
      kmPerDay,
    ]),
    [[-16000, null]],
  );
  assert.equal(disputed.actions[0].priority, "Important discrepancy");
  assert.equal(disputed.actions[0].citations.length, 2);
  assert.equal(
    disputed.coverage.find((row) => row.category === "Mileage history")?.status,
    "Conflicting",
  );
  const after = investigateVehicle(car, [newer]);
  assert.equal(after.mileage[0].intervals.length, 0);
  assert.equal(
    after.actions.some((item) => item.priority === "Important discrepancy"),
    false,
  );
});

test("same date conflict is printable as a concern without joining dates or declaring the same event", () => {
  const docs = [
    doc("a", 30000, "2025-01-01"),
    doc("b", 42000, "2025-01-01"),
    doc("c", 45000, "2025-02-01"),
  ];
  const analysis = investigateVehicle(car, docs);
  assert.equal(analysis.mileage[0].intervals.length, 0);
  assert.match(analysis.actions[0].title, /same date/);
  assert.equal(
    analysis.actions[0].id,
    investigateVehicle(car, [...docs].reverse()).actions[0].id,
  );
  const report = buildBuyerReport(car, docs);
  assert.equal(
    report.items.find((item) => item.id === analysis.actions[0].id)?.citations
      .length,
    2,
  );
});

test("adversarial mileage records do not enter chronological calculations", () => {
  const cases = [
    {
      name: "trip odometer",
      doc: doc("trip", 58000, "2025-01-01", {
        excerpt: "Trip odometer: 58000 km",
      }),
    },
    {
      name: "competing reading",
      doc: doc("ambiguous", 58000, "2025-01-01", {
        excerpt: "Odometer: 58000 km or 42000 km",
      }),
    },
    { name: "invalid calendar date", doc: doc("invalid", 58000, "2025-02-30") },
    { name: "missing date", doc: doc("missing", 58000, null) },
    {
      name: "buyer mileage",
      doc: doc("buyer", 58000, "2025-01-01", {
        mileageProvenance: "buyer",
        corrected: true,
      }),
    },
    {
      name: "unknown identity",
      doc: doc("unknown", 58000, "2025-01-01", { identity: null }),
    },
    {
      name: "pending extraction",
      doc: { ...doc("pending", 58000, "2025-01-01"), status: "processing" },
    },
    {
      name: "unvalidated legacy",
      doc: doc("legacy", 58000, "2025-01-01", { mileageProvenance: undefined }),
    },
  ];
  for (const fixture of cases)
    assert.equal(
      vehicleEvidence(car.id, [fixture.doc]).mileage.length,
      0,
      fixture.name,
    );
  const buyer = vehicleEvidence(car.id, [cases[4].doc]);
  assert.equal(buyer.excluded[0].buyerKm, 58000);
  assert.equal(buyer.excluded[0].reason, "Buyer-entered mileage");
});

test("mixed identities and foreign case evidence do not create one mileage series", () => {
  const first = doc("a", 16093, "2025-01-01");
  const different = doc("b", 14000, "2025-01-11", { identity: "MH02CD9876" });
  const foreign = { ...doc("FOREIGN", 200, "2025-01-11"), caseId: "case-b" };
  const data = investigateVehicle(car, [first, different, foreign]);
  assert.equal(data.mileage.length, 2);
  assert.equal(
    data.mileage.every((group) => group.intervals.length === 0),
    true,
  );
  assert.equal(data.coverage[0].status, "Conflicting");
  assert.doesNotMatch(JSON.stringify(data), /FOREIGN|private-location/);
});

test("service mentions and recommendations never create a completion or due status", () => {
  const invoice = doc("a", 38000, "2025-01-01", {
    excerpt: "Odometer: 38000 km\nRecommended work: engine oil",
  });
  const other = doc("b", 39000, "2025-01-07", {
    excerpt: "Odometer: 39000 km\nWork performed: service",
  });
  const analysis = investigateVehicle(car, [invoice, other]);
  assert.deepEqual(
    analysis.service.map((row) => row.status),
    ["mentioned", "mentioned"],
  );
  assert.equal(analysis.maintenance.status, "Not assessable");
  assert.equal(
    analysis.coverage.find((row) => row.category === "Accident history")
      ?.status,
    "Outside assessment",
  );
  assert.equal(
    analysis.coverage.find((row) => row.category === "Mechanical inspection")
      ?.status,
    "Not provided",
  );
  assert.doesNotMatch(
    JSON.stringify(analysis),
    /accident.free|safe to drive|beyond interval/,
  );
});

test("actions share report item IDs, deduplicate follow-up and never project private progress notes", () => {
  const invalid = ["a", "b"].map((id) => {
    const d = doc(id, 38000, "2025-01-01", {
      excerpt: "Trip odometer: 38000 km",
    });
    d.facts[0] = validateExtractedMileage(d.facts[0], "source-text");
    return d;
  });
  const original = buildBuyerReport(car, invalid);
  const item = original.items.find(
    (entry) => entry.title === "Extracted fields need review",
  )!;
  const withNote = {
    ...car,
    buyerReport: {
      progress: {
        [item.id]: {
          fingerprint: item.fingerprint,
          addressed: true,
          note: "PRIVATE_NOTE_SENTINEL",
          updatedAt: "2025-01-01",
        },
      },
    },
  };
  const analysis = investigateVehicle(withNote, invalid);
  const combined = analysis.actions.find((entry) =>
    entry.findingIds.includes(item.id),
  )!;
  assert.equal(combined.findingIds.length, 2);
  assert.equal(combined.citations.length, 2);
  assert.equal(combined.addressed, false);
  assert.doesNotMatch(JSON.stringify(analysis), /PRIVATE_NOTE_SENTINEL/);
});

test("intelligence shows only fresh applicable grounded reference metadata and no due estimate", async () => {
  const c = { ...car };
  const [ref] = await loadReferences();
  const docs = [doc("service", 38000, "2025-01-01")];
  captureMaintenance(c, docs, {
    state: "answered",
    text: ref.text,
    citations: [cite(docs[0], docs[0].facts[0])],
    references: [{ ...ref, excerpt: ref.text }],
  });
  const matching = investigateVehicle(c, docs);
  assert.equal(matching.maintenance.references[0].synthetic, true);
  assert.equal(matching.maintenance.status, "Not assessable");
  assert.equal(
    investigateVehicle({ ...c, variant: "Diesel" }, docs).maintenance.references
      .length,
    0,
  );
  assert.equal(investigateVehicle(c, []).maintenance.references.length, 0);
  assert.throws(() =>
    captureMaintenance({ ...car }, docs, {
      state: "answered",
      text: "Replace the timing belt every 38000 km under severe service.",
      citations: [],
      references: [{ ...ref, excerpt: ref.text }],
    }),
  );
});

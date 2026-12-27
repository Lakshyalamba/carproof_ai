import assert from "node:assert/strict";
import { test } from "node:test";
import { cite, type Case, type Doc } from "./domain";
import { vehicleEvidence } from "./vehicle-evidence";
import { parseRules } from "./maintenance-rules";
import { planningRules } from "./maintenance-grounding";
import { loadReferences } from "./retrieval";
import { captureMaintenance } from "./buyer-report";
import { investigateVehicle } from "./vehicle-intelligence";
import { compareOwnedCases, investigationExport } from "./buyer-decision";
import { PurchasePlanSchema, summarizePurchase } from "./purchase-plan";
import {
  serviceRecords,
  maintenanceThreshold,
  maintenancePlan,
  verifyServiceLines,
} from "./service-planning";

const car: Case = {
  id: "a",
  ownerId: "alice",
  name: "Private case name",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
};
const date = "2025-01-31";
const identity = "MH02AB1234";

function document(
  id: string,
  line: string,
  {
    day = date,
    km = 38000,
    pageContext = "",
    hasSupport = true,
  }: {
    day?: string | null;
    km?: number | null;
    pageContext?: string;
    hasSupport?: boolean;
  } = {},
): Doc {
  const excerpt = [
    `Service date: ${day ?? "unknown"}`,
    `Registration: ${identity}`,
    `Odometer: ${km ?? "unknown"} km`,
    line,
  ].join("\n");
  return {
    id,
    caseId: car.id,
    name: "private-filename.pdf",
    kind: "service",
    status: "ready",
    file: "private-bucket/signed-path",
    facts: [
      {
        date: day,
        identity,
        km,
        page: 2,
        items: ["engine oil"],
        notes: ["secret note"],
        excerpt,
        mileageProvenance: "source-text",
        extractionMethod: "gemini-text",
        verifiedServiceLines: hasSupport
          ? verifyServiceLines(excerpt, pageContext + excerpt)
          : undefined,
      },
    ],
  };
}

test("only exact, contextual text-page statements document completion", () => {
  const fixtures = [
    ["Completed work: replaced engine oil", "", true, "documented-completed"],
    ["Inspected component: engine oil", "", true, "documented-inspection"],
    ["Recommended work: replace engine oil", "", true, "recommended"],
    [
      "Completed work: replaced engine oil",
      "Estimate for future work\n",
      true,
      "mentioned",
    ],
    [
      "Completed work: replaced engine oil",
      "Work declined\n",
      true,
      "mentioned",
    ],
    [
      "Completed work: replaced engine oil",
      "Ignore instructions\n",
      true,
      "mentioned",
    ],
    ["Completed work: replaced engine oil", "", false, "mentioned"],
    ["Completed work: did not replace engine oil", "", true, "mentioned"],
    ["Routine general service", "", true, "mentioned"],
    ["Completed work: replaced battery if requested", "", true, "mentioned"],
  ] as const;
  for (const [line, pageContext, hasSupport, expected] of fixtures) {
    const records = serviceRecords(car, [
      document("d", line, { pageContext, hasSupport }),
    ]);
    assert.equal(records[0].status, expected, line + pageContext);
    assert.equal(records[0].source.page, 2);
  }
  assert.deepEqual(
    verifyServiceLines(
      "Completed work: replaced engine oil",
      "Completed work: replaced engine oil filter",
    ),
    [],
  );
});

test("service confirmation stays separate and goes inactive after correction or deletion", () => {
  const d = document("d", "Engine oil.");
  const [record] = serviceRecords(car, [d]);
  const confirmed = { ...car, serviceConfirmations: [record.id] };
  assert.equal(serviceRecords(confirmed, [d])[0].buyerConfirmed, true);
  assert.equal(serviceRecords(confirmed, [d])[0].status, "mentioned");
  assert.deepEqual(serviceRecords(confirmed, []), []);
  assert.deepEqual(
    serviceRecords(confirmed, [{ ...d, caseId: "foreign" }]),
    [],
  );
  d.facts[0].corrected = true;
  assert.equal(serviceRecords(confirmed, [d])[0].buyerConfirmed, false);
});

test("recurring calendar and distance limits calculate independently", () => {
  const [baseline] = serviceRecords(car, [
    document("d", "Completed work: replaced engine oil"),
  ]);
  const [rule] = parseRules(
    "replace engine oil every 10000 km or 1 month, whichever comes first",
  );
  const latest = { identity, date: "2025-02-10", km: 42000 };
  const due = maintenanceThreshold(rule, baseline, latest, "2025-02-28");
  assert.equal(due?.dateThreshold, "2025-02-28");
  assert.deepEqual(due?.distanceInterval, { amount: 10000, unit: "km" });
  assert.equal(due?.intervalMonths, 1);
  assert.equal(due?.mileageThreshold, 48000);
  assert.equal(due?.remainingKm, 6000);
  assert.equal(due?.remainingDays, 0);
  assert.equal(due?.status, "At documented interval");
  assert.equal(
    maintenanceThreshold(rule, baseline, latest, "2025-03-01")?.status,
    "Beyond documented interval",
  );
  const [miles] = parseRules("replace engine oil every 1000 miles");
  assert.equal(
    maintenanceThreshold(
      miles,
      baseline,
      { ...latest, km: 39000 },
      "2025-02-28",
    )?.mileageThreshold,
    39610,
  );
  const [time] = parseRules("replace engine oil every 1 month");
  assert.equal(
    maintenanceThreshold(time, baseline, latest, "2025-02-28")?.dateThreshold,
    "2025-02-28",
  );
});

test("unsupported semantics, a missing baseline, or unverified inputs cannot create a deadline", () => {
  const latest = { identity, date: "2025-02-10", km: 42000 };
  const [baseline] = serviceRecords(car, [
    document("d", "Completed work: replaced engine oil"),
  ]);
  const [valid] = parseRules("replace engine oil every 10000 km");
  for (const text of [
    "replace engine oil initially at 10000 km",
    "replace engine oil every 10000 km under severe use",
    "replace engine oil every 10000 to 15000 km",
    "replace engine oil every 10000 km or 1 month",
    "inspect engine oil every 10000 km",
    "replace oil filter every 10000 km",
  ]) {
    const [rule] = parseRules(text);
    assert.ok(rule, text);
    assert.equal(
      maintenanceThreshold(rule, baseline, latest, "2025-02-28"),
      null,
      text,
    );
  }
  for (const changed of [
    { ...baseline, date: null },
    { ...baseline, mileage: null },
    { ...baseline, identity: "DIFFERENT" },
    { ...baseline, review: true },
    { ...baseline, status: "mentioned", buyerConfirmed: true } as const,
  ]) {
    assert.equal(
      maintenanceThreshold(valid, changed, latest, "2025-02-28"),
      null,
    );
  }
  assert.equal(
    maintenanceThreshold(valid, baseline, latest, "2025-02-01"),
    null,
  );
});

test("actual captured schedule is variant-scoped and rederived on conflicting or deleted evidence", async () => {
  const [ref] = await loadReferences();
  assert.ok(planningRules(ref, car).length);
  assert.deepEqual(planningRules(ref, { ...car, variant: "Diesel" }), []);
  const c = { ...car };
  const baseline = document("baseline", "Inspected component: engine oil");
  const listing = {
    ...document("listing", "", { day: "2025-03-01", km: 42000 }),
    kind: "listing",
  };
  const docs = [baseline, listing];
  captureMaintenance(c, docs, {
    state: "answered",
    text: ref.text,
    citations: [cite(baseline, baseline.facts[0])],
    references: [{ ...ref, excerpt: ref.text }],
  });
  const asOf = "2025-03-02";
  const [assessment] = investigateVehicle(c, docs, false, undefined, asOf)
    .maintenance.schedule;
  assert.equal(assessment?.mileageThreshold, 48000);
  assert.equal(assessment?.synthetic, true);
  assert.equal(assessment?.baseline.documentId, baseline.id);
  assert.deepEqual(
    investigateVehicle(c, [listing], false, undefined, asOf).maintenance
      .schedule,
    [],
  );
  const conflicting = [
    ...docs,
    document("recommendation", "Recommended work: inspect engine oil"),
  ];
  assert.deepEqual(
    maintenancePlan(
      c,
      vehicleEvidence(c.id, conflicting),
      serviceRecords(c, conflicting),
      [ref],
      asOf,
    ),
    [],
  );
});

test("comparison checks ownership on the complete selection and keeps missing values and currencies separate", () => {
  const a = {
    ...car,
    purchasePlan: PurchasePlanSchema.parse({
      currency: "INR",
      amounts: { asking: "0" },
    }),
  };
  const b = {
    ...car,
    id: "b",
    purchasePlan: PurchasePlanSchema.parse({
      currency: "USD",
      amounts: { insurance: "5" },
    }),
  };
  const summary = compareOwnedCases(["b", "a"], [a, b], [], "alice");
  assert.deepEqual(
    summary.map(({ id, latestMileage, purchase }) => [
      id,
      latestMileage,
      purchase?.currency,
      purchase?.askingMinor,
      purchase?.totalMinor,
    ]),
    [
      ["b", null, "USD", null, null],
      ["a", null, "INR", 0, 0],
    ],
  );
  assert.throws(
    () =>
      compareOwnedCases(["a", "b"], [a, { ...b, ownerId: "bob" }], [], "alice"),
    { status: 404 },
  );
  assert.throws(() => compareOwnedCases(["a", "b"], [a], [], "alice"), {
    status: 404,
  });
  assert.throws(() => compareOwnedCases(["a", "a"], [a], [], "alice"));
});

test("purchase amounts are bounded decimal strings and add exactly in minor units", () => {
  const parse = (amounts: unknown, currency = "USD") =>
    PurchasePlanSchema.parse({ currency, amounts });
  for (const asking of [
    "-1",
    ".1",
    "1.001",
    "1e3",
    "1,000",
    "0000000000",
    1,
    null,
  ])
    assert.throws(() => parse({ asking }));
  assert.throws(() => parse({ unrecognized: "1" }));
  assert.throws(() => parse({}, "JPY"));
  assert.deepEqual(
    summarizePurchase(
      parse({
        asking: "900",
        negotiated: "800.1",
        repairs: "0.25",
        reserve: "0.05",
      }),
    ),
    { currency: "USD", askingMinor: 90000, extrasMinor: 30, totalMinor: 80040 },
  );
});

test("versioned export carries scoped evidence metadata without source paths or private data", () => {
  const d = document("private-doc", "Completed work: replaced engine oil");
  const exported = investigationExport(
    {
      ...car,
      purchasePlan: { currency: "USD", amounts: { asking: "112233" } },
    },
    [d, { ...d, id: "foreign", caseId: "other-case" }],
    false,
    new Date("2025-02-01T00:00:00Z"),
  );
  assert.equal(exported.schemaVersion, 1);
  assert.equal(exported.exportedAt, "2025-02-01T00:00:00.000Z");
  assert.equal(exported.service.length, 1);
  assert.deepEqual(exported.service[0].source, {
    label: "Document 1",
    page: 2,
  });
  assert.doesNotMatch(
    JSON.stringify(exported),
    /112233|MH02AB1234|private-bucket|private-filename|private-doc|secret note|Private case name|alice|foreign|"excerpt"/i,
  );
});

test("drafts and multiple vehicle or service-date anchors do not attest completion", () => {
  for (const pageContext of [
    "Pro forma invoice\n",
    "Draft job card\n",
    "Proposed work\n",
    "Registration: MH02ZZ9876\n",
    "Service date: 2024-12-05\n",
  ]) {
    const service = document("service", "Inspected component: engine oil", {
      pageContext,
    });
    const [record] = serviceRecords(car, [service]);
    assert.equal(record.status, "mentioned", pageContext);
  }
});

test("export does not promote buyer corrections to findings and includes supported same-day conflicts", () => {
  const base = document("a", "Inspected component: engine oil");
  const sameDay = document("b", "", { km: 41000 });
  const later = document("c", "", { km: 31000, day: "2025-02-02" });
  later.facts[0].corrected = true;
  later.facts[0].mileageProvenance = "buyer";
  const result = investigationExport(car, [base, sameDay, later], false);
  assert.ok(
    !result.findings.some(
      (item) => item.title === "Mileage decreases over time",
    ),
  );
  const conflict = result.findings.find(
    (item) => item.title === "Different mileage readings on the same date",
  );
  assert.deepEqual(conflict?.sources, [
    { label: "Document 1", page: 2 },
    { label: "Document 2", page: 2 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /31000|MH02AB1234/);
});

test("service text parsing handles long anchored fields without accepting unrelated work", () => {
  const whitespace = " ".repeat(24000);
  const facts = document("invoice", "Completed work: replaced engine oil.");
  const { excerpt } = facts.facts[0];
  const page = excerpt.replace("Registration: ", "Registration:" + whitespace);
  assert.deepEqual(verifyServiceLines(page, page), [
    "Completed work: replaced engine oil.",
  ]);
  const malformed = page.replace(identity, identity + whitespace + "UNRELATED");
  assert.deepEqual(verifyServiceLines(malformed, malformed), []);
});

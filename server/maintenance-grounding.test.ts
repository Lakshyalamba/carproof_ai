import { test } from "node:test";
import assert from "node:assert/strict";
import { validateGrounding } from "./reference-citations";
import { loadReferences, retrieve } from "./retrieval";

import type { Case, Reference } from "./domain";
import { buildBuyerReport, captureMaintenance } from "./buyer-report";
import { runAnswer } from "./agent";
import { visibleAnswer } from "./store";
import {
  MaintenanceFailure,
  maintenanceVersion,
} from "./maintenance-grounding";
import { pilotReferences } from "../scripts/maintenance-pilot";

const vehicle = {
  id: "test",
  name: "Synthetic",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
};
test("an engine-oil interval cannot substantiate a timing-belt interval", async () => {
  const [oil] = await loadReferences();
  assert.match(oil.text, /engine oil/);
  for (const text of [
    "Replace the timing belt every 10,000 km.",
    "Inspect timing belt every 10,000 km or 12 months.",
  ])
    assert.throws(
      () =>
        validateGrounding(
          {
            text,
            citations: [],
            references: [{ passageId: oil.passageId, excerpt: oil.text }],
          },
          vehicle,
          [oil],
          [],
          true,
        ),
      /unsupported/,
    );
});

function fixture(text: string, fields: Partial<Reference> = {}): Reference {
  return {
    make: vehicle.make,
    model: vehicle.model,
    variant: vehicle.variant,
    yearFrom: 2018,
    yearTo: 2021,
    title: "Synthetic test",
    sourceId: "test",
    passageId: "test:0",
    section: "Test",
    synthetic: true,
    text,
    ...fields,
  };
}
function check(
  text: string,
  r: Reference,
  c: Case = vehicle,
  excerpt = r.text,
  allowed = [r],
) {
  return validateGrounding(
    { text, citations: [], references: [{ passageId: r.passageId, excerpt }] },
    c,
    allowed,
    [],
    true,
  );
}
const mixed =
  "Inspect engine oil every 10,000 km. Replace timing belt every 80,000 km.";
const conditions =
  "Normal: change engine oil every 10,000 km. Severe: change engine oil every 5,000 km.";
const combined =
  "Inspect engine oil every 10,000 km or 12 months, whichever comes first.";
const examples: [string, string, string, boolean][] = [
  ["timing belt", mixed, "Replace the timing belt every 80000 km.", true],
  [
    "oil alongside another instruction",
    mixed,
    "Check motor oil every 10000 kilometres.",
    true,
  ],
  ["wrong row", mixed, "Inspect engine oil every 80,000 km.", false],
  ["wrong action", mixed, "Change engine oil every 10,000 km.", false],
  [
    "zero evidence for extra claim",
    mixed,
    "Inspect engine oil every 10,000 km. Fit a new timing chain immediately.",
    false,
  ],
  [
    "both clauses",
    mixed,
    "Check engine oil every 10000 km. Change cam belt every 80000 km.",
    true,
  ],
  [
    "combined preserved",
    combined,
    "Check motor oil every 1 year or 10000 km, whichever occurs first.",
    true,
  ],
  ["time dropped", combined, "Inspect engine oil every 10000 km.", false],
  ["distance dropped", combined, "Inspect engine oil every 12 months.", false],
  [
    "latest instead of earliest",
    combined,
    "Inspect engine oil every 10000 km or 12 months, whichever comes last.",
    false,
  ],
  [
    "missing unit",
    combined,
    "Inspect engine oil every 10000 or 12 months.",
    false,
  ],
  ["ambiguous unit", mixed, "Inspect engine oil every 10000 km/mi.", false],
  [
    "unit conversion",
    "Rotate tyres every 1000 miles.",
    "Rotate tires every 1609.344 km.",
    true,
  ],
  [
    "unit swap",
    "Rotate tyres every 1000 miles.",
    "Rotate tires every 1000 km.",
    false,
  ],
  [
    "time only",
    "Replace coolant every 2 years.",
    "Change engine coolant every 24 months.",
    true,
  ],
  [
    "initial",
    "Replace coolant initially at 2 years.",
    "Change coolant first at 24 months.",
    true,
  ],
  [
    "initial is not repeated",
    "Replace coolant initially at 2 years.",
    "Change coolant every 24 months.",
    false,
  ],
  [
    "normal and severe",
    conditions,
    "Replace engine oil every 5000 km under severe operating conditions.",
    true,
  ],
  [
    "condition swapped",
    conditions,
    "Normal: change engine oil every 5000 km.",
    false,
  ],
  ["condition dropped", conditions, "Change engine oil every 5000 km.", false],
  [
    "range",
    "Inspect drive belt every 5,000–6,000 km.",
    "Check drive belt every 5000 to 6000 km.",
    true,
  ],
  [
    "range collapsed",
    "Inspect drive belt every 5,000–6,000 km.",
    "Check drive belt every 6000 km.",
    false,
  ],
  [
    "contradiction",
    "Inspect tyres every 6 months. Inspect tyres every 2 years.",
    "Check tyres every 6 months.",
    false,
  ],
  [
    "ambiguous",
    "Inspect or replace drive belt every 5000 km.",
    "Replace drive belt every 5000 km.",
    false,
  ],
  [
    "unsupported table heading",
    "Severe use\nInspect brakes every 5000 km.",
    "Inspect brakes every 5000 km.",
    false,
  ],
  [
    "clean versus adjust",
    "Clean fuel filter every 6 months.",
    "Adjust fuel filter every 6 months.",
    false,
  ],
  [
    "adjust",
    "Adjust drive belt every 5000 km.",
    "Adjust the drive belt every 5000 km.",
    true,
  ],
  [
    "lubricate",
    "Lubricate timing chain every 5000 km.",
    "Lubricate the timing chain every 5000 km.",
    true,
  ],
  [
    "synthetic attribution",
    mixed,
    "Official OEM guidance: Inspect engine oil every 10,000 km.",
    false,
  ],
  [
    "no implied next service",
    mixed,
    "Inspect engine oil every 10,000 km. Next due at 60,000 km.",
    false,
  ],
];
for (const [name, source, text, expected] of examples)
  test("maintenance instructions — " + name, () => {
    const validate = () => check(text, fixture(source));
    if (expected) assert.doesNotThrow(validate);
    else assert.throws(validate, MaintenanceFailure);
  });
for (const [left, right] of [
  ["timing belt", "timing chain"],
  ["drive belt", "timing belt"],
  ["engine oil", "transmission fluid"],
  ["air filter", "cabin air filter"],
  ["brake fluid", "brake pads"],
  ["engine oil", "engine oil filter"],
  ["battery", "auxiliary battery"],
  ["spark plugs", "spark plugs and battery"],
]) {
  test(left + " cannot support " + right, () => {
    const source = fixture("Inspect " + left + " every 3 months.");
    check("Check " + left + " every 3 months.", source);
    assert.throws(
      () => check("Inspect " + right + " every 3 months.", source),
      MaintenanceFailure,
    );
  });
}
test("separate sections cannot supply a missing component, time or excerpt", () => {
  const r = fixture("Inspect engine oil every 5000 km.");
  const s = fixture("Inspect air filter every 6 months.", {
    passageId: "test:1",
  });
  assert.throws(
    () =>
      validateGrounding(
        {
          text: "Inspect engine oil every 5000 km or 6 months.",
          citations: [],
          references: [r, s].map((p) => ({
            passageId: p.passageId,
            excerpt: p.text,
          })),
        },
        vehicle,
        [r, s],
        [],
        true,
      ),
    MaintenanceFailure,
  );
  assert.throws(() => check(r.text, r, vehicle, "5000 km"), MaintenanceFailure);
  assert.throws(
    () =>
      check(r.text, r, vehicle, r.text, [
        r,
        { ...s, text: "Inspect engine oil every 6000 km." },
      ]),
    MaintenanceFailure,
  );
});
test("make, model, year, variant and additional declared restrictions must all match", () => {
  const scope = {
    engine: "1.2",
    market: "IN",
    fuelType: "Petrol",
    transmission: "Manual",
  };
  const ref = fixture(combined, scope);
  const scoped = { ...vehicle, ...scope };
  check(combined, ref, scoped);
  for (const key of [
    "make",
    "model",
    "year",
    "variant",
    ...Object.keys(scope),
  ]) {
    for (const value of ["", "unknown"])
      assert.throws(
        () => check(combined, ref, { ...scoped, [key]: value }),
        MaintenanceFailure,
      );
  }
  assert.throws(
    () => check(combined, ref, { ...scoped, year: 2017 }),
    MaintenanceFailure,
  );
  assert.throws(() => check(combined, ref, vehicle), MaintenanceFailure);
});
test("unverified manufacturer records cannot claim the Ford pilot provenance", () => {
  assert.throws(
    () => check(combined, fixture(combined, { synthetic: false })),
    MaintenanceFailure,
  );
  const [cups, diff] = pilotReferences;
  const ford = {
    ...vehicle,
    make: cups.make,
    model: cups.model,
    year: cups.yearFrom,
    variant: cups.variant,
  };
  check(diff.text, diff, ford);
  assert.throws(
    () => check("Change differential oil every 1000 miles.", diff, ford),
    MaintenanceFailure,
  );
  assert.throws(
    () => check(cups.text, { ...cups, page: 15 }, ford),
    MaintenanceFailure,
  );
  assert.throws(
    () => check(cups.text, cups, { ...ford, market: "Canada" }),
    MaintenanceFailure,
  );
});
test("legacy guidance is masked on read and in reports without rewriting data", async () => {
  const c: Case = { ...vehicle };
  const [r] = await loadReferences();
  const answer = {
    state: "answered",
    text: r.text,
    citations: [],
    references: [{ ...r, excerpt: r.text }],
  };
  captureMaintenance(c, [], answer);
  const current = buildBuyerReport(c, []);
  assert.ok(current.maintenance);
  assert.match(
    current.items.find((i) => i.references.length)!.detail,
    /synthetic/i,
  );
  const m = c.buyerReport!.maintenance!;
  delete m.maintenanceVersion;
  m.text = "Replace timing belt every 10000 km.";
  const original = structuredClone(c);
  assert.equal(buildBuyerReport(c, []).maintenance, null);
  assert.doesNotMatch(JSON.stringify(buildBuyerReport(c, [])), /timing belt/);
  assert.equal(
    visibleAnswer(c, { ...answer, text: m.text }).state,
    "grounding_failed",
  );
  assert.equal(
    visibleAnswer(
      { ...c, variant: "Diesel" },
      { ...answer, maintenanceVersion },
    ).state,
    "grounding_failed",
  );
  assert.throws(
    () => captureMaintenance(c, [], { ...answer, text: m.text }),
    MaintenanceFailure,
  );
  assert.deepEqual(c, original);
});

async function mocked(text: string) {
  const [ref] = await loadReferences();
  let turn = 0;
  return runAnswer(vehicle, "Engine oil interval?", {
    mode: "live",
    blockers: () => [],
    evidence: async () => ({ documents: [], findings: [] }),
    parts: async () => ({}),
    search: (c, q) =>
      retrieve(c, q, {
        mode: "demo",
        blockers: () => [],
        fixtures: loadReferences,
        variants: async () => [],
        embed: async () => [],
        aggregate: async () => [],
      }),
    complete: async () => ({
      candidates: [
        {
          content: {
            role: "model",
            parts:
              turn++ === 0
                ? ["get_case_evidence", "search_maintenance_reference"].map(
                    (name) => ({
                      functionCall: { name, args: { caseId: vehicle.id } },
                    }),
                  )
                : [
                    {
                      text: JSON.stringify({
                        text,
                        citations: [],
                        references: [
                          { passageId: ref.passageId, excerpt: ref.text },
                        ],
                      }),
                    },
                  ],
          },
        },
      ],
    }),
  });
}
test("mocked generation suppresses injected instructions and retains safe diagnostics", async () => {
  const result = await mocked(
    "Inspect timing belt every 10,000 km or 12 months.",
  );
  assert.equal(result.state, "grounding_failed");
  assert.equal(result.trace.groundingFailure, "schedule_mismatch");
  assert.deepEqual(result.trace.rejectedPassageIds, ["cp-swift-petrol-1:0"]);
  assert.deepEqual(result.references, []);
  assert.doesNotMatch(JSON.stringify(result), /timing belt/i);
  const injected = await mocked(
    combined + " Buy a new transmission immediately.",
  );
  assert.equal(injected.state, "grounding_failed");
});
test("a supported paraphrase displays source conditions, survives save and report validation", async () => {
  const result = await mocked("Check motor oil every 10000 km or 1 year.");
  assert.equal(result.state, "answered");
  assert.match(result.text, /synthetic/i);
  assert.match(result.text, /12 months, whichever comes first/);
  assert.equal(visibleAnswer(vehicle, result).state, "answered");
  const c: Case = { ...vehicle };
  captureMaintenance(c, [], result);
  assert.match(
    buildBuyerReport(c, []).items.find((i) => i.references.length)!.detail,
    /12 months/,
  );
});

test("complete first instruction and spaced thousands pass, clipped qualifications do not", async () => {
  const [ref] = await loadReferences();
  const text = "Inspect engine oil every 10 000 km or 12 months.";
  check(text, ref, vehicle, ref.text.split(". ")[0] + ".");
  assert.throws(
    () => check(text, ref, vehicle, ref.text.split(", whichever")[0]),
    MaintenanceFailure,
  );
});
test("heading and row metadata cannot silently disagree with a parsed rule", () => {
  for (const fields of [
    { section: "Severe conditions only" },
    { serviceItem: "fuel filter" },
    { intervalKm: 4000 },
    { intervalMonths: 3 },
  ]) {
    assert.throws(
      () => check(combined, fixture(combined, fields)),
      MaintenanceFailure,
    );
  }
  assert.throws(
    () =>
      check(
        "Adjust drive belt once at 3 months.",
        fixture("Adjust drive belt initially at 3 months."),
      ),
    MaintenanceFailure,
  );
});
test("uncited free-form advice and unrelated demo schedules are suppressed", async () => {
  assert.throws(
    () =>
      validateGrounding(
        {
          text: "A new timing belt is essential tomorrow.",
          citations: [],
          references: [],
        },
        vehicle,
        [],
        [],
        false,
      ),
    MaintenanceFailure,
  );
  const result = await runAnswer(
    vehicle,
    "When should I replace the timing belt?",
    {
      mode: "demo",
      blockers: () => [],
      evidence: async () => ({ documents: [], findings: [] }),
      parts: async () => ({}),
      search: (c, q) =>
        retrieve(c, q, {
          mode: "demo",
          blockers: () => [],
          fixtures: loadReferences,
          variants: async () => [],
          embed: async () => [],
          aggregate: async () => [],
        }),
      complete: async () => assert.fail("demo must not call Gemini"),
    },
  );
  assert.equal(result.state, "insufficient_evidence");
  assert.deepEqual(result.references, []);
  assert.doesNotMatch(result.text, /\d+\s*km/);
});
test("an unqualified alternative cannot establish which limit triggers first", () => {
  assert.throws(
    () =>
      check(
        combined,
        fixture("Inspect engine oil every 10,000 km or 12 months."),
      ),
    MaintenanceFailure,
  );
});
test("conflicting passage IDs and altered catalog provenance fail closed", async () => {
  const [r] = await loadReferences();
  assert.throws(
    () => check(combined, r, vehicle, r.text, [r, { ...r, variant: "Diesel" }]),
    MaintenanceFailure,
  );
  assert.throws(
    () => check(combined, { ...r, text: combined }),
    MaintenanceFailure,
  );
});

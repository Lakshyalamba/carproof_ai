import { test } from "node:test";
import assert from "node:assert/strict";
import { validateGrounding } from "./reference-citations";
import { loadReferences } from "./retrieval";
import type { Case } from "./domain";
import { pilotReferences, pilotSource } from "../scripts/maintenance-pilot";
const vehicle: Case = {
  id: "grounding-test",
  name: "Synthetic",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
};
const evidence = [
  {
    documentId: "invoice",
    page: 2,
    excerpt: "Synthetic invoice. Odometer: 58,000 km.",
  },
];
test("maintenance intervals cannot borrow an odometer number, even with both citations", async () => {
  const [ref] = await loadReferences();
  for (const text of [
    "Replace engine oil every 58,000 km.",
    "The invoice shows 58,000 km; replace engine oil every 58,000 km.",
    "The invoice recommends replacing engine oil at a 58,000 km interval.",
    "Change oil every 58,000 kilometres.",
  ]) {
    assert.throws(
      () =>
        validateGrounding(
          {
            text,
            citations: evidence,
            references: [{ passageId: ref.passageId, excerpt: ref.text }],
          },
          vehicle,
          [ref],
          evidence,
          true,
        ),
      /unsupported/,
    );
  }
});
test("vehicle mileage cannot borrow a maintenance interval", async () => {
  const [ref] = await loadReferences();
  for (const text of [
    "The odometer shows 10,000 km.",
    "This vehicle has 10,000 km.",
    "10,000 km.",
  ])
    assert.throws(
      () =>
        validateGrounding(
          {
            text,
            citations: evidence,
            references: [{ passageId: ref.passageId, excerpt: ref.text }],
          },
          vehicle,
          [ref],
          evidence,
          true,
        ),
      /unsupported/,
    );
});
test("pilot mileage needs the Ford passage, even when an odometer uses miles", () => {
  const [passage] = pilotReferences;
  const pilotCase = {
    ...vehicle,
    make: pilotSource.make,
    model: pilotSource.model,
    year: pilotSource.yearFrom,
    variant: pilotSource.variant,
  };
  const citations = [{ ...evidence[0], excerpt: "Odometer: 58,000 miles." }];
  const references = [{ passageId: passage.passageId, excerpt: passage.text }];
  const validate = (text: string) =>
    validateGrounding(
      { text, citations, references },
      pilotCase,
      pilotReferences,
      citations,
      true,
    );

  const [citation] = validate(
    "The odometer shows 58,000 mi. Give the bearing grease cups one turn every 100 miles.",
  );
  assert.equal(citation.synthetic, false);
  assert.equal(citation.sourceUrl, pilotSource.sourceUrl);
  assert.equal(citation.page, 51);

  for (const text of [
    "Turn the bearing grease cups every 58,000 miles.",
    "The invoice shows 58,000 miles; turn the grease cups every 58,000 mi.",
    "Turn the bearing grease cups at 58,000-mile intervals.",
    "Turn the bearing grease cups every 100 km.",
    "The odometer shows 100 miles.",
  ])
    assert.throws(() => validate(text), /unsupported interval or reading/);
});
test("applicable Petrol and Diesel intervals and separately attributed odometer readings pass", async () => {
  const refs = await loadReferences();
  for (const variant of ["Petrol", "Diesel"]) {
    const ref = refs.find((r) => r.variant === variant)!;
    const interval =
      variant === "Petrol" ? "10,000 km or 12 months" : "7,000 km or 6 months";
    assert.doesNotThrow(() =>
      validateGrounding(
        {
          text: `The invoice shows 58,000 km. Inspect engine oil every ${interval}.`,
          citations: evidence,
          references: [{ passageId: ref.passageId, excerpt: ref.text }],
        },
        { ...vehicle, variant },
        [ref],
        evidence,
        true,
      ),
    );
  }
  assert.doesNotThrow(() =>
    validateGrounding(
      {
        text: "The invoice shows 58000 km.",
        citations: evidence,
        references: [],
      },
      vehicle,
      [],
      evidence,
      false,
    ),
  );
});
test("uncited maintenance numbers and non-applicable variants remain rejected", async () => {
  const refs = await loadReferences();
  const petrol = refs.find((r) => r.variant === "Petrol")!,
    diesel = refs.find((r) => r.variant === "Diesel")!;
  assert.throws(
    () =>
      validateGrounding(
        {
          text: "Replace oil every 10,000 km.",
          citations: [],
          references: [{ passageId: petrol.passageId, excerpt: "Synthetic" }],
        },
        vehicle,
        [petrol],
        [],
        true,
      ),
    /unsupported|Invalid/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          text: "Replace oil every 7,000 km.",
          citations: [],
          references: [{ passageId: diesel.passageId, excerpt: diesel.text }],
        },
        vehicle,
        [diesel],
        [],
        true,
      ),
    /Invalid maintenance/,
  );
});

test("the agent grounding boundary cannot revive a reading from a rejected fact's excerpt", () => {
  const [citation] = evidence;
  const document = {
    id: citation.documentId,
    caseId: vehicle.id,
    name: "invoice.pdf",
    kind: "service",
    status: "review",
    file: "synthetic",
    facts: [
      {
        ...citation,
        date: "2025-06-14",
        identity: "MH02AB1234",
        km: null as number | null,
        items: [],
        notes: [],
      },
    ],
  };
  const validate = () =>
    validateGrounding(
      {
        text: "The odometer shows 58 000 km.",
        citations: evidence,
        references: [],
      },
      vehicle,
      [],
      evidence,
      false,
      [document],
    );
  assert.throws(validate, /unsupported interval or reading/);
  document.facts[0].km = 58000;
  assert.doesNotThrow(validate);
  assert.throws(
    () =>
      validateGrounding(
        {
          text: "The odometer reads 58,000.",
          citations: evidence,
          references: [],
        },
        vehicle,
        [],
        evidence,
        false,
        [document],
      ),
    /unsupported interval or reading/,
  );
});

test("normalized separators preserve numeric attribution without accepting a neighboring quantity", () => {
  const gap = " ".repeat(4000);
  const validate = (text: string) =>
    validateGrounding(
      { text, citations: evidence, references: [] },
      vehicle,
      [],
      evidence,
      false,
    );
  assert.doesNotThrow(() =>
    validate(`The odometer shows 58\u202f000${gap}-${gap}km.`),
  );
  assert.throws(
    () => validate(`The odometer shows 42\u202f000${gap}-${gap}km.`),
    /unsupported interval or reading/,
  );
});

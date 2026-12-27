import assert from "node:assert/strict";
import { test } from "node:test";
import { findings, type Doc, type Fact } from "./domain";
import {
  citedMileage,
  reviewLegacyMileage,
  validateExtractedMileage,
} from "./mileage";

const fact: Fact = {
  km: 42000,
  date: "2026-11-20",
  identity: "MH02AB1234",
  items: [],
  notes: [],
  page: 1,
  excerpt: "Odometer: 42000 km",
};

test("labeled mileage supports plain, comma and spaced integers with explicit units", () => {
  for (const excerpt of [
    "Odometer: 42000 km",
    "Mileage: 42,000 kilometres",
    "Odometer (km): 42,000",
    "Kilometer reading: 42000",
    "Kilometer reading: 42 000 km",
    "KM reading: 42\u202f000 kilometers",
  ]) {
    const validated = validateExtractedMileage(
      { ...fact, excerpt },
      "source-text",
    );
    assert.equal(validated.km, 42000);
    assert.equal(validated.mileageProvenance, "source-text");
  }
  assert.equal(citedMileage("Odometer: 100 miles", null), 161);
  assert.equal(citedMileage("Odometer: 100 km", null), 100);
  assert.equal(
    validateExtractedMileage(
      { ...fact, km: 100, excerpt: "Odometer: 100 mi" },
      "source-text",
    ).km,
    null,
  );
});

test("invoice identifiers, amounts, maintenance intervals and unreadable fields cannot support mileage", () => {
  for (const excerpt of [
    "Invoice ID: 42000",
    "Price: ₹42,000",
    "Replace oil every 42,000 km.",
    "Odometer: [unreadable]. Invoice 42000",
    "Odometer: 42██ km",
    "Odometer:",
    "Odometer: 42000",
    "Odometer: 42000 km or 58000 km",
    "Odometer: 42000 km, 58000 km",
    "Odometer: 42000 km since last service",
    "Odometer (mi): 42000 km",
    "Mileage interval: 42000 km",
    "Next service mileage: 42000 km",
    "Odometer: 142000 km",
  ]) {
    const validated = validateExtractedMileage(
      { ...fact, excerpt },
      "source-text",
    );
    assert.equal(validated.km, null, excerpt);
    assert.equal(validated.excerpt, excerpt);
    assert.match(
      validated.reviewReasons!.join(" "),
      /unsupported or ambiguous/,
    );
  }
});

test("multiple readings require distinct dated events and a citation containing the correct field", () => {
  const ambiguous = "Odometer: 58000 km. Odometer: 42000 km.";
  assert.equal(citedMileage(ambiguous, fact.date), null);
  assert.equal(citedMileage(fact.excerpt, fact.date, ambiguous), null);
  const history =
    "Service 2025-06-14 Odometer: 58000 km. Service 2026-11-20 Odometer: 42000 km.";
  assert.equal(citedMileage(history, fact.date), 42000);
  assert.equal(citedMileage("Odometer: 58000 km", fact.date, history), null);
  assert.equal(citedMileage(fact.excerpt, fact.date, history), 42000);
  assert.equal(citedMileage("42000 km", fact.date, history), null);
});

test("read-time review masks pre-validation live mileage without changing persisted evidence", () => {
  const stored: Doc = {
    id: "listing",
    caseId: "c",
    name: "listing.pdf",
    kind: "listing",
    status: "ready",
    facts: [{ ...fact, km: 58000, corrected: true }],
    file: "original",
  };
  const safe = reviewLegacyMileage(stored);
  assert.equal(safe.status, "review");
  assert.equal(safe.facts[0].km, null);
  assert.equal(safe.facts[0].excerpt, fact.excerpt);
  assert.equal(stored.facts[0].km, 58000);
  assert.equal(
    reviewLegacyMileage({
      ...stored,
      facts: [{ ...fact, corrected: true, mileageProvenance: "buyer" }],
    }).facts[0].km,
    42000,
  );
  const older = {
    ...stored,
    id: "older",
    facts: [{ ...fact, date: "2025-06-14", km: 50000 }],
  };
  assert.ok(
    !findings([older, safe]).some((finding) => finding.severity === "alert"),
  );
});

test("one total field cannot contain competing readings, approximate values or uncertainty markers", () => {
  for (const text of [
    "Odometer: 58,000 km (or 42,000 km)",
    "Odometer: 58,000 or 42,000 km",
    "Mileage: 58,000 / 42,000 km",
    "Odometer: 58,000 km?",
    "Odometer: 42,000–58,000 km",
    "Estimated mileage: 58,000 km",
    "Mileage: 58,000 km, possibly 42,000 km",
    "Mileage: about 58,000 km",
    "Mileage: 58,000 km ± 500 km",
    "Odometer: 58,000 km\n[alternate 42,000 km]",
    "Odometer: 58,000 km (not the actual reading)",
    "Service 2025-06-14\nOdometer: 58,000 km\nMileage: 42,000 km",
  ])
    assert.equal(citedMileage(text, "2025-06-14"), null, text);
});

test("non-total distance labels do not become total odometer readings", () => {
  for (const label of [
    "Trip odometer",
    "TRIP - ODOMETER",
    "Trip (A) / Vehicle Total Odometer",
    "Trip meter",
    "Trip A",
    "Trip B",
    "Journey distance",
    "Journey distance – mileage",
    "Distance travelled during trip",
    "Distance since last service",
    "Mileage since last service",
    "Remaining service mileage",
    "Replace engine oil every",
    "Service interval mileage",
    "Remaining driving range",
    "Fuel range",
    "Mileage allowance",
    "Warranty mileage",
    "Warranty mileage limit",
  ]) {
    const text = `${label}: 58,000 km`;
    assert.equal(citedMileage(text, null), null, text);
  }
});

test("mixed evidence and equivalent representations preserve supported total readings", () => {
  for (const text of [
    "Odometer: 58,000 km; Trip A: 120 km",
    "Odometer: 58,000 km and Trip B: 120 km",
    "Odometer: 58,000 km\nTrip Odometer: 120 km",
    "Odometer: 58,000 km; Replace oil every 10,000 km",
    "Odometer: 58,000 km; Mileage allowance: 60,000 km",
    "Invoice number 123456; Odometer: 58,000 km",
    "Odometer: 58,000 km (58 000 km)",
    "Odometer: 58,000 km\nMileage: 58000 km",
  ])
    assert.equal(citedMileage(text, null), 58000, text);
  assert.equal(citedMileage("Odometer: 100 miles (161 km)", null), 161);
  assert.equal(citedMileage("Odometer: 100 miles (160 km)", null), null);
});

test("event association, malformed quantities and rates cannot be used as mileage", () => {
  const source =
    "Service 2025-06-14 Odometer: 58,000 km\nService 2026-11-20 Odometer: 50,000 km";
  assert.equal(
    citedMileage("Odometer: 50,000 km", "2026-11-20", source),
    50000,
  );
  assert.equal(citedMileage("Odometer: 58,000 km", "2026-11-20", source), null);
  assert.equal(
    citedMileage("Service 2025-06-14 Odometer: 58,000 km", "2026-11-20"),
    null,
  );
  for (const text of [
    "Not actual odometer: 58,000 km",
    "Odometer: 58,000 km/h",
    "Odometer: 58,000 miles per hour",
    "Odometer: 5,80000 km",
    "Odometer: 99999999999999999999999999 km",
    "Odometer: 2,000,001 km",
  ])
    assert.equal(citedMileage(text, null), null, text);
});

test("additional adversarial probes reject coupled qualifiers and preserve adjacent valid fields", () => {
  for (const text of [
    "Odometer: 58,000 km\nCorrection: 42,000 km",
    "Next service 2026-11-20 | Odometer: 58,000 km",
    "Mileage: 58,000 km (buyer reports 42,000 km)",
    "Odometer (km): 58,000mph",
    "Odometer (km): 58,000 mph",
    "Trip / confirmed odometer: 58,000 km",
    "Odometer: 58,000 km / 42,000 km / 58,000 km",
  ])
    assert.equal(citedMileage(text, "2026-11-20"), null, text);
  assert.equal(
    citedMileage(
      "Odometer: 58,000 km (displayed at intake); Warranty mileage limit: 100,000 km",
      null,
    ),
    58000,
  );
  assert.equal(
    citedMileage("Odometer: 125 miles; Trip odometer: 25 miles", null),
    201,
  );
  assert.equal(
    citedMileage("Invoice no. 58000; Odometer: 158000 km", null),
    158000,
  );
  assert.equal(citedMileage("Odometer (km): 58 000; oil 0W-20", null), 58000);
});

test("long whitespace and numeric notes retain conservative odometer attribution", () => {
  const gap = " ".repeat(16000);
  const date = "2025-06-14";
  for (const [source, expected] of [
    [`Service date :${gap}${date} Odometer: 58000 km`, 58000],
    [`Odometer: 58000 km ${gap}or :${gap}42000 km`, null],
    [`Odometer: 58000 km (alternative: ${gap}42 000 km)`, null],
    [
      `Odometer: 58000 km (note: ${"1, ".repeat(3000)}internal identifiers)`,
      58000,
    ],
  ] as const) {
    assert.equal(citedMileage(source, date), expected);
  }
});

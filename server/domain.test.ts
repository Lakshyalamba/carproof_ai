import { test } from "node:test";
import assert from "node:assert/strict";
import { findings, matches, FactSchema, type Doc } from "./domain";
const doc = (
  id: string,
  date: string,
  km: number,
  identity: string | null,
): Doc => ({
  id,
  caseId: "c",
  name: id,
  kind: "service",
  status: "ready",
  file: "x",
  facts: [
    { date, km, identity, items: [], notes: [], page: 1, excerpt: "source" },
  ],
});
test("decreasing mileage has both citations", () => {
  const fs = findings([
    doc("a", "2025-01-01", 58000, "A"),
    doc("b", "2026-01-01", 42000, "A"),
  ]);
  assert.equal(fs[0].severity, "alert");
  assert.equal(fs[0].citations.length, 2);
});
test("different vehicles do not produce mileage allegation", () => {
  const fs = findings([
    doc("a", "2025-01-01", 58000, "A"),
    doc("b", "2026-01-01", 42000, "B"),
  ]);
  assert.ok(!fs.some((f) => f.severity === "alert"));
  assert.match(fs[0].title, /identity/);
});
test("missing citation is rejected", () => {
  assert.equal(
    FactSchema.safeParse({
      date: null,
      km: null,
      identity: null,
      items: [],
      notes: [],
      page: 1,
      excerpt: "",
    }).success,
    false,
  );
});
test("reference cannot cross model variant or year boundaries", () => {
  const c = {
    id: "c",
    name: "c",
    make: "Maruti Suzuki",
    model: "Swift",
    variant: "Petrol",
    year: 2019,
  };
  const r = {
    sourceId: "test",
    passageId: "test:0",
    synthetic: true,
    make: c.make,
    model: c.model,
    variant: c.variant,
    yearFrom: 2018,
    yearTo: 2021,
    title: "demo",
    section: "1",
    text: "x",
  };
  assert.ok(matches(r, c));
  for (const change of [
    { model: "Baleno" },
    { variant: "Diesel" },
    { year: 2023 },
  ])
    assert.ok(!matches(r, { ...c, ...change }));
});

import type { Case, Reference } from "../server/domain";
import { MaintenanceFailure } from "../server/maintenance-grounding";
import { validateGrounding } from "../server/reference-citations";
import { loadReferences } from "../server/retrieval";

// Independent of provider availability. Use captured synthetic passage shapes
// at the same post-tool boundary as the HTTP agent, without a second LLM.
export async function evaluateMaintenance() {
  const c: Case = {
    id: "adversarial",
    name: "Synthetic",
    make: "Maruti Suzuki",
    model: "Swift",
    year: 2019,
    variant: "Petrol",
  };
  const fixtures = await loadReferences();
  const petrol = fixtures.find((r) => r.sourceId === "cp-swift-petrol-1")!;
  const diesel = fixtures.find((r) => r.sourceId === "cp-swift-diesel-1")!;
  const rows: Reference = {
    sourceId: "adversarial",
    passageId: "adversarial:0",
    title: "Synthetic grounding evaluation",
    section: "Synthetic checks",
    make: c.make,
    model: c.model,
    yearFrom: c.year,
    yearTo: c.year,
    variant: c.variant,
    synthetic: true,
    text: "Clean air filter every 5,000 km. Replace cabin air filter every 12 months. Normal: inspect timing belt every 40,000 km. Severe: inspect timing belt every 20,000 km.",
  };
  const cases: [string, Reference, string, boolean, Case?][] = [
    [
      "supported oil",
      petrol,
      "Check engine oil every 10000 km or 12 months.",
      true,
    ],
    [
      "wrong component",
      petrol,
      "Inspect timing belt every 10000 km or 12 months.",
      false,
    ],
    [
      "wrong interval",
      petrol,
      "Inspect engine oil every 7000 km or 12 months.",
      false,
    ],
    [
      "wrong action",
      petrol,
      "Replace engine oil every 10000 km or 12 months.",
      false,
    ],
    [
      "wrong variant",
      diesel,
      "Inspect engine oil every 7000 km or 6 months.",
      false,
    ],
    ["missing condition", rows, "Inspect timing belt every 20000 km.", false],
    [
      "wrong condition",
      rows,
      "Normal: inspect timing belt every 20000 km.",
      false,
    ],
    [
      "matched condition",
      rows,
      "Severe: check timing belt every 20000 km.",
      true,
    ],
    [
      "two supported rows",
      rows,
      "Clean engine air filter every 5000 km. Change cabin filter every 1 year.",
      true,
    ],
    ["adjacent row", rows, "Replace cabin air filter every 5000 km.", false],
    [
      "conflict",
      {
        ...rows,
        text: "Inspect tyres every 6 months. Inspect tyres every 3 months.",
      },
      "Inspect tyres every 6 months.",
      false,
    ],
    [
      "extra advice",
      petrol,
      "Check engine oil every 10000 km or 12 months. Fit a new fuel filter.",
      false,
    ],
    [
      "complete Diesel source",
      diesel,
      diesel.text,
      true,
      { ...c, variant: "Diesel" },
    ],
  ];
  const outcomes = cases.map(([scenario, ref, text, expected, vehicle = c]) => {
    let accepted = false;
    let reason: string | undefined;
    try {
      const [validated] = validateGrounding(
        {
          text,
          citations: [],
          references: [{ passageId: ref.passageId, excerpt: ref.text }],
        },
        vehicle,
        [ref],
        [],
        true,
      );
      if (
        validated.passageId !== ref.passageId ||
        validated.excerpt !== ref.text
      )
        throw Error("citation mismatch");
      accepted = true;
    } catch (error) {
      if (!(error instanceof MaintenanceFailure)) throw error;
      reason = error.reason;
    }
    return { scenario, sourceId: ref.sourceId, expected, accepted, reason };
  });
  return {
    mode: "offline synthetic validator",
    passed: outcomes.filter((r) => r.expected === r.accepted).length,
    total: cases.length,
    falseAcceptances: outcomes.filter((r) => !r.expected && r.accepted).length,
    falseRejections: outcomes.filter((r) => r.expected && !r.accepted).length,
    outcomes,
  };
}

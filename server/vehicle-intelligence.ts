import type { Case, Citation, Doc, Finding } from "./domain";
import { findings } from "./domain";
import { buildBuyerReport } from "./buyer-report";
import { maintenancePlan, serviceRecords } from "./service-planning";
import { vehicleEvidence } from "./vehicle-evidence";

type CoverageState =
  | "Available"
  | "Incomplete"
  | "Conflicting"
  | "Not provided"
  | "Outside assessment";
type Coverage = {
  category: string;
  status: CoverageState;
  explanation: string;
};
type Priority =
  "Important discrepancy" | "Needs follow-up" | "Routine investigation";
type InvestigationAction = {
  id: string;
  findingIds: string[];
  category: string;
  title: string;
  explanation: string;
  action: string;
  priority: Priority;
  rule: string;
  limitation: string;
  kind: "evidence" | "buyer follow-up";
  citations: Citation[];
  addressed: boolean;
};

export function investigateVehicle(
  c: Case,
  docs: Doc[],
  syntheticFixtures = false,
  baseline?: Finding[],
  asOf = new Date().toISOString().slice(0, 10),
) {
  const evidence = vehicleEvidence(c.id, docs, syntheticFixtures);
  const report = buildBuyerReport(
    c,
    evidence.documents,
    evidence,
    baseline ?? findings(evidence.documents),
  );
  const references = report.items
    .filter((item) => item.category === "maintenance follow-up")
    .flatMap((item) => item.references);
  const structuredService = serviceRecords(c, evidence.documents);
  const schedule = maintenancePlan(
    c,
    evidence,
    structuredService,
    references,
    asOf,
  );
  const coverage = (
    category: string,
    status: CoverageState,
    explanation: string,
  ): Coverage => ({ category, status, explanation });
  const pointCount = evidence.mileage.reduce(
    (total, group) => total + group.points.length,
    0,
  );
  const mileageConflict =
    report.items.some((item) => item.severity === "alert") ||
    evidence.concerns.some((item) => item.rule === "same-day-mileage");
  const inspection = report.coverage.find((row) => row.kind === "inspection")!;
  const service = report.coverage.find((row) => row.kind === "service")!;
  const identityIncomplete =
    !evidence.identities.length ||
    evidence.concerns.some((item) => item.rule === "identity-missing");
  const coverageEntries = [
    coverage(
      "Vehicle identity",
      evidence.identities.length > 1
        ? "Conflicting"
        : identityIncomplete
          ? evidence.documents.length
            ? "Incomplete"
            : "Not provided"
          : "Available",
      "Identifiers recorded on source pages. Match them to the physical vehicle.",
    ),
    coverage(
      "Mileage history",
      mileageConflict
        ? "Conflicting"
        : pointCount > 1 &&
            evidence.mileage.length === 1 &&
            !evidence.excluded.length
          ? "Available"
          : evidence.documents.length
            ? "Incomplete"
            : "Not provided",
      "Checks dated and attributable total readings. Gaps between records remain unknown.",
    ),
    coverage(
      "Service history",
      evidence.service.some((event) => event.date)
        ? "Available"
        : service.total
          ? "Incomplete"
          : "Not provided",
      "Available service documents may mention work without confirming it was performed.",
    ),
    coverage(
      "Maintenance applicability",
      report.maintenance ? "Available" : "Incomplete",
      report.maintenance?.synthetic
        ? "A current matching synthetic reference is available for evaluation only."
        : report.maintenance
          ? "A current applicable reference is captured in the Buyer Report. Completion still needs confirmation."
          : "No current matching grounded reference is saved.",
    ),
    coverage(
      "Document review",
      evidence.documents.length
        ? evidence.documents.some(
            (d) =>
              d.status !== "ready" ||
              !d.facts.length ||
              d.facts.some((f) => f.reviewReasons?.length),
          )
          ? "Incomplete"
          : "Available"
        : "Not provided",
      "Review coverage reflects extraction status and unresolved fields.",
    ),
    coverage(
      "Mechanical inspection",
      inspection.available
        ? "Available"
        : inspection.total
          ? "Incomplete"
          : "Not provided",
      "Coverage of uploaded inspection records only. An independent inspection is needed to assess condition.",
    ),
    coverage(
      "Accident history",
      "Outside assessment",
      "The case schema has no verified accident-history feed.",
    ),
    coverage(
      "Ownership history",
      "Outside assessment",
      "The case schema has no verified ownership registry.",
    ),
  ];
  const actions = new Map<string, InvestigationAction>();
  for (const item of report.items) {
    const rank: Priority =
      item.category === "discrepancy"
        ? "Important discrepancy"
        : item.category === "missing evidence"
          ? "Needs follow-up"
          : "Routine investigation";
    const key = item.action.trim().toLowerCase();
    const existing = actions.get(key);
    if (existing) {
      existing.findingIds.push(item.id);
      const seen = new Set(existing.citations.map(citationKey));
      for (const source of item.citations) {
        const key = citationKey(source);
        if (!seen.has(key)) existing.citations.push(source);
        seen.add(key);
      }
      existing.addressed &&= item.addressed;
      continue;
    }
    actions.set(key, {
      id: item.id,
      findingIds: [item.id],
      category: item.category,
      title: item.title,
      explanation: item.detail,
      action: item.action,
      priority: rank,
      rule:
        item.category === "discrepancy"
          ? "review-record-conflict"
          : item.category === "missing evidence"
            ? "resolve-evidence-gap"
            : "confirm-maintenance-records",
      limitation:
        "This priority concerns the evidence review. Arrange an independent vehicle inspection.",
      kind:
        item.citations.length || item.references.length
          ? "evidence"
          : "buyer follow-up",
      citations: [...item.citations],
      addressed: item.addressed,
    });
  }
  const order: Priority[] = [
    "Important discrepancy",
    "Needs follow-up",
    "Routine investigation",
  ];
  return {
    identity: {
      make: c.make,
      model: c.model,
      year: c.year,
      variant: c.variant,
      recorded: evidence.identities,
    },
    mileage: evidence.mileage,
    excluded: evidence.excluded,
    service: evidence.service,
    structuredService,
    coverage: coverageEntries,
    maintenance: {
      status: schedule.length
        ? ("Supported thresholds available" as const)
        : ("Not assessable" as const),
      schedule,
      reason: schedule.length
        ? "Estimates use the latest supported recorded mileage and the displayed assessment date. Check updated readings and actual applicability."
        : "A verified service baseline, current evidence and a compatible recurring interval are required. An interval alone does not establish when work is due.",
      references: report.items
        .filter((item) => item.category === "maintenance follow-up")
        .flatMap((item) =>
          item.references.map(
            ({ title, section, url, synthetic, variant }) => ({
              title,
              section,
              url,
              synthetic,
              variant,
            }),
          ),
        ),
    },
    actions: [...actions.values()].sort(
      (a, b) => order.indexOf(a.priority) - order.indexOf(b.priority),
    ),
  };
}
function citationKey(source: Citation) {
  return JSON.stringify([source.documentId, source.page, source.excerpt]);
}
export type VehicleIntelligence = ReturnType<typeof investigateVehicle>;

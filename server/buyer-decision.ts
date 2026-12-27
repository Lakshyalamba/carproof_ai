import { z } from "zod";
import type { Case, Citation, Doc } from "./domain";
import { findings } from "./domain";
import { requireOwnedCase } from "./buyer-report";
import { investigateVehicle } from "./vehicle-intelligence";
import { summarizePurchase } from "./purchase-plan";
import { component } from "./maintenance-rules";
import { vehicleEvidence } from "./vehicle-evidence";

export const ComparisonIds = z
  .array(z.string().min(1).max(128))
  .min(2)
  .max(3)
  .refine((ids) => new Set(ids).size === ids.length, "Select distinct cases");

export function compareOwnedCases(
  ids: string[],
  cases: Case[],
  docs: Doc[],
  owner: string,
  demo = false,
) {
  const selected = ComparisonIds.parse(ids).map((id) =>
    requireOwnedCase(cases, id, owner),
  );
  return selected.map((c) => {
    const records = docs.filter((d) => d.caseId === c.id);
    const data = investigateVehicle(c, records, demo);
    const [group] = data.mileage;
    const last = group?.points.at(-1);
    const latestMileage =
      data.mileage.length === 1 &&
      data.identity.recorded.length === 1 &&
      data.coverage.find((row) => row.category === "Vehicle identity")
        ?.status === "Available" &&
      last &&
      group.points.filter((point) => point.date === last.date).length === 1
        ? { date: last.date, km: last.km }
        : null;
    return {
      id: c.id,
      name: c.name,
      make: c.make,
      model: c.model,
      year: c.year,
      variant: c.variant,
      identityState: data.coverage.find(
        (row) => row.category === "Vehicle identity",
      )?.status,
      latestMileage,
      coverage: data.coverage,
      maintenance: data.maintenance.status,
      documentCount: records.length,
      documentedServiceCount: data.structuredService.filter(
        (r) =>
          r.status === "documented-completed" ||
          r.status === "documented-inspection",
      ).length,
      concerns: data.actions
        .filter((a) => a.priority === "Important discrepancy" && !a.addressed)
        .map((a) => a.title),
      purchase: summarizePurchase(c.purchasePlan),
    };
  });
}

export function investigationExport(
  c: Case,
  docs: Doc[],
  demo: boolean,
  now = new Date(),
) {
  const scoped = docs.filter((d) => d.caseId === c.id);
  const labels = new Map(
    [...scoped]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((doc, i) => [doc.id, `Document ${i + 1}`]),
  );
  const source = (citation: Citation) => ({
    label: labels.get(citation.documentId),
    page: citation.page,
  });
  const evidence = vehicleEvidence(c.id, scoped, demo);
  const supported = new Set(
    evidence.mileage.flatMap((group) =>
      group.points.flatMap((point) =>
        point.evidence.map((citation) =>
          JSON.stringify([
            citation.documentId,
            citation.page,
            citation.excerpt,
            point.date,
            point.km,
            group.identity,
          ]),
        ),
      ),
    ),
  );
  const baseline = findings(
    scoped.map((doc) => ({
      ...doc,
      facts: doc.facts.map((fact) =>
        supported.has(
          JSON.stringify([
            doc.id,
            fact.page,
            fact.excerpt,
            fact.date,
            fact.km,
            fact.identity,
          ]),
        )
          ? fact
          : { ...fact, km: null },
      ),
    })),
  );
  const data = investigateVehicle(
    c,
    scoped,
    demo,
    baseline,
    now.toISOString().slice(0, 10),
  );
  return {
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    vehicle: { make: c.make, model: c.model, year: c.year, variant: c.variant },
    findings: [
      ...baseline,
      ...evidence.concerns
        .filter((item) => item.rule === "same-day-mileage")
        .map((item) => ({
          ...item,
          severity: "review",
        })),
    ].map((item) => ({
      title: item.title,
      severity: item.severity,
      sources: item.citations.map(source),
    })),
    mileage: data.mileage.map((group, index) => ({
      group: index + 1,
      observations: group.points.map((point) => ({
        km: point.km,
        date: point.date,
        sources: point.evidence.map((e) => ({
          ...source(e),
          provenance: e.provenance,
        })),
      })),
    })),
    service: data.structuredService.map((r) => ({
      component: component(r.component) ?? null,
      action: r.action,
      status: r.status,
      date: r.date,
      mileageKm: r.mileage,
      provenance: r.provenance,
      review: r.review,
      source: source(r.source),
    })),
    maintenance: {
      status: data.maintenance.status,
      schedule: data.maintenance.schedule.map((row) => ({
        component: row.component,
        action: row.action,
        synthetic: row.synthetic,
        status: row.status,
        distanceInterval: row.distanceInterval,
        intervalMonths: row.intervalMonths,
        whicheverFirst: row.whicheverFirst,
        assessedOn: row.asOf,
        dateThreshold: row.dateThreshold,
        mileageThreshold: row.mileageThreshold,
        reference: {
          title: row.reference.title,
          section: row.reference.section,
        },
        baseline: source(row.baseline),
        mileageSources: row.mileageEvidence.map(source),
      })),
    },
    coverage: data.coverage,
    limitations: [
      "Document-derived evidence only. Arrange an independent inspection.",
      "Open the original pages in CarProof AI. This export omits private planning and raw excerpts.",
    ],
  };
}

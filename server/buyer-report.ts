import {
  applicable,
  maintenanceText,
  maintenanceVersion,
} from "./maintenance-grounding";
import { vehicleEvidence } from "./vehicle-evidence";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ReferenceSchema,
  findings,
  type Case,
  type Doc,
  type Citation,
  type Reference,
} from "./domain";
import { AnswerSchema, validateGrounding } from "./reference-citations";

export type ReportProgress = {
  fingerprint: string;
  addressed: boolean;
  note: string;
  updatedAt: string;
};
export type MaintenanceSnapshot = {
  maintenanceVersion?: number;
  text: string;
  mode: string;
  executionMode: string;
  capturedAt: string;
  evidenceVersion: string;
  citations: Citation[];
  references: (Reference & { excerpt: string })[];
};
export type BuyerReportState = {
  progress: Record<string, ReportProgress>;
  maintenance?: MaintenanceSnapshot;
};
export type ReportItem = {
  id: string;
  fingerprint: string;
  category: "discrepancy" | "missing evidence" | "maintenance follow-up";
  severity: string;
  title: string;
  detail: string;
  action: string;
  citations: Citation[];
  references: (Reference & { excerpt: string; url: string })[];
  addressed: boolean;
  note: string;
  needsReview: boolean;
};
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function evidenceVersion(c: Case, docs: Doc[]) {
  return hash([
    c.make,
    c.model,
    c.year,
    c.variant,
    docs
      .map((d) => ({
        id: d.id,
        name: d.name,
        kind: d.kind,
        status: d.status,
        facts: d.facts.map(({ extractionMethod: _method, ...fact }) => fact),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  ]);
}
export function ownsCase(c: Case, owner: string) {
  return (c.ownerId || "local") === owner;
}
export function requireOwnedCase(cases: Case[], id: string, owner: string) {
  const c = cases.find((c) => c.id === id && ownsCase(c, owner));
  if (!c) throw Object.assign(Error("Case not found"), { status: 404 });
  return c;
}
export function buildBuyerReport(
  c: Case,
  docs: Doc[],
  analysis = vehicleEvidence(c.id, docs),
  rules = findings(docs),
) {
  const version = evidenceVersion(c, docs);
  const items: ReportItem[] = [];
  function add(
    key: string,
    category: ReportItem["category"],
    severity: string,
    title: string,
    detail: string,
    action: string,
    citations: Citation[] = [],
    references: ReportItem["references"] = [],
  ) {
    const id = hash(key).slice(0, 24);
    const fingerprint = hash([
      version,
      key,
      category,
      severity,
      title,
      detail,
      action,
      citations,
      references.map((r) => [r.passageId, r.excerpt]),
    ]);
    const saved = c.buyerReport?.progress[id];
    items.push({
      id,
      fingerprint,
      category,
      severity,
      title,
      detail,
      action,
      citations,
      references,
      addressed: !!saved?.addressed && saved.fingerprint === fingerprint,
      note: saved?.note || "",
      needsReview: !!saved?.addressed && saved.fingerprint !== fingerprint,
    });
  }
  const pageKey = (f: (typeof rules)[number]) =>
    f.title +
    ":" +
    f.citations.map((ct) => `${ct.documentId}:${ct.page}`).join(",");
  const repeatedKeys = new Map<string, number>();
  for (const finding of rules) {
    const key = pageKey(finding);
    repeatedKeys.set(key, (repeatedKeys.get(key) ?? 0) + 1);
  }
  const included = new Set<string>();
  for (const f of rules) {
    const base = pageKey(f);
    const key =
      (repeatedKeys.get(base) ?? 0) > 1
        ? base + ":" + hash([f.detail, f.citations])
        : base;
    if (included.has(key)) continue;
    included.add(key);
    let action =
      f.title === "Service history is missing evidence"
        ? "Please provide dated service invoices or the service book showing the work completed, mileage and vehicle identifier."
        : f.title === "Vehicle identity needs review"
          ? "Match the VIN or registration on every record to the car and its registration certificate. Ask the seller to explain any mismatch."
          : "Compare the flagged fields with the original page. Ask the seller for a clearer record and correct only what you can verify.";
    if (f.severity === "alert") {
      const readings = f.citations.map(
        (ct) =>
          docs
            .find((d) => d.id === ct.documentId)
            ?.facts.find((f) => f.page === ct.page && f.excerpt === ct.excerpt)
            ?.km,
      );
      const newer = docs.find((d) => d.id === f.citations[1]?.documentId)?.kind;
      action = `The older invoice shows ${readings[0]?.toLocaleString("en-US")} km, but the ${newer === "listing" ? "listing" : "newer record"} says ${readings[1]?.toLocaleString("en-US")} km. Can you explain the difference and provide a dated odometer photo or an updated service record?`;
    }
    add(
      key,
      f.severity === "alert" ? "discrepancy" : "missing evidence",
      f.severity,
      f.title,
      f.detail,
      action,
      f.citations,
    );
  }
  const priorIdentityReview = rules.some(
    (f) => f.title === "Vehicle identity needs review",
  );
  for (const concern of analysis.concerns) {
    if (
      concern.rule === "identity-missing" ||
      (concern.rule === "identity-conflict" && priorIdentityReview)
    )
      continue;
    add(
      concern.id,
      concern.rule === "same-day-mileage" ||
        concern.rule === "identity-conflict"
        ? "discrepancy"
        : "missing evidence",
      "review",
      concern.title,
      concern.detail,
      concern.action,
      concern.citations,
    );
  }
  const readable = docs.filter(
    (d) => ["ready", "review"].includes(d.status) && d.facts.length,
  );
  const coverage = ["listing", "service", "inspection"].map((kind) => ({
    kind,
    available: readable.filter((d) => d.kind === kind).length,
    total: docs.filter((d) => d.kind === kind).length,
  }));
  for (const row of coverage.filter(
    (row) => row.kind !== "service" && !row.available,
  ))
    add(
      "coverage:" + row.kind,
      "missing evidence",
      "review",
      `${row.kind === "listing" ? "Listing" : "Inspection"} record is missing`,
      `No extracted ${row.kind} record is available in this case.`,
      row.kind === "inspection"
        ? "Arrange an independent inspection and request a dated report with a VIN or registration and odometer photo."
        : "Ask for a copy of the current listing showing the price, vehicle details, date and stated mileage.",
    );
  const identityUnknown =
    !readable.length || readable.some((d) => d.facts.some((f) => !f.identity));
  if (
    identityUnknown &&
    !rules.some((f) => f.title === "Vehicle identity needs review")
  )
    add(
      "identity",
      "missing evidence",
      "review",
      "Vehicle identity is unconfirmed",
      "One or more available records lack a vehicle identifier.",
      "Request the VIN or registration and match it to the car, registration certificate and every invoice.",
      readable.flatMap((d) =>
        d.facts
          .filter((f) => !f.identity)
          .map((f) => ({ documentId: d.id, page: f.page, excerpt: f.excerpt })),
      ),
    );
  const variantConfirmed =
    !!c.variant.trim() &&
    !/^(unknown|unconfirmed|unspecified|not specified|variant unknown)$/i.test(
      c.variant.trim(),
    );
  if (!variantConfirmed)
    add(
      "variant",
      "missing evidence",
      "review",
      "Vehicle variant is unconfirmed",
      "Variant-specific maintenance guidance needs a confirmed engine or fuel variant.",
      "Ask the seller for the exact engine/fuel variant and a matching registration or manufacturer record. Select that variant in the case before requesting maintenance guidance.",
    );
  for (const d of docs.filter((d) => !["ready", "review"].includes(d.status)))
    add(
      "processing:" + d.id,
      "missing evidence",
      "review",
      `${d.name} has not been reviewed`,
      `Document processing state: ${d.status}.`,
      "Retry a failed document or wait for extraction, then review the original pages before relying on its contents.",
    );
  const m = c.buyerReport?.maintenance;
  const fresh =
    !!m &&
    m.evidenceVersion === version &&
    m.maintenanceVersion === maintenanceVersion &&
    m.references.length > 0 &&
    m.references.every((r) => applicable(r, c));
  if (fresh) {
    const refs = m.references.map((r) => ({
      ...r,
      url: `/api/cases/${encodeURIComponent(c.id)}/report/references/${encodeURIComponent(r.passageId)}?version=${version}`,
    }));
    add(
      "maintenance",
      "maintenance follow-up",
      "follow-up",
      "Confirm maintenance completion",
      m.text,
      "Ask for dated invoices confirming which referenced service items were completed. Ask the inspector to check undocumented work; an interval alone does not prove work is due or completed.",
      m.citations,
      refs,
    );
  } else
    add(
      "maintenance",
      "maintenance follow-up",
      "follow-up",
      m
        ? "Refresh maintenance guidance"
        : "Check the matching maintenance schedule",
      m
        ? "Evidence, vehicle details or validation rules changed since the saved maintenance answer. Its earlier intervals are not shown."
        : "No current grounded maintenance answer has been saved for this evidence. Documented service work does not establish complete service history.",
      variantConfirmed
        ? "Ask a maintenance question in the investigation view to check matching references, then ask the seller for invoices confirming the work completed."
        : "Confirm the variant first, then ask a maintenance question using the matching reference.",
    );
  return {
    version,
    vehicle: {
      name: c.name,
      make: c.make,
      model: c.model,
      year: c.year,
      variant: c.variant,
    },
    coverage,
    documents: docs.map((d) => ({
      id: d.id,
      name: d.name,
      kind: d.kind,
      status: d.status,
      pages: [...new Set(d.facts.map((f) => f.page))],
    })),
    summary: rules.some((f) => f.severity === "alert")
      ? "The reviewed evidence contains a mileage discrepancy that needs an explanation. This is not proof of tampering."
      : `No decreasing mileage was detected in the available linked records (${readable.length} document${readable.length === 1 ? "" : "s"} reviewed). This does not establish a complete history or certify the car.`,
    items,
    maintenance: fresh
      ? {
          mode: m.mode,
          capturedAt: m.capturedAt,
          synthetic: m.references.some((r) => r.synthetic),
        }
      : null,
  };
}
export type BuyerReport = ReturnType<typeof buildBuyerReport>;
export const ProgressSchema = z
  .object({
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    addressed: z.boolean(),
    note: z.string().trim().max(1000),
  })
  .strict();
export function updateReportProgress(
  c: Case,
  docs: Doc[],
  itemId: string,
  input: unknown,
) {
  const value = ProgressSchema.parse(input);
  const item = buildBuyerReport(c, docs).items.find(
    (item) => item.id === itemId,
  );
  if (!item)
    throw Object.assign(Error("Report item not found"), { status: 404 });
  if (value.fingerprint !== item.fingerprint)
    throw Object.assign(
      Error(
        "Evidence changed. Reload the report and review this item before saving.",
      ),
      { status: 409 },
    );
  c.buyerReport ||= { progress: {} };
  c.buyerReport.progress[itemId] = {
    ...value,
    updatedAt: new Date().toISOString(),
  };
}
export function captureMaintenance(c: Case, docs: Doc[], result: any) {
  if (result.state !== "answered" || !result.references?.length) return;
  const parsed = AnswerSchema.parse(result);
  const citations = docs.flatMap((d) =>
    d.facts.map((f) => ({
      documentId: d.id,
      page: f.page,
      excerpt: f.excerpt,
    })),
  );
  const references = validateGrounding(
    parsed,
    c,
    result.references.map((r: unknown) => ReferenceSchema.parse(r)),
    citations,
    true,
    docs,
  );
  c.buyerReport ||= { progress: {} };
  c.buyerReport.maintenance = {
    text: maintenanceText(references),
    maintenanceVersion,
    mode: result.mode,
    executionMode: result.executionMode,
    capturedAt: new Date().toISOString(),
    evidenceVersion: evidenceVersion(c, docs),
    citations: parsed.citations,
    references,
  };
}

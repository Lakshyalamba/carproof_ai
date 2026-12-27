import { z } from "zod";
export const FactSchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  km: z.number().nonnegative().nullable(),
  identity: z.string().nullable(),
  items: z.array(z.string()),
  notes: z.array(z.string()),
  page: z.number().int().positive(),
  excerpt: z.string().min(1),
  corrected: z.boolean().optional(),
  mileageProvenance: z
    .enum(["source-text", "transcription", "synthetic", "buyer"])
    .optional(),
  extractionMethod: z
    .enum([
      "gemini-text",
      "gemini-vision",
      "external-ocr",
      "demo-text",
      "demo-fixture",
    ])
    .optional(),
  reviewReasons: z.array(z.string()).optional(),
  verifiedServiceLines: z.array(z.string().max(200)).max(50).optional(),
});
export type Fact = z.infer<typeof FactSchema>;
export type Doc = {
  id: string;
  caseId: string;
  name: string;
  kind: string;
  status: string;
  error?: string;
  retryable?: boolean;
  job?: {
    state: "pending" | "processing" | "completed" | "failed";
    attempts: number;
    maxAttempts: number;
    retryAt?: string;
    error?: string;
  };
  facts: Fact[];
  file: string;
};
export type Case = {
  ownerId?: string;
  buyerReport?: import("./buyer-report").BuyerReportState;
  purchasePlan?: import("./purchase-plan").PurchasePlan;
  serviceConfirmations?: string[];
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  variant: string;
  engine?: string;
  fuelType?: string;
  transmission?: string;
  market?: string;
};
export type Citation = { documentId: string; page: number; excerpt: string };
export type Finding = {
  title: string;
  detail: string;
  citations: Citation[];
  severity: string;
};
export const cite = (d: Doc, f: Fact): Citation => ({
  documentId: d.id,
  page: f.page,
  excerpt: f.excerpt,
});
export function findings(docs: Doc[]): Finding[] {
  const out: Finding[] = [];
  const records = docs
    .filter((d) => ["ready", "review"].includes(d.status))
    .flatMap((d) => d.facts.map((f) => ({ d, f })))
    .filter(
      ({ f }) =>
        f.date &&
        f.km !== null &&
        !f.corrected &&
        f.mileageProvenance !== "buyer",
    )
    .sort((a, b) => a.f.date!.localeCompare(b.f.date!));
  const ids = new Set(records.map((r) => r.f.identity).filter(Boolean));
  if (records.some((r) => !r.f.identity) || ids.size > 1)
    out.push({
      title: "Vehicle identity needs review",
      detail:
        "Some records have missing or different vehicle identifiers. Confirm identity before comparing mileage.",
      severity: "review",
      citations: records.map((r) => cite(r.d, r.f)),
    });
  for (const d of docs) {
    const reviewed = d.facts.filter((f) => f.reviewReasons?.length);
    if (reviewed.length)
      out.push({
        title: "Extracted fields need review",
        detail:
          "Some fields are unknown or uncertain. Compare them with the original source pages before relying on this record.",
        severity: "review",
        citations: reviewed.map((f) => cite(d, f)),
      });
  }
  for (let i = 0; i < records.length; i++)
    for (let j = i + 1; j < records.length; j++) {
      const a = records[i],
        b = records[j];
      if (
        a.f.identity &&
        a.f.identity === b.f.identity &&
        a.f.date! < b.f.date! &&
        a.f.km! > b.f.km!
      )
        out.push({
          title: "Mileage decreases over time",
          detail: `${a.f.km!.toLocaleString()} km on ${a.f.date} → ${b.f.km!.toLocaleString()} km on ${b.f.date}. Investigate the readings; this is not proof of tampering.`,
          severity: "alert",
          citations: [cite(a.d, a.f), cite(b.d, b.f)],
        });
    }
  if (
    !docs.some(
      (d) =>
        d.kind === "service" &&
        (d.status === "ready" || d.status === "review") &&
        d.facts.some((f) => f.date),
    )
  )
    out.push({
      title: "Service history is missing evidence",
      detail:
        "No dated service record is available. Maintenance completion cannot be confirmed.",
      severity: "review",
      citations: [],
    });
  return out;
}
export const ReferenceSchema = z.object({
  sourceId: z.string().min(1),
  passageId: z.string().min(1),
  synthetic: z.boolean(),
  serviceItem: z.string().optional(),
  intervalKm: z.number().positive().optional(),
  intervalMonths: z.number().positive().optional(),
  make: z.string(),
  model: z.string(),
  yearFrom: z.number(),
  yearTo: z.number(),
  variant: z.string(),
  title: z.string(),
  section: z.string(),
  sourceUrl: z.url({ protocol: /^https$/ }).optional(),
  edition: z.string().min(1).optional(),
  engine: z.string().trim().min(1).optional(),
  fuelType: z.string().trim().min(1).optional(),
  transmission: z.string().trim().min(1).optional(),
  market: z.string().min(1).optional(),
  page: z.number().int().positive().optional(),
  text: z.string(),
});
export type Reference = z.infer<typeof ReferenceSchema>;
export function matches(r: Reference, c: Case) {
  return (
    r.make.trim().toLowerCase() === c.make.trim().toLowerCase() &&
    r.model.trim().toLowerCase() === c.model.trim().toLowerCase() &&
    c.year >= r.yearFrom &&
    c.year <= r.yearTo &&
    r.variant.trim().toLowerCase() === c.variant.trim().toLowerCase()
  );
}

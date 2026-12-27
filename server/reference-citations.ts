import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Reference, Case, Citation, Doc } from "./domain";
import { checkMaintenance, MaintenanceFailure } from "./maintenance-grounding";
export const AnswerSchema = z.object({
  text: z.string().min(1),
  citations: z.array(
    z.object({
      documentId: z.string(),
      page: z.number().int().positive(),
      excerpt: z.string().min(1),
    }),
  ),
  references: z.array(
    z.object({ passageId: z.string().min(1), excerpt: z.string().min(1) }),
  ),
});
// Constrain generation to the evidence namespace actually returned by this request.
// The independent validation below remains authoritative.
export function answerJsonSchema(evidence: Citation[], passages: Reference[]) {
  const schema = z.toJSONSchema(AnswerSchema) as any;
  const documents = schema.properties.citations;
  if (!evidence.length) documents.maxItems = 0;
  else {
    documents.minItems = 1;
    documents.items.properties.documentId.enum = [
      ...new Set(evidence.map((c) => c.documentId)),
    ];
    documents.items.properties.page.enum = [
      ...new Set(evidence.map((c) => c.page)),
    ];
    documents.items.properties.excerpt.enum = [
      ...new Set(evidence.map((c) => c.excerpt)),
    ];
  }
  const references = schema.properties.references;
  if (!passages.length) references.maxItems = 0;
  else {
    references.minItems = 1;
    references.items.properties.passageId.enum = [
      ...new Set(passages.map((p) => p.passageId)),
    ];
  }
  return schema;
}
export type AgentOutput = z.infer<typeof AnswerSchema>;
export type ReferenceCitation = Reference & { excerpt: string; url: string };
// Bind source links to precisely the passages cited in this request, never a new search.
const sources = new Map<
  string,
  { caseId: string; expires: number; references: ReferenceCitation[] }
>();
export function bindReferences(
  c: Case,
  references: Omit<ReferenceCitation, "url">[],
) {
  const requestId = randomUUID();
  const now = Date.now();
  for (const [key, value] of sources)
    if (value.expires < now) sources.delete(key);
  if (sources.size >= 200) sources.delete(sources.keys().next().value!);
  const linked = references.map((r) => ({
    ...r,
    url: `/api/cases/${encodeURIComponent(c.id)}/answers/${requestId}/references/${encodeURIComponent(r.passageId)}`,
  }));
  sources.set(requestId, {
    caseId: c.id,
    expires: now + 30 * 60 * 1000,
    references: linked,
  });
  return { requestId, references: linked };
}
export function resolveReference(
  caseId: string,
  requestId: string,
  passageId: string,
) {
  const request = sources.get(requestId);
  if (!request || request.caseId !== caseId || request.expires < Date.now())
    return null;
  return request.references.find((r) => r.passageId === passageId) || null;
}
export function validateGrounding(
  result: AgentOutput,
  c: Case,
  allowed: Reference[],
  evidence: Citation[],
  maintenance: boolean,
  documents?: Doc[],
) {
  for (const ct of result.citations)
    if (
      !evidence.some(
        (x) =>
          x.documentId === ct.documentId &&
          x.page === ct.page &&
          x.excerpt === ct.excerpt,
      )
    )
      throw Error("Invalid document citation");
  if (evidence.length && !result.citations.length)
    throw Error("Missing document citations");
  if (maintenance && allowed.length && !result.references.length)
    throw Error("Missing maintenance citations");
  const references = result.references.map((ref) => {
    const passage = allowed.find((p) => p.passageId === ref.passageId);
    if (!passage || !passage.text.includes(ref.excerpt))
      throw Error("Invalid maintenance citation");
    if (
      allowed.some(
        (p) => p.passageId === ref.passageId && !isDeepStrictEqual(p, passage),
      )
    )
      throw new MaintenanceFailure("provenance", [passage.passageId]);
    return { ...passage, excerpt: ref.excerpt };
  });
  // Only document claims remain after complete schedule validation.
  const documentText = checkMaintenance(result.text, references, allowed, c);
  const numbers =
    /\b(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?![\d,])|\d[\d,]*)(?:\.\d+)?/g;
  const unitAt =
    /\s*(?:-\s*)?(km|kilomet(?:er|re)s?|mi|miles?|months?|years?)\b/iy;
  function quantities(text: string) {
    return [...text.matchAll(numbers)].flatMap((number) => {
      unitAt.lastIndex = number.index + number[0].length;
      const suffix = unitAt.exec(text);
      if (!suffix) return [];
      const unit = /^k/i.test(suffix[1])
        ? "km"
        : /^mi/i.test(suffix[1])
          ? "mile"
          : suffix[1].toLowerCase().replace(/s$/, "");
      return [
        {
          start: number.index,
          end: unitAt.lastIndex,
          distance: unit === "km" || unit === "mile",
          key: `${Number(number[0].replace(/[, \u00a0\u202f]/g, ""))}:${unit}`,
        },
      ];
    });
  }
  const documentNumbers = new Set(
    documents
      ? documents.flatMap((document) =>
          document.facts.flatMap((fact) =>
            fact.km !== null &&
            result.citations.some(
              (citation) =>
                citation.documentId === document.id &&
                citation.page === fact.page &&
                citation.excerpt === fact.excerpt,
            )
              ? [`${fact.km}:km`]
              : [],
          ),
        )
      : result.citations.flatMap((r) =>
          quantities(r.excerpt).map((quantity) => quantity.key),
        ),
  );
  // A bare number in an explicit odometer assertion has no attributable unit.
  const labeledClaim =
    /\b(?:odometer(?: reading)?|mileage)\s*(?:(?:is|was|reads?|shows?|of|at)\s+|[:=]\s*)?(?=\d)/gi;
  const distanceStarts = new Set(
    quantities(documentText)
      .filter((item) => item.distance)
      .map((item) => item.start),
  );
  if (
    documents &&
    [...documentText.matchAll(labeledClaim)].some(
      (label) => !distanceStarts.has(label.index + label[0].length),
    )
  )
    throw Error("Answer contains an unsupported interval or reading");
  for (const clause of documentText.split(
    /(?:[;!?\n]|\.(?!\d)|\b(?:whereas|while|but)\b)/i,
  )) {
    for (const quantity of quantities(clause)) {
      const before = clause.slice(0, quantity.start);
      const after = clause.slice(quantity.end);
      const interval =
        /\b(?:every|each|per|interval|schedule|recommended|recommend|recommendation|due|replace|replacement|change|inspect|inspection|renew|routine|around|lubricate|grease|repeat|repeated)\b/i.test(
          before,
        ) || /^\s*(?:service\s+)?intervals?\b/i.test(after);
      const vehicle =
        /\b(?:odometer|mileage|reading|readings|invoice|listing|record|records|recorded|documented|completed|performed|shows|showed|replaced|changed|serviced|driven|travelled|traveled|clocked)\b/i.test(
          before,
        ) ||
        /\b(?:car|vehicle|it)\s+(?:has|shows|reads|had)\b/i.test(before) ||
        /^\s*(?:on|in)\s+(?:the\s+)?(?:invoice|listing|record|odometer)\b/i.test(
          after,
        );
      // Explicit recommendations cannot borrow a number from a vehicle document,
      // even if that document is mentioned in the same clause.
      if (
        interval ||
        !quantity.distance ||
        (maintenance && !vehicle) ||
        !documentNumbers.has(quantity.key)
      )
        throw Error("Answer contains an unsupported interval or reading");
    }
  }
  return references;
}

export function invalidateCaseReferences(caseId: string) {
  for (const [id, request] of sources)
    if (request.caseId === caseId) sources.delete(id);
}

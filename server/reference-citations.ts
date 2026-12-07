import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Reference, Case, Citation } from "./domain";
import { matches } from "./domain";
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
    if (!passage || !matches(passage, c) || !passage.text.includes(ref.excerpt))
      throw Error("Invalid maintenance citation");
    // An interval-bearing answer must cite supporting words, not just the title.
    return { ...passage, excerpt: ref.excerpt };
  });
  // Mileage evidence can be mentioned, but each claimed maintenance interval must be present in a cited excerpt.
  const intervalPattern =
    /\b(\d[\d,]*(?:\.\d+)?)\s*(km|kilomet(?:er|re)s?|months?|years?)\b/gi;
  const quantities = (text: string) =>
    [...text.matchAll(intervalPattern)].map(
      (m) =>
        `${Number(m[1].replaceAll(",", ""))}:${/^k/i.test(m[2]) ? "km" : /^year/i.test(m[2]) ? "year" : "month"}`,
    );
  const supported = new Set(
    [
      ...references.map((r) => r.excerpt),
      ...result.citations.map((r) => r.excerpt),
    ].flatMap(quantities),
  );
  if (quantities(result.text).some((q) => !supported.has(q)))
    throw Error("Answer contains an unsupported interval or reading");
  return references;
}

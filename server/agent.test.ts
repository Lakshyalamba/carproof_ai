import { test } from "node:test";
import assert from "node:assert/strict";
import { runAnswer, type AgentAdapters } from "./agent";
import { retrieve, loadReferences } from "./retrieval";
import {
  bindReferences,
  resolveReference,
  validateGrounding,
} from "./reference-citations";
import type { Case } from "./domain";
const c: Case = {
  id: "synthetic-agent",
  name: "synthetic test",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
};
const question = "What is the engine oil maintenance interval?";
const model = (parts: any[]) => ({
  candidates: [{ content: { role: "model", parts } }],
});
const toolPart = (name: string, args: unknown) => ({
  functionCall: { name, args },
});
const tools = () =>
  model([
    toolPart("get_case_evidence", { caseId: c.id }),
    {
      ...toolPart("search_maintenance_reference", {
        caseId: c.id,
        query: question,
      }),
      thoughtSignature: "preserve-test-signature",
    },
  ]);
const final = (value: unknown) => model([{ text: JSON.stringify(value) }]);
async function setup() {
  const ref = (await loadReferences())[0];
  let turns = 0,
    searches = 0;
  const a: AgentAdapters = {
    mode: "live",
    blockers: () => [],
    evidence: async () => ({ documents: [], findings: [] }),
    parts: async () => ({}),
    search: async (vehicle, q) => {
      searches++;
      return retrieve(vehicle, q, {
        mode: "demo",
        blockers: () => [],
        fixtures: loadReferences,
        variants: async () => [],
        embed: async () => [],
        aggregate: async () => [],
      });
    },
    complete: async () =>
      ++turns === 1
        ? tools()
        : final({
            text: "Synthetic evaluation: inspect engine oil every 10,000 km or 12 months. No work confirmed.",
            citations: [],
            references: [{ passageId: ref.passageId, excerpt: ref.text }],
          }),
  };
  return { a, ref, searches: () => searches };
}
test("Gemini tool turns preserve thought signatures and validate only captured retrieval", async () => {
  const { a, ref, searches } = await setup();
  const original = a.complete;
  const requests: any[] = [];
  a.complete = async (body) => {
    requests.push(structuredClone(body));
    return original(body);
  };
  const answer = await runAnswer(c, question, a);
  assert.equal(answer.state, "answered");
  assert.equal(searches(), 1);
  assert.equal(answer.trace.llmCalls, 2);
  assert.deepEqual(answer.calls, [
    "get_case_evidence",
    "search_maintenance_reference",
  ]);
  assert.equal(requests[1].config.responseMimeType, "application/json");
  assert.ok(requests[1].config.responseJsonSchema);
  assert.equal(requests[1].config.tools, undefined);
  assert.equal(
    requests[1].contents[1].parts[1].thoughtSignature,
    "preserve-test-signature",
  );
  assert.equal(
    requests[1].contents[2].parts[1].functionResponse.name,
    "search_maintenance_reference",
  );
  assert.equal(
    resolveReference(c.id, answer.requestId, ref.passageId)?.excerpt,
    ref.text,
  );
  assert.equal(
    resolveReference("other", answer.requestId, ref.passageId),
    null,
  );
});
test("missing, wrong variant, invented excerpts and unsupported intervals are rejected", async () => {
  const refs = await loadReferences();
  const p = refs[0],
    d = refs.find((r) => r.variant === "Diesel")!;
  const result = {
    text: "Synthetic interval: 10,000 km.",
    citations: [],
    references: [{ passageId: p.passageId, excerpt: p.text }],
  };
  assert.throws(
    () => validateGrounding({ ...result, references: [] }, c, [p], [], true),
    /Missing maintenance/,
  );
  for (const reference of [
    { passageId: d.passageId, excerpt: d.text },
    { passageId: p.passageId, excerpt: "invented" },
  ])
    assert.throws(
      () =>
        validateGrounding(
          { ...result, references: [reference] },
          c,
          [p],
          [],
          true,
        ),
      /Invalid maintenance/,
    );
  assert.throws(
    () =>
      validateGrounding(
        { ...result, text: "Change oil every 7,000 km." },
        c,
        [p],
        [],
        true,
      ),
    /unsupported/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          ...result,
          citations: [{ documentId: "fake", page: 1, excerpt: "fake" }],
        },
        c,
        [p],
        [],
        true,
      ),
    /Invalid document/,
  );
});
test("fabricated model citations suppress the answer", async () => {
  const { a } = await setup();
  let turn = 0;
  a.complete = async () =>
    ++turn === 1
      ? tools()
      : final({
          text: "Change every 7,000 km.",
          citations: [],
          references: [{ passageId: "invented", excerpt: "fake" }],
        });
  const r = await runAnswer(c, question, a);
  assert.equal(r.state, "grounding_failed");
  assert.deepEqual(r.references, []);
  assert.ok(!r.text.includes("7,000"));
});
test("ambiguous variant asks for selection without an interval", async () => {
  const { a } = await setup();
  const r = await runAnswer({ ...c, variant: "" }, question, a);
  assert.equal(r.state, "ambiguous_variant");
  assert.match(r.text, /select.*variant/i);
  assert.doesNotMatch(r.text, /\d\s*(km|months?)/i);
  assert.equal(r.trace.llmCalls, 1);
});
test("missing Gemini and database credentials block live calls", async () => {
  const { a } = await setup();
  a.blockers = () => ["GEMINI_API_KEY", "DATABASE_URL"];
  const r = await runAnswer(c, question, a);
  assert.equal(r.state, "configuration_missing");
  assert.equal(r.trace.llmCalls, 0);
  assert.deepEqual(r.calls, []);
});
test("case scope and four-call budget are enforced", async () => {
  const { a } = await setup();
  a.complete = async () =>
    model([toolPart("get_case_evidence", { caseId: "other" })]);
  assert.equal((await runAnswer(c, question, a)).calls.length, 0);
  a.complete = async () =>
    model(
      Array.from({ length: 5 }, () =>
        toolPart("get_case_evidence", { caseId: c.id }),
      ),
    );
  const r = await runAnswer(c, question, a);
  assert.notEqual(r.state, "answered");
  assert.equal(r.calls.length, 4);
});
test("reference links cannot expose uncited passages", async () => {
  const ref = (await loadReferences())[0];
  const bound = bindReferences(c, [{ ...ref, excerpt: ref.text }]);
  assert.equal(resolveReference(c.id, bound.requestId, "not-cited"), null);
});
test("unavailable Gemini has a distinct state and no fallback", async () => {
  const { a } = await setup();
  a.complete = async () => {
    throw Error("private-detail");
  };
  const r = await runAnswer(c, question, a);
  assert.equal(r.state, "provider_unavailable");
  assert.ok(!JSON.stringify(r).includes("private-detail"));
});
test("unmatched vehicle produces no unsupported interval", async () => {
  const { a } = await setup();
  const r = await runAnswer({ ...c, model: "Baleno" }, question, a);
  assert.equal(r.state, "unavailable");
  assert.match(r.text, /insufficient reference/i);
  assert.deepEqual(r.references, []);
});
test("parts estimates remain explicit demo prices", async () => {
  const { a } = await setup();
  a.mode = "demo";
  a.parts = async () => ({
    label: "Demo",
    currency: "INR",
    source: "Synthetic catalog",
    parts: [{ item: "Oil and filter", min: 1800, max: 3500 }],
  });
  const r = await runAnswer(c, "What maintenance might be due and cost?", a);
  assert.equal(r.state, "answered");
  assert.match(r.text, /₹1,800–3,500/);
});

test("temporary Gemini failures expose safe status without leaking raw provider details", async () => {
  const { a } = await setup();
  a.complete = async () => {
    throw Object.assign(new Error("private-provider-details"), { status: 503 });
  };
  const r = await runAnswer(c, question, a);
  assert.equal(r.state, "provider_unavailable");
  assert.equal(r.trace.providerStatus, 503);
  assert.match(r.text, /temporarily unavailable/);
  assert.ok(!JSON.stringify(r).includes("private-provider-details"));
});

test("final JSON schema separates maintenance references from the document namespace", async () => {
  const { a } = await setup();
  const original = a.complete;
  const requests: any[] = [];
  a.complete = async (body, context) => {
    requests.push(structuredClone(body));
    return original(body, context);
  };
  const result = await runAnswer(c, question, a);
  assert.equal(result.state, "answered");
  const schema = requests.at(-1).config.responseJsonSchema;
  assert.equal(schema.properties.citations.maxItems, 0);
  assert.ok(
    schema.properties.references.items.properties.passageId.enum.includes(
      "cp-swift-petrol-1:0",
    ),
  );
  assert.ok(
    !schema.properties.references.items.properties.passageId.enum.includes(
      "cp-swift-diesel-1:0",
    ),
  );
});

test("final document citation schema requires captured full excerpts and original pages", async () => {
  const { answerJsonSchema } = await import("./reference-citations");
  const schema = answerJsonSchema(
    [
      {
        documentId: "synthetic-doc",
        page: 2,
        excerpt: "SYNTHETIC exact full odometer 58000 km",
      },
    ],
    [],
  );
  assert.equal(schema.properties.citations.minItems, 1);
  assert.deepEqual(schema.properties.citations.items.properties.page.enum, [2]);
  assert.deepEqual(schema.properties.citations.items.properties.excerpt.enum, [
    "SYNTHETIC exact full odometer 58000 km",
  ]);
});

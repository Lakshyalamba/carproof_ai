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
function tools() {
  return {
    choices: [
      {
        message: {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "e",
              type: "function",
              function: {
                name: "get_case_evidence",
                arguments: JSON.stringify({ caseId: c.id }),
              },
            },
            {
              id: "s",
              type: "function",
              function: {
                name: "search_maintenance_reference",
                arguments: JSON.stringify({ caseId: c.id, query: question }),
              },
            },
          ],
        },
      },
    ],
  };
}
async function setup() {
  const ref = (await loadReferences())[0];
  let completions = 0;
  let searches = 0;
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
    complete: async () => {
      completions++;
      return completions === 1
        ? tools()
        : {
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    text: "Synthetic evaluation only: inspect engine oil every 10,000 km or 12 months. No service completion is documented.",
                    citations: [],
                    references: [
                      { passageId: ref.passageId, excerpt: ref.text },
                    ],
                  }),
                },
              },
            ],
          };
    },
  };
  return { a, ref, searches: () => searches };
}
test("agent validates against captured tool results without performing a second retrieval", async () => {
  const { a, ref, searches } = await setup();
  const answer = await runAnswer(c, question, a);
  assert.equal(answer.state, "answered");
  assert.equal(searches(), 1);
  assert.deepEqual(answer.calls, [
    "get_case_evidence",
    "search_maintenance_reference",
  ]);
  assert.equal(answer.trace.llmCalls, 2);
  assert.equal(answer.references[0].sourceId, ref.sourceId);
  assert.equal(answer.trace.citationChecks.requestBound, true);
  const source = resolveReference(c.id, answer.requestId, ref.passageId);
  assert.equal(source?.excerpt, ref.text);
  assert.equal(
    resolveReference("another-case", answer.requestId, ref.passageId),
    null,
  );
  assert.equal(
    resolveReference(c.id, answer.requestId, "cp-swift-diesel-1:0"),
    null,
  );
});
test("wrong-variant, missing, invented and unsupported interval citations are rejected", async () => {
  const refs = await loadReferences();
  const petrol = refs[0],
    diesel = refs.find((r) => r.variant === "Diesel")!;
  const result = {
    text: "Synthetic interval: 10,000 km.",
    citations: [],
    references: [{ passageId: petrol.passageId, excerpt: petrol.text }],
  };
  assert.throws(
    () =>
      validateGrounding({ ...result, references: [] }, c, [petrol], [], true),
    /Missing maintenance/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          ...result,
          references: [{ passageId: diesel.passageId, excerpt: diesel.text }],
        },
        c,
        [petrol],
        [],
        true,
      ),
    /Invalid maintenance/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          ...result,
          references: [
            { passageId: petrol.passageId, excerpt: "Invented excerpt" },
          ],
        },
        c,
        [petrol],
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
        [petrol],
        [],
        true,
      ),
    /unsupported interval/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          ...result,
          references: [
            {
              passageId: petrol.passageId,
              excerpt: "For this synthetic demo only",
            },
          ],
        },
        c,
        [petrol],
        [],
        true,
      ),
    /unsupported interval/,
  );
  assert.throws(
    () =>
      validateGrounding(
        {
          ...result,
          citations: [{ documentId: "invented", page: 1, excerpt: "x" }],
        },
        c,
        [petrol],
        [],
        true,
      ),
    /Invalid document/,
  );
});
test("agent suppresses a fabricated source instead of exposing an unsupported answer", async () => {
  const { a } = await setup();
  let turn = 0;
  a.complete = async () =>
    ++turn === 1
      ? tools()
      : {
          choices: [
            {
              message: {
                content: JSON.stringify({
                  text: "Change oil every 7,000 km.",
                  citations: [],
                  references: [{ passageId: "invented", excerpt: "fake" }],
                }),
              },
            },
          ],
        };
  const answer = await runAnswer(c, question, a);
  assert.notEqual(answer.state, "answered");
  assert.deepEqual(answer.references, []);
  assert.ok(!answer.text.includes("7,000"));
});
test("missing variant yields clarification with no interval even if the model wants to continue", async () => {
  const { a } = await setup();
  const answer = await runAnswer({ ...c, variant: "" }, question, a);
  assert.equal(answer.state, "ambiguous_variant");
  assert.match(answer.text, /select.*variant/i);
  assert.doesNotMatch(answer.text, /\d\s*(km|months?)/i);
  assert.equal(answer.trace.llmCalls, 1);
  assert.deepEqual(answer.references, []);
});
test("live missing configuration is blocked before any tool or provider call", async () => {
  const { a } = await setup();
  a.blockers = () => ["OPENAI_API_KEY", "MONGODB_URI"];
  a.complete = async () => {
    throw Error("Should not be called");
  };
  const answer = await runAnswer(c, question, a);
  assert.equal(answer.state, "configuration_missing");
  assert.equal(answer.executionMode, "live");
  assert.equal(answer.trace.llmCalls, 0);
  assert.deepEqual(answer.calls, []);
});
test("case scope and tool budget are enforced", async () => {
  const { a } = await setup();
  a.complete = async () => ({
    choices: [
      {
        message: {
          tool_calls: [
            {
              id: "x",
              function: {
                name: "get_case_evidence",
                arguments: JSON.stringify({ caseId: "other-case" }),
              },
            },
          ],
        },
      },
    ],
  });
  const wrong = await runAnswer(c, question, a);
  assert.notEqual(wrong.state, "answered");
  assert.equal(wrong.calls.length, 0);
  const { a: bounded } = await setup();
  bounded.complete = async () => ({
    choices: [
      {
        message: {
          tool_calls: Array.from({ length: 5 }, (_, i) => ({
            id: String(i),
            function: {
              name: "get_case_evidence",
              arguments: JSON.stringify({ caseId: c.id }),
            },
          })),
        },
      },
    ],
  });
  const limited = await runAnswer(c, question, bounded);
  assert.notEqual(limited.state, "answered");
  assert.equal(limited.calls.length, 4);
});
test("reference links do not expose unrelated source IDs", async () => {
  const ref = (await loadReferences())[0];
  const bound = bindReferences(c, [{ ...ref, excerpt: ref.text }]);
  assert.equal(resolveReference(c.id, bound.requestId, "not-in-answer"), null);
});

test("unavailable provider has a distinct state without a fixture answer", async () => {
  const { a } = await setup();
  a.complete = async () => {
    throw Error("private-provider-detail");
  };
  const answer = await runAnswer(c, question, a);
  assert.equal(answer.state, "provider_unavailable");
  assert.equal(answer.executionMode, "live");
  assert.equal(answer.references.length, 0);
  assert.ok(!JSON.stringify(answer).includes("private-provider-detail"));
});
test("live agent stops on no applicable source without emitting an interval", async () => {
  const { a } = await setup();
  const answer = await runAnswer({ ...c, model: "Baleno" }, question, a);
  assert.equal(answer.state, "unavailable");
  assert.match(answer.text, /insufficient reference evidence/i);
  assert.doesNotMatch(answer.text, /\d[\d,]*\s*(km|months?)/i);
  assert.equal(answer.trace.llmCalls, 1);
  assert.deepEqual(answer.references, []);
});

test("credential-free parts estimates remain available and explicitly synthetic", async () => {
  const { a } = await setup();
  a.mode = "demo";
  a.parts = async () => ({
    label: "Demo estimates",
    currency: "INR",
    source: "Seeded synthetic catalog",
    parts: [{ item: "Oil and filter", min: 1800, max: 3500 }],
  });
  const answer = await runAnswer(
    c,
    "What maintenance might be due and what is the cost?",
    a,
  );
  assert.equal(answer.state, "answered");
  assert.ok(answer.calls.includes("get_parts_estimate"));
  assert.match(answer.text, /₹1,800–3,500/);
  assert.match(answer.text, /synthetic catalog/);
});

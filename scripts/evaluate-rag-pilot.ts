import assert from "node:assert/strict";
import { runAnswer, type AgentAdapters } from "../server/agent";
import { resolveReference } from "../server/reference-citations";
import { closeDatabase } from "../server/database";
import { demo } from "../server/store";
import {
  configurationBlockers,
  maintenancePilotDataset,
} from "../server/config";
import { generate } from "../server/providers";
import { search } from "../server/retrieval";
import { pilotReferences, pilotSource } from "./maintenance-pilot";

const question =
  "What is the maintenance interval in miles for turning the rear axle outer roller bearing grease cups? Cite the applicable manufacturer passage.";
const scenarios = [
  { name: "Matching variant", variant: pilotSource.variant, state: "answered" },
  { name: "Wrong variant", variant: "Sedan", state: "unavailable" },
  { name: "Missing variant", variant: "", state: "ambiguous_variant" },
];

async function evaluateMaintenancePilot(adapters: AgentAdapters) {
  const reports = [];
  for (const [index, scenario] of scenarios.entries()) {
    const c = {
      id: `maintenance-pilot-${index}`,
      name: scenario.name,
      make: pilotSource.make,
      model: pilotSource.model,
      year: pilotSource.yearFrom,
      variant: scenario.variant,
    };
    const answer = await runAnswer(c, question, adapters);
    const report = {
      scenario: scenario.name,
      state: answer.state,
      toolsCalled: answer.trace.toolsCalled,
      llmCalls: answer.trace.llmCalls,
      providerStatus: answer.trace.providerStatus,
      groundingFailure: answer.trace.groundingFailure,
      retrievedSourceIds: [
        ...new Set(answer.trace.retrievals.flatMap((r) => r.sourceIds)),
      ],
      citationChecks: answer.trace.citationChecks,
    };
    try {
      assert.equal(answer.state, scenario.state, answer.text);
      assert.equal(answer.executionMode, "live");
      assert.ok(report.llmCalls > 0, "The generation provider was not called");
      assert.ok(
        answer.trace.retrievals.length,
        "The maintenance tool was not called",
      );
      assert.deepEqual(answer.citations, []);
      for (const r of answer.trace.retrievals) {
        assert.equal(r.executionMode, "live");
        assert.equal(r.filter.dataset, maintenancePilotDataset);
        assert.deepEqual(r.variants, [pilotSource.variant]);
        if (scenario.state === "answered") {
          assert.equal(r.state, "matched");
          assert.ok(r.queryEmbedded && r.postgresQueried);
          assert.equal(r.passages.length, pilotReferences.length);
          for (const expected of pilotReferences)
            assert.deepEqual(
              r.passages.find((p) => p.passageId === expected.passageId),
              expected,
            );
        } else {
          assert.equal(r.state, scenario.state);
          assert.deepEqual(r.passages, []);
          assert.equal(r.queryEmbedded, false);
          assert.equal(r.postgresQueried, false);
        }
      }
      if (scenario.state === "answered") {
        const supportedInterval = /\b100[\s-]*(?:mi|miles?)\b/i;
        assert.match(answer.text, supportedInterval);
        assert.match(answer.text, /(?:grease|dope) cups/i);
        assert.ok(answer.trace.citationChecks.references);
        assert.ok(answer.trace.citationChecks.requestBound);
        assert.ok(
          answer.references.some(
            (r) =>
              r.passageId === pilotReferences[0].passageId &&
              supportedInterval.test(r.excerpt),
          ),
          "The bearing-cup interval needs a citation containing the distance",
        );
        for (const citation of answer.references) {
          assert.equal(citation.sourceUrl, pilotSource.sourceUrl);
          assert.deepEqual(
            resolveReference(c.id, answer.requestId, citation.passageId),
            citation,
          );
        }
      } else {
        assert.deepEqual(answer.references, []);
        const intervalUnit = /[\s-]*(?:mi|miles?|km|months?|years?)\b/iy;
        assert.ok(
          ![...answer.text.matchAll(/\d[\d,]*/g)].some((number) => {
            intervalUnit.lastIndex = number.index + number[0].length;
            return intervalUnit.test(answer.text);
          }),
          "An unsupported answer must not contain an interval",
        );
        assert.match(
          answer.text,
          scenario.state === "ambiguous_variant"
            ? /select.*variant/i
            : /insufficient reference evidence/i,
        );
      }
      reports.push({ ...report, result: "PASS", answer: answer.text });
    } catch (error) {
      reports.push({
        ...report,
        result: "FAIL",
        error: (error as Error).message,
      });
    }
  }
  return reports;
}

const report = {
  mode: "live",
  dataset: maintenancePilotDataset,
  source: pilotSource,
};
try {
  const blockers = configurationBlockers();
  if (demo) blockers.push("DEMO_MODE=false");
  if (blockers.length) {
    console.log(
      JSON.stringify({ ...report, status: "BLOCKED", blockers }, null, 2),
    );
    process.exitCode = 2;
  } else {
    const scenarios = await evaluateMaintenancePilot({
      mode: "live",
      blockers: configurationBlockers,
      evidence: async () => ({ documents: [], findings: [] }),
      search: (c, query) => search(c, query, maintenancePilotDataset),
      complete: generate,
      parts: async () => {
        throw Error("The maintenance pilot has no parts catalog");
      },
    });
    const passed = scenarios.every((s) => s.result === "PASS");
    console.log(
      JSON.stringify(
        { ...report, status: passed ? "PASS" : "FAIL", scenarios },
        null,
        2,
      ),
    );
    if (!passed) process.exitCode = 1;
  }
} finally {
  await closeDatabase();
}

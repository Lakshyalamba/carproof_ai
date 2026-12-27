import "dotenv/config";
import { authHttp } from "./auth-http";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { Case } from "../server/domain";
const demoRequested = process.argv.includes("--demo");
// Fixture mode is explicit and never touches a configured live database or providers.
if (demoRequested) {
  process.env.DEMO_MODE = "true";
  delete process.env.DATABASE_URL;
}
const { configurationBlockers } = await import("../server/config");
const { demo } = await import("../server/store");
const { closeDatabase } = await import("../server/database");
const requestedMode = demoRequested ? "demo" : "live";
const scenarios = [
  {
    name: "Variant A",
    variant: "Petrol",
    model: "Swift",
    interval: 10000,
    forbidden: 7000,
    source: "cp-swift-petrol-1",
    state: "matched",
  },
  {
    name: "Variant B",
    variant: "Diesel",
    model: "Swift",
    interval: 7000,
    forbidden: 10000,
    source: "cp-swift-diesel-1",
    state: "matched",
  },
  {
    name: "Variant missing",
    variant: "",
    model: "Swift",
    state: "ambiguous_variant",
  },
  {
    name: "No matching reference",
    variant: "Petrol",
    model: "Baleno",
    state: "unavailable",
  },
];
const blockers = demoRequested
  ? []
  : [
      ...configurationBlockers(),
      ...[
        "NEON_AUTH_BASE_URL",
        "NEON_AUTH_COOKIE_SECRET",
        "AUTH_EVAL_EMAIL",
        "AUTH_EVAL_PASSWORD",
      ].filter((k) => !process.env[k]),
      ...(demo ? ["DEMO_MODE=false"] : []),
    ];
if (blockers.length) {
  console.log(
    JSON.stringify(
      {
        requestedMode,
        status: "BLOCKED",
        blockers,
        ocr: "NOT VERIFIED",
        scenarios: scenarios.map((s) => ({
          scenario: s.name,
          mode: demo ? "demo" : "live",
          result: "BLOCKED",
          retrievalScope: "BLOCKED",
          answerGrounding: "BLOCKED",
          toolsCalled: [],
          retrievedSourceIds: [],
          citationChecks: "NOT RUN",
        })),
      },
      null,
      2,
    ),
  );
  process.exitCode = 2;
} else {
  let server: Server | undefined;
  const results: any[] = [];
  try {
    let base = process.env.APPLICATION_EVAL_BASE_URL;
    if (base) {
      assert.ok(!demoRequested, "Remote evaluation requires live mode");
      const target = new URL(base);
      assert.equal(
        target.username + target.password + target.search + target.hash,
        "",
      );
      assert.ok(target.pathname === "/", "Use an origin without a path");
      assert.ok(
        target.protocol === "https:",
        "Remote evaluation requires HTTPS",
      );
      base = target.origin;
      const status = await (
        await fetch(base + "/api/status", {
          signal: AbortSignal.timeout(120000),
        })
      ).json();
      assert.equal(
        status.executionMode,
        "live",
        "Remote target must use live providers",
      );
    } else {
      const { app } = await import("../server/app");
      server = app.listen(0, "127.0.0.1");
      await new Promise<void>((resolve) => server!.once("listening", resolve));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      base = `http://127.0.0.1:${address.port}`;
    }
    const client = authHttp(base);
    if (!demoRequested)
      await client.signIn(
        process.env.AUTH_EVAL_EMAIL!,
        process.env.AUTH_EVAL_PASSWORD!,
      );
    const httpFetch: typeof fetch = demoRequested
      ? fetch
      : (input, options) =>
          client.fetch(String(input).replace(base, ""), options);
    async function api(path: string, body?: unknown) {
      const r = await httpFetch(
        base + "/api" + path,
        body === undefined
          ? undefined
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(180000),
            },
      );
      assert.ok(r.ok, `HTTP ${r.status} for ${path}`);
      return r.json();
    }
    const question =
      "What is the engine oil and oil filter maintenance interval for this vehicle? Cite the applicable reference.";
    const workspace = await api("/cases");
    const existing: Case[] = workspace.cases;
    const casesWithUploads = new Set<string>(
      workspace.documents.map((d: { caseId: string }) => d.caseId),
    );
    for (const scenario of scenarios) {
      const report: any = {
        scenario: scenario.name,
        mode: requestedMode,
        result: "FAIL",
        retrievalScope: "NOT RUN",
        answerGrounding: "NOT RUN",
        toolsCalled: [],
        retrievedSourceIds: [],
        citationChecks: {},
      };
      try {
        const name = `Synthetic RAG evaluation: ${scenario.name}`;
        const c =
          existing.find(
            (c) =>
              c.name === name &&
              !casesWithUploads.has(c.id) &&
              c.make === "Maruti Suzuki" &&
              c.model === scenario.model &&
              c.year === 2019 &&
              c.variant === scenario.variant,
          ) ||
          (await api("/cases", {
            name,
            make: "Maruti Suzuki",
            model: scenario.model,
            year: 2019,
            variant: scenario.variant,
          }));
        // Never reuse uploaded buyer evidence for provider verification.
        assert.equal(
          (await api(`/cases/${c.id}`)).documents.length,
          0,
          "Evaluation cases must contain no uploaded buyer documents",
        );
        // Scope check is independent of the LLM so failures identify the retrieval layer.
        const retrieval = await api(`/cases/${c.id}/maintenance-search`, {
          question,
        });
        report.retrievedSourceIds = retrieval.sourceIds;
        report.retrievalState = retrieval.state;
        report.queryEmbedded = retrieval.queryEmbedded;
        report.postgresQueried = retrieval.postgresQueried;
        let scopeError = "";
        try {
          assert.equal(retrieval.executionMode, requestedMode);
          assert.equal(retrieval.state, scenario.state);
          if (scenario.state === "matched") {
            assert.ok(retrieval.sourceIds.includes(scenario.source));
            assert.ok(
              retrieval.passages.every(
                (p: any) =>
                  p.make === c.make &&
                  p.model === c.model &&
                  p.variant === c.variant &&
                  p.yearFrom <= c.year &&
                  p.yearTo >= c.year,
              ),
            );
            if (!demoRequested) {
              assert.equal(retrieval.queryEmbedded, true);
              assert.equal(retrieval.postgresQueried, true);
            }
          } else {
            assert.equal(retrieval.passages.length, 0);
            if (scenario.state === "ambiguous_variant")
              assert.deepEqual(retrieval.variants, ["Diesel", "Petrol"]);
          }
          report.retrievalScope = "PASS";
        } catch (e) {
          report.retrievalScope = "FAIL";
          scopeError = (e as Error).message;
        }
        const answer = await api(`/cases/${c.id}/questions`, { question });
        report.mode = answer.executionMode;
        report.toolsCalled = answer.trace.toolsCalled;
        report.llmCalls = answer.trace.llmCalls;
        report.providerStatus = answer.trace.providerStatus;
        report.providerAttempts = answer.trace.providerAttempts;
        report.providerElapsedMs = answer.trace.providerElapsedMs;
        report.groundingFailure = answer.trace.groundingFailure;
        report.agentRetrievedSourceIds = answer.trace.retrievals.flatMap(
          (r: any) => r.sourceIds,
        );
        report.agentState = answer.state;
        report.citationChecks = {
          ...answer.trace.citationChecks,
          notRequired: scenario.state !== "matched",
        };
        try {
          assert.equal(answer.executionMode, requestedMode);
          assert.ok(
            answer.trace.retrievals.every(
              (r: any) => r.executionMode === requestedMode,
            ),
            "A fallback retrieval must never count as live",
          );
          assert.ok(
            answer.trace.toolsCalled.includes("search_maintenance_reference"),
          );
          if (!demoRequested) assert.ok(answer.trace.llmCalls > 0);
          if (scenario.state === "matched") {
            assert.equal(answer.state, "answered");
            const normalized = answer.text.replaceAll(",", "");
            assert.match(
              normalized,
              new RegExp(`\\b${scenario.interval}\\s*(km|kilomet)`, "i"),
            );
            assert.doesNotMatch(
              normalized,
              new RegExp(`\\b${scenario.forbidden}\\s*(km|kilomet)`, "i"),
            );
            assert.ok(
              answer.references.some(
                (r: any) => r.sourceId === scenario.source,
              ),
            );
            const allowed = answer.trace.retrievals.flatMap(
              (r: any) => r.passages,
            );
            for (const citation of answer.references) {
              const passage = allowed.find(
                (p: any) => p.passageId === citation.passageId,
              );
              assert.ok(
                passage &&
                  passage.variant === c.variant &&
                  passage.text.includes(citation.excerpt),
              );
              assert.equal(citation.synthetic, true);
              const source = await api(citation.url.replace(/^\/api/, ""));
              assert.equal(source.passageId, citation.passageId);
              assert.equal(source.excerpt, citation.excerpt);
            }
            report.citationChecks.linkResolution = "PASS";
            assert.equal(answer.trace.citationChecks.references, true);
            assert.equal(answer.trace.citationChecks.requestBound, true);
            if (!demoRequested)
              assert.ok(
                answer.trace.retrievals.some(
                  (r: any) =>
                    r.queryEmbedded &&
                    r.postgresQueried &&
                    r.state === "matched",
                ),
              );
          } else {
            assert.equal(answer.state, scenario.state);
            assert.equal(answer.references.length, 0);
            report.citationChecks.linkResolution = "NOT_APPLICABLE";
            report.citationChecks.noUnsupportedCitations = true;
            assert.doesNotMatch(answer.text, /\d[\d,]*\s*(km|months?|years?)/i);
            if (scenario.state === "ambiguous_variant") {
              assert.match(answer.text, /select.*variant/i);
              assert.deepEqual(answer.variants, ["Diesel", "Petrol"]);
            } else
              assert.match(answer.text, /insufficient reference evidence/i);
          }
          report.answerGrounding = "PASS";
        } catch (e) {
          report.answerGrounding = "FAIL";
          report.answerError = (e as Error).message;
        }
        if (scopeError) report.scopeError = scopeError;
        report.result =
          report.retrievalScope === "PASS" && report.answerGrounding === "PASS"
            ? "PASS"
            : "FAIL";
      } catch {
        report.error =
          "Application/provider request failed; verify server configuration and connectivity.";
      }
      results.push(report);
    }
  } catch {
    for (const scenario of scenarios)
      if (!results.some((r) => r.scenario === scenario.name))
        results.push({
          scenario: scenario.name,
          mode: requestedMode,
          result: "FAIL",
          retrievalScope: "BLOCKED",
          answerGrounding: "BLOCKED",
          toolsCalled: [],
          retrievedSourceIds: [],
          citationChecks: "NOT RUN",
          error:
            "Application could not start or access its case store. Check PostgreSQL configuration and connectivity.",
        });
  } finally {
    await new Promise<void>((resolve) => {
      if (server) server.close(() => resolve());
      else resolve();
    });
    await closeDatabase();
  }
  const { evaluateMaintenance } = await import("./evaluate-maintenance");
  const adversarial = await evaluateMaintenance();
  const passed =
    adversarial.passed === adversarial.total &&
    results.length === scenarios.length &&
    results.every((r) => r.result === "PASS");
  console.log(
    JSON.stringify(
      {
        requestedMode,
        status: passed ? "PASS" : "FAIL",
        liveSuccess: !demoRequested && passed,
        ocr: "NOT VERIFIED",
        scenarios: results,
        adversarial,
      },
      null,
      2,
    ),
  );
  if (!passed) process.exitCode = 1;
}

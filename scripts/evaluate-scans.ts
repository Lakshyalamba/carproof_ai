import "dotenv/config";
import { authHttp } from "./auth-http";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Server } from "node:http";
import type { Doc, Finding } from "../server/domain";
const demoRequested = process.argv.includes("--demo");
if (demoRequested) {
  process.env.DEMO_MODE = "true";
  delete process.env.DATABASE_URL;
}
const { configurationBlockers } = await import("../server/config");
const { demo } = await import("../server/store");
const { closeDatabase } = await import("../server/database");
const mode = demoRequested ? "demo" : "live";
const runTag = randomUUID().slice(0, 6);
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
        status: "BLOCKED",
        mode,
        blockers,
        scenarios: [
          "readable scan",
          "mixed pages",
          "unreadable mileage",
          "scanned mileage decrease",
        ].map((scenario) => ({ scenario, result: "BLOCKED" })),
      },
      null,
      2,
    ),
  );
  process.exitCode = 2;
} else {
  let server: Server | undefined;
  let stopWorkers = async () => {};
  const results: any[] = [];
  try {
    const { createScanFixtures } = await import("./scan-fixtures");
    const fixtures = await createScanFixtures();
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
      if (!demoRequested)
        stopWorkers = (await import("../server/worker")).startWorkers();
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
    async function api(path: string, options?: RequestInit) {
      const r = await httpFetch(base + "/api" + path, {
        ...options,
        signal: AbortSignal.timeout(180000),
      });
      if (!r.ok) throw Error(`Application request failed (HTTP ${r.status})`);
      return r.json();
    }
    const json = (body: unknown) => ({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    async function create(name: string) {
      return api(
        "/cases",
        json({
          name: `Synthetic scan verification: ${name} (${runTag})`,
          make: "Maruti Suzuki",
          model: "Swift",
          year: 2019,
          variant: "Petrol",
        }),
      );
    }
    async function upload(caseId: string, file: string, kind: string) {
      const form = new FormData();
      form.append("kind", kind);
      form.append(
        "file",
        new Blob([await readFile(file)], { type: "application/pdf" }),
        file.split("/").at(-1)!,
      );
      const d = await api(`/cases/${caseId}/documents`, {
        method: "POST",
        body: form,
      });
      const deadline = Date.now() + 240000;
      while (Date.now() < deadline) {
        const state = await api(`/cases/${caseId}`);
        const doc: Doc = state.documents.find((x: Doc) => x.id === d.id);
        if (doc.status === "failed")
          throw Error(doc.error || "Document processing failed");
        if (doc.status === "ready" || doc.status === "review") return doc;
        await new Promise((r) => setTimeout(r, 750));
      }
      throw Error("Document processing timed out");
    }
    async function citation(d: Doc, page: number) {
      assert.ok(d.facts.some((f) => f.page === page && f.excerpt));
      const r = await httpFetch(
        `${base}/api/documents/${d.id}/file#page=${page}`,
      );
      assert.equal(r.status, 200);
      const bytes = Buffer.from(await r.arrayBuffer());
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
      const original = fixtures.documents.find((source) =>
        source.file.endsWith("/" + d.name),
      );
      assert.ok(original);
      assert.equal(
        createHash("sha256").update(bytes).digest("hex"),
        original.sha256,
        "Citation must return the unmodified uploaded PDF",
      );
    }
    const scenarios = [
      { name: "readable scan", file: fixtures.readable },
      { name: "mixed pages", file: fixtures.mixed },
      { name: "unreadable mileage", file: fixtures.unreadable },
      { name: "scanned mileage decrease", file: fixtures.mixed },
    ];
    for (const s of scenarios) {
      const report: any = { scenario: s.name, mode, result: "FAIL" };
      try {
        const c = await create(s.name);
        report.caseId = c.id;
        report.caseName = c.name;
        const d = await upload(c.id, s.file, "service");
        report.documentId = d.id;
        report.processingStatus = d.status;
        report.methods = [...new Set(d.facts.map((f) => f.extractionMethod))];
        report.pages = d.facts.map((f) => f.page);
        if (s.name === "readable scan") {
          assert.ok(
            d.facts.some(
              (f) =>
                f.km === 58000 &&
                f.date === "2025-06-14" &&
                f.identity === "MH02AB1234" &&
                f.page === 1,
            ),
          );
          assert.ok(
            d.facts.some((f) => f.items.some((item) => /oil/i.test(item))),
          );
          await citation(d, 1);
        }
        if (s.name === "mixed pages" || s.name === "scanned mileage decrease") {
          assert.ok(
            d.facts.some(
              (f) => f.page === 1 && f.km === 38000 && f.date === "2024-06-14",
            ),
          );
          assert.ok(
            d.facts.some(
              (f) => f.page === 2 && f.km === 58000 && f.date === "2025-06-14",
            ),
          );
          await citation(d, 1);
          await citation(d, 2);
        }
        if (s.name === "unreadable mileage") {
          assert.ok(d.facts.length && d.facts.every((f) => f.km === null));
          assert.equal(d.status, "review");
          assert.ok(d.facts.some((f) => f.reviewReasons?.length));
          await upload(c.id, fixtures.listing, "listing");
          const state = await api(`/cases/${c.id}`);
          assert.ok(
            !state.findings.some((f: Finding) => f.severity === "alert"),
          );
          await citation(d, 1);
        }
        if (s.name === "scanned mileage decrease") {
          const listing = await upload(c.id, fixtures.listing, "listing");
          const state = await api(`/cases/${c.id}`);
          const finding: Finding = state.findings.find(
            (f: Finding) =>
              f.title === "Mileage decreases over time" &&
              f.citations.some(
                (ct) => ct.documentId === d.id && ct.page === 2,
              ) &&
              f.citations.some(
                (ct) => ct.documentId === listing.id && ct.page === 1,
              ),
          );
          assert.ok(finding);
          report.citations = finding.citations.map((ct) => ({
            documentId: ct.documentId,
            page: ct.page,
          }));
          await citation(listing, 1);
        }
        if (!demoRequested) {
          assert.ok(
            report.methods.includes("gemini-vision") ||
              report.methods.includes("external-ocr"),
          );
          if (s.name === "mixed pages")
            assert.ok(report.methods.includes("gemini-text"));
        }
        report.result = "PASS";
        report.citationChecks = "PASS";
      } catch (e) {
        report.error = (e as Error).message.startsWith(
          "Document provider unavailable",
        )
          ? (e as Error).message
          : "Extraction values, processing state or source-page checks failed. Inspect the case review state; no original document text is logged.";
      }
      results.push(report);
      console.log(
        JSON.stringify({
          progress: report.scenario,
          result: report.result,
          mode,
        }),
      );
    }
    const passed =
      results.length === 4 && results.every((r) => r.result === "PASS");
    console.log(
      JSON.stringify(
        {
          status: passed ? "PASS" : "FAIL",
          mode,
          liveScanSuccess: !demoRequested && passed,
          fixtures: fixtures.documents.map((d) => ({
            file: d.file,
            textLayerCharacters: d.textLayerCharacters,
          })),
          scenarios: results,
        },
        null,
        2,
      ),
    );
    if (!passed) process.exitCode = 1;
  } catch {
    console.error(
      "FAIL: scan evaluation setup failed; check fixtures, DATABASE_URL and migrations.",
    );
    process.exitCode = 1;
  } finally {
    await new Promise<void>((r) => {
      if (server) server.close(() => r());
      else r();
    });
    await stopWorkers();
    await closeDatabase();
  }
}

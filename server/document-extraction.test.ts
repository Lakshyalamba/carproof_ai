import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { createScanFixtures } from "../scripts/scan-fixtures";
import {
  extractPdfBytes,
  inspectPdf,
  needsScan,
  scanFacts,
  normalizeFact,
  type ExtractionAdapters,
} from "./document-extraction";
import { findings, type Fact, type Doc } from "./domain";
const fixtures = await createScanFixtures();
const facts = (
  page = 1,
  km: number | null = 58000,
  date = "2025-06-14",
): Fact => ({
  page,
  date,
  km,
  identity: "MH02AB1234",
  items: ["Engine oil", "Oil filter"],
  notes: [],
  excerpt: `Odometer: ${km} km`,
});
const vision = (km: number | null = 58000) => ({
  transcript: `SYNTHETIC SERVICE INVOICE\nDate: 2025-06-14\nRegistration: MH02AB1234\nOdometer: ${km === null ? "[unreadable]" : km + " km"}\nWork: Engine oil; Oil filter`,
  facts: [
    {
      ...facts(999, km),
      excerpt: `Odometer: ${km === null ? "[unreadable]" : km + " km"}`,
      certainty: {
        date: "readable",
        km: km === null ? "uncertain" : "readable",
        identity: "readable",
        items: "readable",
      },
    },
  ],
});
test("image-only fixture has zero extractable text and mixed PDF routes page by page", async () => {
  const scanned = await inspectPdf(await readFile(fixtures.readable));
  assert.equal(scanned[0].text.length, 0);
  assert.equal(scanned[0].scan, true);
  const mixed = await inspectPdf(await readFile(fixtures.mixed));
  assert.equal(mixed[0].scan, false);
  assert.equal(mixed[1].scan, true);
  assert.equal(mixed[1].text.length, 0);
  assert.equal(needsScan("Invoice"), true);
  assert.equal(needsScan("�".repeat(80)), true);
});
test("mixed extraction sends only the scanned page as PDF and preserves original page numbers", async () => {
  let visualCalls = 0,
    textCalls = 0;
  const complete: ExtractionAdapters["complete"] = async (body: unknown) => {
    const b = body as any;
    const parts = b.contents[0].parts;
    if (parts[1]?.inlineData) {
      visualCalls++;
      const bytes = Buffer.from(parts[1].inlineData.data, "base64");
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
      assert.equal((await inspectPdf(bytes))[0].text.length, 0);
      assert.match(parts[0].text, /page 2/);
      return { text: JSON.stringify(vision()) };
    }
    textCalls++;
    const pages = JSON.parse(parts[0].text);
    assert.deepEqual(
      pages.map((p: any) => p.page),
      [1],
    );
    return {
      text: JSON.stringify({
        facts: [{ ...facts(1, 38000, "2024-06-14"), excerpt: pages[0].text }],
      }),
    };
  };
  const extracted = await extractPdfBytes(await readFile(fixtures.mixed), {
    mode: "live",
    complete,
  });
  assert.equal(textCalls, 1);
  assert.equal(visualCalls, 1);
  assert.deepEqual(
    extracted.map((f) => [f.page, f.km, f.extractionMethod]),
    [
      [1, 38000, "gemini-text"],
      [2, 58000, "gemini-vision"],
    ],
  );
});
test("uncertain scan mileage is unknown even if a model supplies guessed digits", () => {
  const result = vision();
  result.facts[0].certainty.km = "uncertain";
  const extracted = scanFacts(result, 2);
  assert.equal(extracted[0].km, null);
  assert.equal(extracted[0].page, 2);
  assert.ok(extracted[0].reviewReasons?.length);
  const invoice: Doc = {
    id: "scan",
    caseId: "c",
    name: "scan.pdf",
    kind: "service",
    status: "review",
    file: "scan.pdf",
    facts: extracted,
  };
  const listing: Doc = {
    ...invoice,
    id: "listing",
    kind: "listing",
    status: "ready",
    facts: [facts(1, 42000, "2026-11-20")],
  };
  assert.ok(!findings([invoice, listing]).some((f) => f.severity === "alert"));
  assert.ok(
    findings([invoice, listing]).some(
      (f) => f.title === "Extracted fields need review",
    ),
  );
});
test("invalid calendar dates, identifiers and fractional odometers become review fields", () => {
  const f = normalizeFact({
    ...facts(),
    date: "2025-02-31",
    identity: "MH??",
    km: 58.4,
  });
  assert.equal(f.date, null);
  assert.equal(f.km, null);
  assert.equal(f.identity, null);
  assert.ok(f.reviewReasons!.length >= 3);
});
test("unsupported scanned readings become unknown and incorrect text-page citations are rejected", async () => {
  const result = vision();
  result.transcript = result.transcript.replace("58000 km", "[unreadable]");
  const extracted = scanFacts(result, 1);
  assert.equal(extracted[0].km, null);
  assert.equal(extracted[0].excerpt, result.transcript);
  assert.ok(extracted[0].reviewReasons?.length);
  await assert.rejects(
    extractPdfBytes(await readFile(fixtures.listing), {
      mode: "live",
      complete: async () => ({
        text: JSON.stringify({
          facts: [{ ...facts(2), excerpt: "Invented source" }],
        }),
      }),
    }),
    /citation/,
  );
});
test("demo scans never call a provider, and content-hash fixtures are explicitly marked", async () => {
  const bytes = await readFile(fixtures.readable);
  const complete = async () => {
    throw Error("A demo must not use Gemini");
  };
  const unknown = await extractPdfBytes(bytes, { mode: "demo", complete });
  assert.equal(unknown[0].km, null);
  assert.ok(unknown[0].reviewReasons?.some((r) => r.includes("Demo mode")));
  const known = await extractPdfBytes(bytes, {
    mode: "demo",
    complete,
    demoFacts: async (hash) =>
      fixtures.documents.find((d) => d.sha256 === hash)?.factsByPage,
  });
  assert.equal(known[0].km, 58000);
  assert.equal(known[0].extractionMethod, "demo-fixture");
});
test("the optional OCR adapter processes only the scanned page and retains original position", async () => {
  let ocrCalls = 0;
  const ocrText =
    "Synthetic invoice 2025-06-14 Registration: MH02AB1234 Odometer: 58000 km Work: Oil filter";
  const extracted = await extractPdfBytes(await readFile(fixtures.mixed), {
    mode: "live",
    ocrUrl: "https://ocr.synthetic.invalid",
    ocr: async (bytes) => {
      ocrCalls++;
      assert.equal((await PDFDocument.load(bytes)).getPageCount(), 1);
      return ocrText;
    },
    complete: async (body: unknown) => {
      const pages = JSON.parse((body as any).contents[0].parts[0].text);
      return {
        text: JSON.stringify({
          facts: [
            {
              ...facts(
                pages[0].page,
                pages[0].page === 1 ? 38000 : 58000,
                pages[0].page === 1 ? "2024-06-14" : "2025-06-14",
              ),
              excerpt: pages[0].text,
            },
          ],
        }),
      };
    },
  });
  assert.equal(ocrCalls, 1);
  assert.equal(extracted[1].page, 2);
  assert.equal(extracted[1].extractionMethod, "external-ocr");
});

test("buyer correction clears only resolved review fields while preserving source evidence", () => {
  const f = normalizeFact({
    ...facts(),
    corrected: true,
    reviewReasons: [
      "Odometer reading is unknown; review the original page.",
      "items is unreadable or uncertain.",
    ],
  });
  assert.equal(f.excerpt, "Odometer: 58000 km");
  assert.ok(!f.reviewReasons?.some((r) => /odometer/i.test(r)));
  assert.ok(f.reviewReasons?.some((r) => /items/i.test(r)));
});

test("an expired whole-extraction budget makes no Gemini attempt", () => {
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `
    import assert from 'node:assert/strict';
    import { extractPdf } from './server/document-extraction.ts';
    await assert.rejects(extractPdf(process.argv[1], { deadlineAt: performance.now() - 1 }),
      error => error.name === 'GenerationFailure' && error.deadlineExceeded && error.attempts === 0);
  `,
      fixtures.readable,
    ],
    {
      env: {
        ...process.env,
        DEMO_MODE: "false",
        PUBLIC_DEMO: "false",
        DATABASE_URL: "",
        GEMINI_API_KEY: "synthetic-not-a-real-key",
        OCR_URL: "",
        PDF_STORAGE: "local",
      },
      stdio: "pipe",
      timeout: 10000,
    },
  );
});

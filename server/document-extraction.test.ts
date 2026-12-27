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
import { cite, findings, type Case, type Fact, type Doc } from "./domain";
import { runAnswer } from "./agent";
import { buildBuyerReport } from "./buyer-report";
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

test("text extraction rejects mileage contradicted by its authentic source excerpt", async () => {
  const [extracted] = await extractPdfBytes(await readFile(fixtures.listing), {
    mode: "live",
    complete: async () => ({
      text: JSON.stringify({
        facts: [
          {
            ...facts(1, 58000, "2026-11-20"),
            excerpt: "Odometer: 42000 km",
          },
        ],
      }),
    }),
  });
  assert.equal(extracted.km, null);
  assert.equal(extracted.date, "2026-11-20");
  assert.equal(extracted.page, 1);
  assert.equal(extracted.excerpt, "Odometer: 42000 km");
  assert.match(extracted.reviewReasons!.join(" "), /odometer/i);
});

test("correct text mileage survives and rejected older values cannot create a false decrease", async () => {
  const [listing] = await extractPdfBytes(await readFile(fixtures.listing), {
    mode: "live",
    complete: async () => ({
      text: JSON.stringify({
        facts: [
          { ...facts(1, 42000, "2026-11-20"), excerpt: "Odometer: 42000 km" },
        ],
      }),
    }),
  });
  assert.equal(listing.km, 42000);
  assert.equal(listing.mileageProvenance, "source-text");
  const scan = vision(38000);
  scan.facts[0].km = 58000;
  const [older] = scanFacts(scan, 2);
  assert.equal(older.km, null);
  assert.equal(older.date, "2025-06-14");
  assert.equal(older.excerpt, scan.transcript);
  const docs: Doc[] = [older, listing].map((fact, i) => ({
    id: String(i),
    caseId: "c",
    name: "synthetic.pdf",
    kind: i ? "listing" : "service",
    status: i ? "ready" : "review",
    file: "fixture",
    facts: [fact],
  }));
  assert.ok(!findings(docs).some((finding) => finding.severity === "alert"));
});

test("a scan transcript validates only a labeled reading and is marked as transcription", () => {
  const valid = scanFacts(vision(), 1)[0];
  assert.equal(valid.km, 58000);
  assert.equal(valid.mileageProvenance, "transcription");
  const result = vision();
  result.transcript = result.transcript.replace(
    "Odometer: 58000 km",
    "Invoice: 58000",
  );
  assert.equal(scanFacts(result, 1)[0].km, null);
});

test("external OCR rejects mismatched mileage and provider-supplied correction provenance", async () => {
  const text = "Invoice 2025-06-14 Registration: MH02AB1234 Odometer: 42000 km";
  const [extracted] = await extractPdfBytes(await readFile(fixtures.readable), {
    mode: "live",
    ocrUrl: "https://ocr.synthetic.invalid",
    ocr: async () => text,
    complete: async () => ({
      text: JSON.stringify({
        facts: [
          {
            ...facts(),
            excerpt: text,
            corrected: true,
            mileageProvenance: "buyer",
          },
        ],
      }),
    }),
  });
  assert.equal(extracted.km, null);
  assert.equal(extracted.excerpt, text);
  assert.equal(extracted.corrected, undefined);
  assert.equal(extracted.mileageProvenance, undefined);
});

async function extractMileageExample(
  line: string,
  km: number,
  date = "2025-06-14",
  mode: "text" | "vision" | "ocr" = "text",
) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  page.drawText(
    `SYNTHETIC SERVICE INVOICE | ${date} | Registration: MH02AB1234`,
    { x: 40, y: 730, size: 11 },
  );
  page.drawText(line, { x: 40, y: 700, size: 11 });
  const bytes =
    mode === "text" ? await pdf.save() : await readFile(fixtures.readable);
  const extracted = await extractPdfBytes(bytes, {
    mode: "live",
    ...(mode === "ocr"
      ? { ocrUrl: "https://ocr.synthetic.invalid", ocr: async () => line }
      : {}),
    complete: async () => ({
      text: JSON.stringify(
        mode === "vision"
          ? { transcript: line, facts: [{ ...vision(km).facts[0], date }] }
          : { facts: [{ ...facts(1, km, date), excerpt: line }] },
      ),
    }),
  });
  return extracted[0];
}

function mileageFinding(older: Fact, newer: Fact) {
  return findings(
    [older, newer].map((fact, index) => ({
      id: String(index),
      caseId: "c",
      name: "synthetic.pdf",
      kind: "service",
      status: fact.reviewReasons?.length ? "review" : "ready",
      file: "synthetic",
      facts: [fact],
    })),
  ).find((finding) => finding.severity === "alert");
}

const ambiguousReading = "Odometer: 58,000 km (or 42,000 km)";
test("text PDF with a parenthesized odometer alternative requires review", async () => {
  const extracted = await extractMileageExample(ambiguousReading, 58000);
  assert.equal(extracted.km, null);
  assert.equal(extracted.mileageProvenance, undefined);
  assert.equal(extracted.excerpt, ambiguousReading);
  assert.equal(extracted.page, 1);
  assert.match(extracted.reviewReasons!.join(" "), /odometer.*ambiguous/i);
});

test("an ambiguous older odometer does not create a mileage decrease finding", async () => {
  const older = await extractMileageExample(ambiguousReading, 58000);
  const newer = await extractMileageExample(
    "Odometer: 50,000 km",
    50000,
    "2026-11-20",
  );
  assert.equal(mileageFinding(older, newer), undefined);
});

test("a trip odometer is not total mileage", async () => {
  const trip = await extractMileageExample("Trip odometer: 58,000 km", 58000);
  assert.equal(trip.km, null);
  assert.match(trip.reviewReasons!.join(" "), /odometer.*total/i);
});

test("vision and OCR reject ambiguous and trip readings while preserving other facts", async () => {
  for (const mode of ["vision", "ocr"] as const) {
    for (const line of [ambiguousReading, "Trip odometer: 58,000 km"]) {
      const rejected = await extractMileageExample(
        line,
        58000,
        "2025-06-14",
        mode,
      );
      assert.equal(rejected.km, null);
      assert.equal(rejected.date, "2025-06-14");
      assert.equal(rejected.excerpt, line);
      assert.equal(rejected.page, 1);
      assert.equal(rejected.mileageProvenance, undefined);
      assert.match(rejected.reviewReasons!.join(" "), /odometer/i);
    }
    const accepted = await extractMileageExample(
      "Odometer: 58,000 km; Trip A: 120 km",
      58000,
      "2025-06-14",
      mode,
    );
    assert.equal(accepted.km, 58000);
    assert.equal(accepted.mileageProvenance, "transcription");
  }
});

test("a trip reading cannot cause a discrepancy and supported total readings still can", async () => {
  const newer = await extractMileageExample(
    "Odometer: 50,000 km",
    50000,
    "2026-11-20",
  );
  const trip = await extractMileageExample("Trip odometer: 58,000 km", 58000);
  const older = await extractMileageExample(
    "Odometer: 58,000 km; Trip A: 120 km",
    58000,
  );
  assert.equal(mileageFinding(trip, newer), undefined);
  const finding = mileageFinding(older, newer);
  assert.equal(finding?.title, "Mileage decreases over time");
  assert.deepEqual(
    finding?.citations.map((citation) => citation.excerpt),
    [older.excerpt, newer.excerpt],
  );
});

test("rejected mileage stays unknown in reports and the real agent grounding path", async () => {
  const c: Case = {
    id: "c",
    name: "Synthetic",
    make: "Test",
    model: "Test",
    year: 2019,
    variant: "Petrol",
  };
  const accepted = await extractMileageExample(
    "Odometer: 50,000 km",
    50000,
    "2026-11-20",
  );
  for (const line of [ambiguousReading, "Trip odometer: 58,000 km"]) {
    const rejected = await extractMileageExample(line, 58000);
    const documents: Doc[] = [rejected, accepted].map((fact, index) => ({
      id: String(index),
      caseId: c.id,
      name: "synthetic.pdf",
      kind: "service",
      status: fact.reviewReasons?.length ? "review" : "ready",
      file: "synthetic",
      facts: [fact],
    }));
    const report = buildBuyerReport(c, documents);
    assert.ok(report.items.every((item) => item.category !== "discrepancy"));
    assert.ok(
      report.items.some((item) =>
        item.citations.some((ct) => ct.excerpt === line),
      ),
    );
    let turn = 0;
    const answer = await runAnswer(c, "What is the odometer reading?", {
      mode: "live",
      blockers: () => [],
      evidence: async () => ({ documents, findings: findings(documents) }),
      search: async () => assert.fail("No maintenance search needed"),
      parts: async () => assert.fail("No parts search needed"),
      complete: async (body) => {
        if (++turn === 1)
          return {
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [
                    {
                      functionCall: {
                        name: "get_case_evidence",
                        args: { caseId: c.id },
                      },
                    },
                  ],
                },
              },
            ],
          };
        const contents = (body as { contents: unknown[] }).contents;
        assert.match(JSON.stringify(contents), /"km":null/);
        return {
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  {
                    text: JSON.stringify({
                      text: "The odometer shows 58,000 km.",
                      citations: [cite(documents[0], rejected)],
                      references: [],
                    }),
                  },
                ],
              },
            },
          ],
        };
      },
    });
    assert.equal(answer.state, "grounding_failed");
    assert.equal(
      answer.trace.groundingFailure,
      "Answer contains an unsupported interval or reading",
    );
    assert.doesNotMatch(answer.text, /58,000/);
  }
});

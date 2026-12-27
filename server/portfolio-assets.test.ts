import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { portfolioAssets } from "./portfolio-assets";
import { validatePortfolioStore } from "./readiness";

test("portfolio packaging rejects extra public files and symlinked assets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "carproof-static-audit-"));
  try {
    await mkdir(path.join(root, "assets"));
    const files = [
      "index.html",
      "assets/index-abc.js",
      "assets/index-abc.css",
      "assets/PdfPagePreview-abc.js",
      "assets/pdf.worker.min-abc.mjs",
    ];
    for (const file of files)
      await writeFile(path.join(root, file), "Synthetic marker");
    assert.equal((await portfolioAssets(root)).length, files.length);
    const unexpected = path.join(root, "uploads-marker.txt");
    await writeFile(unexpected, "Synthetic marker");
    await assert.rejects(
      portfolioAssets(root),
      /Unexpected static build entry/,
    );
    await rm(unexpected);
    const asset = path.join(root, files[1]);
    await rm(asset);
    await symlink("../index.html", asset);
    await assert.rejects(
      portfolioAssets(root),
      /Unexpected static build asset/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a public fixture rejects private report state, document metadata and saved notes", () => {
  const vehicle = {
    id: "mileage",
    name: "The mileage mismatch",
    ownerId: "local",
    make: "Maruti Suzuki",
    model: "Swift",
    year: 2019,
    variant: "Petrol",
  };
  const fact = {
    page: 1,
    date: null,
    km: null,
    identity: null,
    items: [],
    notes: [],
    excerpt: "Synthetic",
  };
  const doc = {
    id: "service",
    name: "synthetic.pdf",
    caseId: vehicle.id,
    file: "portfolio-data/synthetic.pdf",
    kind: "service",
    status: "ready",
    facts: [fact],
  };
  const fixture = {
    cases: [vehicle],
    documents: [doc, { ...doc, id: "listing", kind: "listing" }],
    answers: [],
  };
  assert.deepEqual(validatePortfolioStore(fixture), fixture);
  assert.throws(() =>
    validatePortfolioStore({
      ...fixture,
      cases: [{ ...vehicle, buyerReport: {} }],
    }),
  );
  assert.throws(() =>
    validatePortfolioStore({
      ...fixture,
      documents: [{ ...doc, annotations: {} }, doc],
    }),
  );
  assert.throws(() =>
    validatePortfolioStore({
      ...fixture,
      documents: [
        { ...doc, facts: [{ ...fact, notes: ["Synthetic private note"] }] },
        doc,
      ],
    }),
  );
});

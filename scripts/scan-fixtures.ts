import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { pathToFileURL } from "node:url";
import PDFKit from "pdfkit";
import { createCanvas } from "@napi-rs/canvas";
import { inspectPdf } from "../server/document-extraction";
import type { Fact } from "../server/domain";
export const fixtureDirectory = "uploads/scan-fixtures";
const identity = "MH02AB1234";
function pageFact(page: number, date: string, km: number | null): Fact {
  return {
    page,
    date,
    km,
    identity,
    items: ["Engine oil", "Oil filter"],
    notes: [],
    excerpt: km === null ? "Odometer: [unreadable]" : `Odometer: ${km} km`,
    ...(km === null
      ? { reviewReasons: ["Odometer reading is unreadable."] }
      : {}),
  };
}
export function invoiceImage(unreadable = false) {
  const canvas = createCanvas(1240, 1754);
  const c = canvas.getContext("2d");
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, 1240, 1754);
  c.fillStyle = "#183d43";
  c.fillRect(0, 0, 1240, 160);
  c.fillStyle = "#ffffff";
  c.font = "bold 44px sans-serif";
  c.fillText("CARPROOF / SYNTHETIC SERVICE INVOICE", 70, 95);
  c.fillStyle = "#52646b";
  c.font = "25px sans-serif";
  c.fillText("TEST FIXTURE - NO REAL CUSTOMER OR VEHICLE", 70, 215);
  const rows = [
    ["Invoice date", "2025-06-14"],
    ["Vehicle", "2019 Maruti Suzuki Swift Petrol"],
    ["Registration", identity],
    ["Odometer", unreadable ? "" : "58000 km"],
  ];
  let y = 330;
  for (const [label, value] of rows) {
    c.fillStyle = "#65757b";
    c.font = "28px sans-serif";
    c.fillText(label + ":", 70, y);
    c.fillStyle = "#152b35";
    c.font = "bold 34px sans-serif";
    c.fillText(value, 340, y);
    if (label === "Odometer" && unreadable) {
      c.fillStyle = "#222222";
      c.fillRect(340, y - 40, 300, 55);
      c.font = "23px sans-serif";
      c.fillStyle = "#7c3e2c";
      c.fillText("[unreadable - do not infer digits]", 340, y + 55);
    }
    y += 130;
  }
  c.fillStyle = "#dce6e9";
  c.fillRect(70, 900, 1100, 2);
  c.fillStyle = "#152b35";
  c.font = "bold 32px sans-serif";
  c.fillText("Service items", 70, 975);
  c.font = "30px sans-serif";
  c.fillText("Engine oil", 90, 1060);
  c.fillText("Oil filter", 90, 1130);
  c.font = "25px sans-serif";
  c.fillStyle = "#64767e";
  c.fillText("Synthetic document for extraction verification only.", 70, 1500);
  c.fillText("Confirm all readings against the original page.", 70, 1550);
  return canvas.toBuffer("image/png");
}
async function save(name: string, draw: (p: PDFKit.PDFDocument) => void) {
  const file = `${fixtureDirectory}/${name}`;
  await new Promise<void>((resolve, reject) => {
    const pdf = new PDFKit({
      size: "A4",
      margin: 48,
      compress: true,
      info: {
        Title: "Synthetic CarProof scan fixture",
        Author: "CarProof evaluation",
        CreationDate: new Date("2026-01-01T00:00:00Z"),
      },
    });
    const stream = createWriteStream(file);
    pdf.pipe(stream);
    draw(pdf);
    pdf.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
    pdf.on("error", reject);
  });
  return file;
}
function textPage(
  p: PDFKit.PDFDocument,
  date: string,
  km: number,
  kind = "SERVICE",
) {
  p.fontSize(20).text("CarProof / Synthetic evidence").moveDown();
  p.fontSize(13).text(
    `SYNTHETIC TEST DOCUMENT - NO REAL VEHICLE\n${kind} | ${date}\n2019 Maruti Suzuki Swift Petrol\nRegistration: ${identity}\nOdometer: ${km} km\n${kind === "SERVICE" ? "Work: Engine oil; Oil filter" : "Notes: Seller listing, verify service records."}`,
  );
}
export async function createScanFixtures() {
  await mkdir(fixtureDirectory, { recursive: true });
  await mkdir("data", { recursive: true });
  const readable = await save("readable-scan.pdf", (p) =>
    p.image(invoiceImage(), 0, 0, { width: 595.28, height: 841.89 }),
  );
  const unreadable = await save("unreadable-scan.pdf", (p) =>
    p.image(invoiceImage(true), 0, 0, { width: 595.28, height: 841.89 }),
  );
  const mixed = await save("mixed-history.pdf", (p) => {
    textPage(p, "2024-06-14", 38000);
    p.addPage();
    p.image(invoiceImage(), 0, 0, { width: 595.28, height: 841.89 });
  });
  const listing = await save("newer-listing.pdf", (p) =>
    textPage(p, "2026-11-20", 42000, "LISTING"),
  );
  const descriptions: { file: string; factsByPage: Record<string, Fact[]> }[] =
    [
      {
        file: readable,
        factsByPage: { "1": [pageFact(1, "2025-06-14", 58000)] },
      },
      {
        file: unreadable,
        factsByPage: { "1": [pageFact(1, "2025-06-14", null)] },
      },
      {
        file: mixed,
        factsByPage: {
          "1": [pageFact(1, "2024-06-14", 38000)],
          "2": [pageFact(2, "2025-06-14", 58000)],
        },
      },
      {
        file: listing,
        factsByPage: {
          "1": [{ ...pageFact(1, "2026-11-20", 42000), items: [] }],
        },
      },
    ];
  const documents = [];
  for (const item of descriptions) {
    const bytes = await readFile(item.file);
    const pages = await inspectPdf(bytes);
    documents.push({
      ...item,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      textLayerCharacters: pages.map((p) => p.text.trim().length),
    });
  }
  for (const d of documents.filter(
    (d) => d.file === readable || d.file === unreadable,
  ))
    if (d.textLayerCharacters.some((n) => n !== 0))
      throw Error("Image-only fixture unexpectedly has extractable text");
  const m = documents.find((d) => d.file === mixed)!;
  if (m.textLayerCharacters[0] < 40 || m.textLayerCharacters[1] !== 0)
    throw Error("Mixed fixture text-layer validation failed");
  await writeFile(
    "data/scan-fixtures-manifest.json",
    JSON.stringify({ synthetic: true, documents }, null, 2),
  );
  return { readable, unreadable, mixed, listing, documents };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const fixtures = await createScanFixtures();
  console.log(
    JSON.stringify(
      {
        status: "PASS",
        synthetic: true,
        files: fixtures.documents.map((d) => ({
          file: d.file,
          textLayerCharacters: d.textLayerCharacters,
        })),
        note: "Image-only pages have zero extractable text. Creating fixtures is not a live provider check.",
      },
      null,
      2,
    ),
  );
}

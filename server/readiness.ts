import { createHash } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";
import { z } from "zod";
import { FactSchema, ReferenceSchema, findings } from "./domain";
import { readPdf } from "./document-storage";
import { inspectPdf } from "./pdf-parser";

const json = async (file: string) => {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("fixture");
  return JSON.parse(await readFile(file, "utf8"));
};
const required = [
  "dist/index.html",
  "data/reference.json",
  "data/parts.json",
  "portfolio-data/store.json",
  "portfolio-data/scanned-invoice.pdf",
  "portfolio-data/listing.pdf",
];
const hash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
export async function validatePublic() {
  const manifest = z
    .object({
      synthetic: z.literal(true),
      readOnly: z.literal(true),
      files: z.array(z.string()),
      sha256: z.record(z.string(), z.string()),
    })
    .parse(await json("manifest.json"));
  const assets = manifest.files.filter((file) =>
    /^dist\/assets\/[\w.-]+\.(?:css|js|mjs)$/.test(file),
  );
  if (
    !assets.some((p) => p.includes("pdf.worker")) ||
    !assets.some((p) => p.endsWith(".js")) ||
    !assets.some((p) => p.endsWith(".css"))
  )
    throw Error("assets");
  for (const file of [...required, ...assets]) {
    const info = await lstat(file);
    if (
      !manifest.files.includes(file) ||
      !info.isFile() ||
      !info.size ||
      info.size > 10 * 1024 * 1024
    )
      throw Error("fixture");
    const bytes = file.endsWith(".pdf")
      ? await readPdf(file)
      : await readFile(file);
    if (hash(bytes) !== manifest.sha256[file]) throw Error("integrity");
    if (file.endsWith(".pdf")) {
      const pages = await inspectPdf(bytes);
      if (
        file.endsWith("listing.pdf")
          ? !pages[0].text.includes("42000")
          : !pages[1]?.scan
      )
        throw Error("page");
    }
  }
  const store = z
    .object({
      cases: z
        .array(
          z.object({
            id: z.literal("mileage"),
            ownerId: z.literal("local"),
            make: z.literal("Maruti Suzuki"),
            model: z.literal("Swift"),
            year: z.literal(2019),
            variant: z.literal("Petrol"),
          }),
        )
        .length(1),
      documents: z
        .array(
          z.object({
            id: z.string(),
            caseId: z.literal("mileage"),
            name: z.string(),
            file: z.string(),
            kind: z.string(),
            status: z.literal("ready"),
            facts: z.array(FactSchema),
          }),
        )
        .length(2),
      answers: z.array(z.never()).length(0),
    })
    .parse(await json("portfolio-data/store.json"));
  for (const [id, name, page, km] of [
    ["mileage-service", "scanned-invoice.pdf", 2, 58000],
    ["mileage-listing", "listing.pdf", 1, 42000],
  ] as const) {
    if (
      !store.documents.some(
        (d) =>
          d.id === id &&
          d.file === "portfolio-data/" + name &&
          d.name === name &&
          d.facts.some((f) => f.page === page && f.km === km),
      )
    )
      throw Error("sample");
  }
  if (!findings(store.documents).some((f) => f.severity === "alert"))
    throw Error("finding");
  const refs = ReferenceSchema.array().parse(await json("data/reference.json"));
  if (
    !refs.every((r) => r.synthetic) ||
    !refs.some((r) => r.variant === "Petrol" && r.intervalKm === 10000)
  )
    throw Error("reference");
  z.object({
    label: z.string(),
    currency: z.string(),
    source: z.string(),
    parts: z
      .array(z.object({ item: z.string(), min: z.number(), max: z.number() }))
      .min(1),
  }).parse(await json("data/parts.json"));
}

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readdir, writeFile, rm, readFile } from "node:fs/promises";
import path from "node:path";
import { createScanFixtures } from "./scan-fixtures";
import { portfolioAssets } from "../server/portfolio-assets";
const target = "release/portfolio";
const staticFiles = await portfolioAssets();
// Explicit allowlist: never copy .env*, uploads/, local stores, accounts or work/.
await rm(target, { recursive: true, force: true });
await mkdir(`${target}/server`, { recursive: true });
await mkdir(`${target}/data`, { recursive: true });
await mkdir(`${target}/portfolio-data`, { recursive: true });
const fixtures = await createScanFixtures();
for (const [file, name] of [
  [fixtures.mixed, "scanned-invoice.pdf"],
  [fixtures.listing, "listing.pdf"],
])
  await cp(file, `${target}/portfolio-data/${name}`);
const vehicle = {
  id: "mileage",
  name: "The mileage mismatch",
  make: "Maruti Suzuki",
  model: "Swift",
  year: 2019,
  variant: "Petrol",
  ownerId: "local",
};
const documents = [
  {
    id: "mileage-service",
    caseId: "mileage",
    name: "scanned-invoice.pdf",
    kind: "service",
    status: "ready",
    file: "portfolio-data/scanned-invoice.pdf",
    facts: [
      {
        date: "2024-06-14",
        km: 38000,
        identity: "MH02AB1234",
        items: ["Engine oil", "Oil filter"],
        notes: [],
        page: 1,
        excerpt: "Synthetic history: service 2024-06-14, odometer 38000 km.",
        extractionMethod: "demo-text",
      },
      {
        date: "2025-06-14",
        km: 58000,
        identity: "MH02AB1234",
        items: ["Engine oil", "Oil filter"],
        notes: [],
        page: 2,
        excerpt:
          "SYNTHETIC SERVICE INVOICE · 2025-06-14 · MH02AB1234 · Odometer: 58000 km",
        extractionMethod: "demo-fixture",
      },
    ],
  },
  {
    id: "mileage-listing",
    caseId: "mileage",
    name: "listing.pdf",
    kind: "listing",
    status: "ready",
    file: "portfolio-data/listing.pdf",
    facts: [
      {
        date: "2026-11-20",
        km: 42000,
        identity: "MH02AB1234",
        items: [],
        notes: [],
        page: 1,
        excerpt:
          "SYNTHETIC LISTING · 2026-11-20 · MH02AB1234 · Odometer: 42000 km",
        extractionMethod: "demo-text",
      },
    ],
  },
];
await writeFile(
  `${target}/portfolio-data/store.json`,
  JSON.stringify({ cases: [vehicle], documents, answers: [] }, null, 2),
);
for (const file of await readdir("server"))
  if (file.endsWith(".ts") && !file.endsWith(".test.ts"))
    await cp(`server/${file}`, `${target}/server/${file}`);
for (const file of ["reference.json", "parts.json"])
  await cp(`data/${file}`, `${target}/data/${file}`);
for (const file of ["package.json", "package-lock.json"])
  await cp(file, `${target}/${file}`);
await mkdir(`${target}/dist/assets`, { recursive: true });
for (const file of staticFiles)
  await cp(`dist/${file}`, `${target}/dist/${file}`);
await writeFile(
  `${target}/START.txt`,
  "npm ci --include=dev\nPUBLIC_DEMO=true DEMO_MODE=true HOST=0.0.0.0 PORT=3001 npm start\nNo credentials, database, local uploads or environment files are required. Serve this Node service behind HTTPS. Keep the private workspace on a separate origin/service.\n",
);
const inventory: string[] = [];
async function visit(dir: string) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await visit(p);
    else inventory.push(path.relative(target, p));
  }
}
await visit(target);
if (
  inventory.some((p) =>
    /(^|\/)(\.env[^/]*|node_modules|uploads|work)(\/|$)/.test(p),
  )
)
  throw Error("Unsafe artifact inventory");
const sha256: Record<string, string> = {};
for (const file of inventory)
  if (!file.startsWith("server/") && !file.startsWith("package"))
    sha256[file] = createHash("sha256")
      .update(await readFile(path.join(target, file)))
      .digest("hex");
await writeFile(
  `${target}/manifest.json`,
  JSON.stringify(
    { synthetic: true, readOnly: true, files: inventory, sha256 },
    null,
    2,
  ),
);
// Archive only manifest entries. COPYFILE_DISABLE prevents macOS AppleDouble
// metadata from expanding the upload beyond that allowlist.
execFileSync(
  "tar",
  [
    "-czf",
    path.resolve("release/carproof-portfolio.tar.gz"),
    "-C",
    target,
    ...inventory,
    "manifest.json",
  ],
  {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  },
);
// The artifact is generated only from the allowlist, never from the developer store.
console.log(
  `Prepared ${target}: ${inventory.length} allowlisted files; no credentials or real uploads.`,
);

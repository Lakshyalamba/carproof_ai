import PDFDocument from "pdfkit";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { mutate } from "../server/store";
import type { Case, Doc } from "../server/domain";
export async function seed() {
  await mkdir("uploads/demo", { recursive: true });
  const cases: Case[] = [
    {
      id: "mileage",
      name: "The mileage mismatch",
      make: "Maruti Suzuki",
      model: "Swift",
      year: 2019,
      variant: "Petrol",
    },
    {
      id: "consistent",
      name: "A consistent history",
      make: "Maruti Suzuki",
      model: "Swift",
      year: 2019,
      variant: "Petrol",
    },
    {
      id: "missing",
      name: "An incomplete picture",
      make: "Maruti Suzuki",
      model: "Swift",
      year: 2019,
      variant: "",
    },
  ];
  const docs: Doc[] = [];
  for (const c of cases) {
    const records =
      c.id === "missing"
        ? [{ kind: "listing", date: "2026-11-20", km: 42000, identity: null }]
        : [
            {
              kind: "service",
              date: "2025-06-14",
              km: c.id === "mileage" ? 58000 : 38000,
              identity: "MH02AB1234",
            },
            {
              kind: "listing",
              date: "2026-11-20",
              km: 42000,
              identity: "MH02AB1234",
            },
            {
              kind: "inspection",
              date: "2026-11-21",
              km: 42000,
              identity: "MH02AB1234",
            },
          ];
    for (const r of records) {
      const id = `${c.id}-${r.kind}`,
        file = `uploads/demo/${id}.pdf`;
      const excerpt = `SYNTHETIC DEMO DOCUMENT\n${r.kind.toUpperCase()} | ${r.date}\n2019 Maruti Suzuki Swift Petrol\n${r.identity ? "Registration: " + r.identity : "Registration unavailable"}\nOdometer: ${r.km} km\n${r.kind === "service" ? "Work: Engine oil; Oil filter" : "Notes: Verify records with seller."}`;
      await new Promise<void>((resolve) => {
        const p = new PDFDocument();
        const stream = createWriteStream(file);
        p.pipe(stream);
        p.fontSize(20)
          .text("CarProof AI / Demo evidence")
          .moveDown()
          .fontSize(13)
          .text(excerpt);
        p.end();
        stream.on("finish", resolve);
      });
      docs.push({
        id,
        caseId: c.id,
        name: `${r.kind}.pdf`,
        kind: r.kind,
        status: "ready",
        file,
        facts: [
          {
            date: r.date,
            km: r.km,
            identity: r.identity,
            items: r.kind === "service" ? ["Engine oil", "Oil filter"] : [],
            notes: [],
            page: 1,
            excerpt,
          },
        ],
      });
    }
  }
  await mutate((s) => {
    s.cases = [
      ...s.cases.filter((c) => !cases.some((x) => x.id === c.id)),
      ...cases,
    ];
    s.documents = [
      ...s.documents.filter((d) => !cases.some((c) => c.id === d.caseId)),
      ...docs,
    ];
  });
  console.log(
    "Seeded three synthetic cases; sample upload: uploads/consistent-service.pdf",
  );
}
await seed();

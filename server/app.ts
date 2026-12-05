import "dotenv/config";
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { readFile, unlink, mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { read, mutate, demo } from "./store";
import { FactSchema, findings } from "./domain";
import { extract } from "./providers";
import { normalizeFact, MAX_PDF_PAGES } from "./document-extraction";
import { answer, search } from "./agent";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
} from "./config";
import { resolveReference } from "./reference-citations";
await mkdir("uploads", { recursive: true });
export function createApp(options: { answerCase?: typeof answer } = {}) {
  const app = express();
  app.use(express.json({ limit: "100kb" }));
  const upload = multer({
    dest: "uploads",
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) =>
      cb(
        null,
        file.mimetype === "application/pdf" &&
          file.originalname.toLowerCase().endsWith(".pdf"),
      ),
  });
  async function processDoc(id: string) {
    try {
      const d = (await read()).documents.find((d) => d.id === id)!;
      const facts = await extract(d.file);
      await mutate((s) => {
        const x = s.documents.find((d) => d.id === id)!;
        x.facts = facts;
        x.status = facts.some((f) => f.reviewReasons?.length)
          ? "review"
          : "ready";
        delete x.error;
      });
    } catch (e) {
      await mutate((s) => {
        const d = s.documents.find((d) => d.id === id)!;
        d.status = "failed";
        d.error = (e as { status?: number }).status
          ? `Document provider unavailable (HTTP ${(e as { status: number }).status}). Retry this document.`
          : "Document extraction failed validation. Check the source PDF and retry.";
      });
    }
  }
  app.get("/api/status", (_req, res) =>
    res.json({
      executionMode: demo ? "demo" : "live",
      blockers: configurationBlockers(),
      embeddingModel,
      embeddingDimensions,
      ocrConfigured: !!process.env.OCR_URL,
      scanProvider: demo
        ? "demo-fixtures"
        : process.env.OCR_URL
          ? "external-ocr"
          : "gemini-vision",
      maxPdfPages: MAX_PDF_PAGES,
    }),
  );
  app.post("/api/cases/:id/maintenance-search", async (req, res) => {
    const c = (await read()).cases.find((c) => c.id === req.params.id);
    if (!c) {
      res.sendStatus(404);
      return;
    }
    res.json(
      await search(c, z.string().min(1).max(2000).parse(req.body.question)),
    );
  });
  app.patch("/api/cases/:id/variant", async (req, res) => {
    const variant = z.string().trim().min(1).max(100).parse(req.body.variant);
    await mutate((s) => {
      const c = s.cases.find((c) => c.id === req.params.id);
      if (!c) throw Error("Case not found");
      c.variant = variant;
    });
    res.json({ variant });
  });
  app.get(
    "/api/cases/:id/answers/:requestId/references/:passageId",
    (req, res) => {
      const reference = resolveReference(
        req.params.id,
        req.params.requestId,
        req.params.passageId,
      );
      if (!reference) {
        res.status(410).json({
          error:
            "This reference link has expired or is not part of this answer. Ask the question again.",
        });
        return;
      }
      res.json(reference);
    },
  );
  app.get("/api/cases", async (_req, res) =>
    res.json({
      ...(await read()),
      mode: demo
        ? "Demo mode · fixtures and local persistence"
        : "Live integrations",
    }),
  );
  app.post("/api/cases", async (req, res) => {
    const c = {
      ...z
        .object({
          make: z.string().min(1),
          model: z.string().min(1),
          year: z.coerce.number().int().min(1950).max(2030),
          variant: z.string().default(""),
          name: z.string().min(1),
        })
        .parse(req.body),
      id: randomUUID(),
    };
    await mutate((s) => s.cases.push(c));
    res.status(201).json(c);
  });
  app.get("/api/cases/:id", async (req, res) => {
    const s = await read(),
      c = s.cases.find((c) => c.id === req.params.id);
    if (!c) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    const documents = s.documents.filter((d) => d.caseId === c.id);
    res.json({ case: c, documents, findings: findings(documents) });
  });
  app.post(
    "/api/cases/:id/documents",
    upload.single("file"),
    async (req, res) => {
      if (!req.file) throw Error("Choose a PDF of at most 10 MB");
      if (!(await read()).cases.some((c) => c.id === req.params.id)) {
        await unlink(req.file.path);
        throw Error("Case not found");
      }
      const bytes = await readFile(req.file.path);
      if (bytes.subarray(0, 5).toString() !== "%PDF-") {
        await unlink(req.file.path);
        throw Error("File does not contain a PDF header");
      }
      const kind = z
        .enum(["listing", "service", "inspection"])
        .parse(req.body.kind);
      const d = {
        id: randomUUID(),
        caseId: req.params.id as string,
        name: req.file.originalname,
        kind,
        status: "processing",
        facts: [],
        file: req.file.path,
      };
      await mutate((s) => s.documents.push(d));
      void processDoc(d.id);
      res.status(202).json(d);
    },
  );
  app.get("/api/documents/:id/file", async (req, res) => {
    const d = (await read()).documents.find((d) => d.id === req.params.id);
    if (!d) {
      res.sendStatus(404);
      return;
    }
    res
      .type("pdf")
      .set("Content-Disposition", "inline")
      .sendFile(path.resolve(d.file));
  });
  app.post("/api/documents/:id/retry", async (req, res) => {
    await mutate((s) => {
      const d = s.documents.find((d) => d.id === req.params.id);
      if (!d) throw Error("Document not found");
      d.status = "processing";
    });
    void processDoc(req.params.id as string);
    res.json({ status: "processing" });
  });
  app.patch("/api/documents/:id/facts/:index", async (req, res) => {
    const fact = FactSchema.parse(req.body);
    await mutate((s) => {
      const d = s.documents.find((d) => d.id === req.params.id);
      const index = Number(req.params.index);
      if (!d || !d.facts[index]) throw Error("Fact not found");
      const old = d.facts[index];
      d.facts[index] = normalizeFact({
        ...fact,
        page: old.page,
        excerpt: old.excerpt,
        extractionMethod: old.extractionMethod,
        reviewReasons: old.reviewReasons,
        corrected: true,
      });
      if (d.status === "ready" || d.status === "review")
        d.status = d.facts.some((f) => f.reviewReasons?.length)
          ? "review"
          : "ready";
    });
    res.json({ ok: true });
  });
  app.post("/api/cases/:id/questions", async (req, res) => {
    const c = (await read()).cases.find((c) => c.id === req.params.id);
    if (!c) throw Error("Case not found");
    res.json(
      await (options.answerCase || answer)(
        c,
        z.string().min(1).max(2000).parse(req.body.question),
      ),
    );
  });
  app.use(express.static("dist"));
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => res.status(400).json({ error: err.message || "Request failed" }),
  );

  return app;
}
export const app = createApp();

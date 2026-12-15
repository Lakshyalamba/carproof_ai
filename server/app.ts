import "dotenv/config";
import { publicDemo } from "./portfolio";
import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { readFile, unlink, mkdir } from "node:fs/promises";
import path from "node:path";
import { storePdf, readPdf, removeUncommittedPdf } from "./document-storage";
import { z } from "zod";
import {
  read,
  mutate,
  demo,
  updateOwnedCase,
  saveAnswer,
  readAnswer,
  listAnswers,
} from "./store";
import { FactSchema, findings } from "./domain";
import { extract } from "./providers";
import { normalizeFact, MAX_PDF_PAGES } from "./document-extraction";
import { answer, search } from "./agent";
import {
  configurationBlockers,
  embeddingModel,
  embeddingDimensions,
} from "./config";
import {
  buildBuyerReport,
  requireOwnedCase,
  updateReportProgress,
  captureMaintenance,
  evidenceVersion,
} from "./buyer-report";
import { workspaceOwner } from "./workspace";
import { installAuth, type SessionVerifier } from "./auth";
import { useQuota, UsageError, type ExtractionLease } from "./usage";
import { GenerationFailure } from "./generation-retry";
import { resolveReference } from "./reference-citations";
await mkdir("uploads", { recursive: true });
export function createApp(
  options: {
    live?: boolean;
    verifySession?: SessionVerifier;
    extractDocument?: typeof extract;
    answerCase?: typeof answer;
    reportStore?: { read: typeof read; update: typeof updateOwnedCase };
  } = {},
) {
  const reportStore = options.reportStore || { read, update: updateOwnedCase };
  const app = express();
  if (process.env.TRUST_PROXY_HOPS === "1") app.set("trust proxy", 1);
  app.use(express.json({ limit: "100kb" }));
  // Public demo has no mutable workspace, auth proxy, uploads or saved answers.
  app.use("/api", (req, res, next) => {
    if (
      publicDemo &&
      !["GET", "HEAD"].includes(req.method) &&
      !(
        req.method === "POST" &&
        /^\/cases\/mileage\/(questions|maintenance-search)$/.test(req.path)
      )
    ) {
      res.status(403).json({
        error: "This public sample is read-only. No changes are saved.",
      });
      return;
    }
    next();
  });
  installAuth(
    app,
    options.live === undefined ? demo : !options.live,
    options.verifySession,
  );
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
  async function processDoc(id: string, lease: ExtractionLease) {
    try {
      const d = (await read()).documents.find((d) => d.id === id)!;
      if (!(await lease.active())) return;
      if (performance.now() >= lease.deadlineAt)
        throw new GenerationFailure(504, 0, 0, true, true);
      const facts = await (options.extractDocument || extract)(d.file, {
        deadlineAt: lease.deadlineAt,
      });
      if (!(await lease.active())) return;
      await mutate((s) => {
        const x = s.documents.find((d) => d.id === id)!;
        x.facts = facts;
        x.status = facts.some((f) => f.reviewReasons?.length)
          ? "review"
          : "ready";
        delete x.error;
      });
    } catch (e) {
      if (!(await lease.active().catch(() => false))) return;
      await mutate((s) => {
        const d = s.documents.find((d) => d.id === id)!;
        d.status = "failed";
        d.error = (e as { status?: number }).status
          ? `Document provider unavailable (HTTP ${(e as { status: number }).status}). Retry this document.`
          : "Document extraction failed validation. Check the source PDF and retry.";
      });
    } finally {
      await lease.release().catch(() => {});
    }
  }
  app.get("/api/status", (_req, res) =>
    res.json({
      executionMode: demo ? "demo" : "live",
      publicDemo,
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
  app.get("/api/cases/:id/report", async (req, res) => {
    const state = await reportStore.read();
    const c = requireOwnedCase(
      state.cases,
      req.params.id as string,
      workspaceOwner(),
    );
    res.set("Cache-Control", "no-store").json(
      buildBuyerReport(
        c,
        state.documents.filter((d) => d.caseId === c.id),
      ),
    );
  });
  app.patch("/api/cases/:id/report/items/:itemId", async (req, res) => {
    await reportStore.update(req.params.id as string, (c, docs) => {
      requireOwnedCase([c], req.params.id as string, workspaceOwner());
      updateReportProgress(c, docs, req.params.itemId as string, req.body);
    });
    res.json({ ok: true });
  });
  app.get("/api/cases/:id/report/references/:passageId", async (req, res) => {
    const state = await reportStore.read();
    const c = requireOwnedCase(
      state.cases,
      req.params.id as string,
      workspaceOwner(),
    );
    const report = buildBuyerReport(
      c,
      state.documents.filter((d) => d.caseId === c.id),
    );
    const ref = report.items
      .flatMap((item) => item.references)
      .find((r) => r.passageId === req.params.passageId);
    if (!ref || req.query.version !== report.version) {
      res.status(410).json({
        error:
          "Evidence changed or reference unavailable. Refresh the report and ask a maintenance question again.",
      });
      return;
    }
    res.set("Cache-Control", "no-store").json(ref);
  });
  app.post("/api/cases/:id/maintenance-search", async (req, res) => {
    const c = (await read()).cases.find((c) => c.id === req.params.id);
    if (!c) {
      res.sendStatus(404);
      return;
    }
    const question = z.string().min(1).max(2000).parse(req.body.question);
    await useQuota(["questions"]);
    res.json(await search(c, question));
  });
  app.patch("/api/cases/:id/variant", async (req, res) => {
    const variant = z.string().trim().min(1).max(100).parse(req.body.variant);
    await mutate((s) => {
      const c = s.cases.find((c) => c.id === req.params.id);
      if (!c) throw Object.assign(Error("Case not found"), { status: 404 });
      c.variant = variant;
    });
    res.json({ variant });
  });
  app.get(
    "/api/cases/:id/answers/:requestId/references/:passageId",
    async (req, res) => {
      const state = await read();
      requireOwnedCase(state.cases, req.params.id as string, workspaceOwner());
      const saved = await readAnswer(
        req.params.id as string,
        req.params.requestId as string,
      );
      const reference =
        saved?.references.find(
          (r: any) => r.passageId === req.params.passageId,
        ) ||
        resolveReference(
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
  app.get("/api/cases", async (_req, res) => {
    const state = await read();
    res.json({
      cases: state.cases,
      documents: state.documents.map(
        ({ file: _file, ...document }) => document,
      ),
      mode: demo ? "Demo mode · synthetic fixtures" : "Live integrations",
    });
  });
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
      ownerId: workspaceOwner(),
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
    async (req, res, next) => {
      requireOwnedCase(
        (await read()).cases,
        req.params.id as string,
        workspaceOwner(),
      );
      const id = randomUUID();
      const lease = await useQuota(["uploads", "extractions"], id);
      res.locals.documentId = id;
      res.locals.extractionLease = lease;
      res.on("close", () => {
        if (!res.locals.processingStarted) void lease.release().catch(() => {});
      });
      next();
    },
    upload.single("file"),
    async (req, res) => {
      if (!req.file) throw Error("Choose a PDF of at most 10 MB");
      if (!(await read()).cases.some((c) => c.id === req.params.id)) {
        await unlink(req.file.path);
        throw Object.assign(Error("Case not found"), { status: 404 });
      }
      if (
        !(await (res.locals.extractionLease as ExtractionLease).active()) ||
        performance.now() >= res.locals.extractionLease.deadlineAt
      ) {
        await unlink(req.file.path).catch(() => {});
        throw new UsageError(
          "Upload reservation expired. Please upload the PDF again.",
          1,
        );
      }
      const bytes = await readFile(req.file.path);
      if (bytes.subarray(0, 5).toString() !== "%PDF-") {
        await unlink(req.file.path);
        throw Error("File does not contain a PDF header");
      }
      let kind: "listing" | "service" | "inspection";
      let file: string;
      try {
        kind = z
          .enum(["listing", "service", "inspection"])
          .parse(req.body.kind);
        file = await storePdf(bytes, req.file.path);
      } catch (error) {
        await unlink(req.file.path);
        throw error;
      }
      const d = {
        id: res.locals.documentId as string,
        caseId: req.params.id as string,
        name: req.file.originalname,
        kind,
        status: "processing",
        facts: [],
        file,
      };
      try {
        await mutate((s) => s.documents.push(d));
      } catch (error) {
        await removeUncommittedPdf(file).catch(() => {});
        await unlink(req.file.path).catch(() => {});
        throw error;
      }
      if (file.startsWith("s3://")) await unlink(req.file.path).catch(() => {});
      res.locals.processingStarted = true;
      void processDoc(d.id, res.locals.extractionLease).catch(() => {});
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
      .send(await readPdf(d.file));
  });
  app.post("/api/documents/:id/retry", async (req, res) => {
    const id = req.params.id as string;
    if (!(await read()).documents.some((d) => d.id === id))
      throw Object.assign(Error("Document not found"), { status: 404 });
    const lease = await useQuota(["extractions"], id);
    try {
      await mutate((s) => {
        const d = s.documents.find((d) => d.id === id);
        if (!d)
          throw Object.assign(Error("Document not found"), { status: 404 });
        d.status = "processing";
      });
    } catch (error) {
      await lease.release().catch(() => {});
      throw error;
    }
    void processDoc(id, lease).catch(() => {});
    res.json({ status: "processing" });
  });
  app.patch("/api/documents/:id/facts/:index", async (req, res) => {
    const fact = FactSchema.parse(req.body);
    await mutate((s) => {
      const d = s.documents.find((d) => d.id === req.params.id);
      const index = Number(req.params.index);
      if (!d || !d.facts[index])
        throw Object.assign(Error("Fact not found"), { status: 404 });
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
  app.get("/api/cases/:id/answers", async (req, res) =>
    res.json(await listAnswers(req.params.id as string)),
  );
  app.get("/api/cases/:id/answers/:answerId", async (req, res) => {
    const result = await readAnswer(
      req.params.id as string,
      req.params.answerId as string,
    );
    if (!result) {
      res.status(404).json({ error: "Answer not found" });
      return;
    }
    res.json(result);
  });
  app.post("/api/cases/:id/questions", async (req, res) => {
    const c = (await read()).cases.find((c) => c.id === req.params.id);
    if (!c) throw Object.assign(Error("Case not found"), { status: 404 });
    const version = evidenceVersion(
      c,
      (await read()).documents.filter((d) => d.caseId === c.id),
    );
    const question = z.string().min(1).max(2000).parse(req.body.question);
    await useQuota(["questions"]);
    const result = await (options.answerCase || answer)(c, question);
    if (
      !publicDemo &&
      result.state === "answered" &&
      result.references.length
    ) {
      await updateOwnedCase(c.id, (current, docs) => {
        if (evidenceVersion(current, docs) === version)
          captureMaintenance(current, docs, result);
      });
    }
    if (!publicDemo) await saveAnswer(c.id, result);
    res.json(result);
  });
  app.use(express.static("dist"));
  app.get(["/demo", "/demo/"], (_req, res) =>
    res.sendFile(path.resolve("dist/index.html")),
  );
  app.use(
    (
      err: any,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof UsageError)
        res.set("Retry-After", String(err.retryAfter));
      res
        .status(
          [401, 403, 404, 409, 413, 429, 503].includes(err.status)
            ? err.status
            : 400,
        )
        .json({ error: err.message || "Request failed" });
    },
  );

  return app;
}
export const app = createApp();

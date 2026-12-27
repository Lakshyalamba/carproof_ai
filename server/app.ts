import "dotenv/config";
import { publicDemo } from "./portfolio";
import express from "express";
import { apiError } from "./api-errors";
import { limits, admitDemoJob, admitTransfer } from "./pdf-resources";
import { inspectPdf } from "./pdf-parser";
import { PdfError, invalidDocument } from "./pdf-limits";
import { displayName, uploadPdf } from "./pdf-upload";
import { randomUUID } from "node:crypto";
import { unlink, mkdir } from "node:fs/promises";
import path from "node:path";
import { storePdf, readPdf } from "./document-storage";
import { z } from "zod";
import {
  read,
  mutate,
  demo,
  updateOwnedCase,
  saveAnswer,
  readAnswer,
  listAnswers,
  createCase,
  readDocument,
  updateDocument,
  caseTransaction,
} from "./store";
import { type Case, type Doc, FactSchema, findings } from "./domain";
import { extract } from "./providers";
import { PurchasePlanSchema } from "./purchase-plan";
import { serviceRecords } from "./service-planning";
import {
  ComparisonIds,
  compareOwnedCases,
  investigationExport,
} from "./buyer-decision";
import { investigateVehicle } from "./vehicle-intelligence";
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
import { installAuth, type SessionVerifier, type AuthProxy } from "./auth";
import { notifyWorkers } from "./worker";
import { addDocument, enqueueExtraction } from "./jobs";
import { deleteOwned, deleteDocument, stageOriginal } from "./deletion";
import { pool } from "./database";
import { GenerationFailure } from "./generation-retry";
import { useQuota, UsageError, type ExtractionLease } from "./usage";
import { resolveReference } from "./reference-citations";
await mkdir("uploads", { recursive: true });
// Only the report route checks evidence freshness before returning guidance.
function caseSummary({
  buyerReport,
  purchasePlan: _plan,
  serviceConfirmations: _confirmations,
  ...vehicle
}: Case) {
  return buyerReport
    ? { ...vehicle, buyerReport: { progress: buyerReport.progress } }
    : vehicle;
}
function documentView({ file: _file, error, job, ...d }: Doc) {
  return {
    ...d,
    ...(error === invalidDocument ? { retryable: false } : {}),
    ...(error ? { error: safeJobError(error) } : {}),
    ...(job ? { job: { ...job, error: safeJobError(job.error) } } : {}),
  };
}
function safeJobError(message?: string) {
  if (!message) return;
  return [
    "Daily extraction limit reached. Queued until 00:00 UTC.",
    "Document provider temporarily unavailable. Automatic retry queued.",
    invalidDocument,
  ].includes(message)
    ? message
    : "Document processing failed. Check the original PDF before retrying.";
}

export function createApp(
  options: {
    live?: boolean;
    verifySession?: SessionVerifier;
    authProxy?: AuthProxy;
    reserveUsage?: typeof useQuota;
    extractDocument?: typeof extract;
    answerCase?: typeof answer;
    reportStore?: { read: typeof read; update: typeof updateOwnedCase };
  } = {},
) {
  const quota = options.reserveUsage || useQuota;
  const reportStore = options.reportStore || { read, update: updateOwnedCase };
  const app = express();
  if (process.env.TRUST_PROXY_HOPS === "1") app.set("trust proxy", 1);
  app.get("/api/live", (_req, res) => res.json({ live: true }));
  app.get("/api/ready", (_req, res) => {
    const ready = app.locals.ready === true;
    res
      .set("Cache-Control", "no-store")
      .status(ready ? 200 : 503)
      .json({ ready });
  });
  app.use(express.json({ limit: limits.jsonBytes, inflate: false }));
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
    options.authProxy,
  );
  const transfer: express.RequestHandler = (_req, res, next) => {
    const release = admitTransfer();
    res.locals.releaseTransfer = release;
    res.once("close", () => {
      if (!res.locals.handlingBytes) release();
    });
    res.once("finish", release);
    next();
  };
  const demoJobs = new Map<
    string,
    { caseId: string; controller: AbortController }
  >();
  async function processDemoDoc(
    id: string,
    caseId: string,
    lease: ExtractionLease,
    release: () => void,
  ) {
    const controller = new AbortController();
    demoJobs.set(id, { caseId, controller });
    try {
      const d = await readDocument(id);
      if (!d) return;
      if (controller.signal.aborted || !(await lease.active())) return;
      if (performance.now() >= lease.deadlineAt)
        throw new GenerationFailure(504, 0, 0, true, true);
      const facts = await (options.extractDocument || extract)(d.file, {
        deadlineAt: lease.deadlineAt,
        isActive: async () => !!(await readDocument(id)),
        signal: controller.signal,
      });
      if (controller.signal.aborted || !(await lease.active())) return;
      await updateDocument(id, (x) => {
        x.facts = facts;
        x.status = facts.some((f) => f.reviewReasons?.length)
          ? "review"
          : "ready";
        delete x.error;
      });
    } catch (e) {
      if (
        controller.signal.aborted ||
        !(await lease.active().catch(() => false))
      )
        return;
      await updateDocument(id, (d) => {
        d.status = "failed";
        d.error =
          e instanceof PdfError && e.status < 500
            ? invalidDocument
            : e instanceof GenerationFailure && e.deadlineExceeded
              ? "Document processing time limit reached. Retry extraction or upload a shorter PDF."
              : (e as { status?: number }).status
                ? `Document provider unavailable (HTTP ${(e as { status: number }).status}). Retry this document.`
                : "Document extraction failed validation. Check the source PDF and retry.";
      });
    } finally {
      release();
      demoJobs.delete(id);
      await lease.release().catch(() => {});
    }
  }
  app.get("/api/status", (_req, res) =>
    res.json({
      executionMode: demo ? "demo" : "live",
      publicDemo,
      configured: demo || !configurationBlockers().length,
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
    const state = await reportStore.read(req.params.id as string);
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
    const state = await reportStore.read(req.params.id as string);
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
    const c = (await read(req.params.id as string)).cases.find(
      (c) => c.id === req.params.id,
    );
    if (!c) {
      res.sendStatus(404);
      return;
    }
    const question = z.string().min(1).max(2000).parse(req.body.question);
    await quota(["questions"]);
    res.json(await search(c, question));
  });
  app.patch("/api/cases/:id/variant", async (req, res) => {
    const variant = z.string().trim().min(1).max(100).parse(req.body.variant);
    await updateOwnedCase(req.params.id as string, (c) => {
      c.variant = variant;
    });
    res.json({ variant });
  });
  app.get(
    "/api/cases/:id/answers/:requestId/references/:passageId",
    async (req, res) => {
      const state = await read(req.params.id as string);
      requireOwnedCase(state.cases, req.params.id as string, workspaceOwner());
      const saved = await readAnswer(
        req.params.id as string,
        req.params.requestId as string,
      );
      const reference =
        saved?.references.find(
          (r: any) => r.passageId === req.params.passageId,
        ) ||
        (demo
          ? resolveReference(
              req.params.id,
              req.params.requestId,
              req.params.passageId,
            )
          : null);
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
  app.get("/api/cases", async (req, res) => {
    const state = await read(undefined, req.query.summary === "1");
    res.json({
      cases: state.cases.map(caseSummary),
      documents: state.documents.map(documentView),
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
    await createCase(c);
    res.status(201).json(c);
  });
  app.get("/api/cases/compare", async (req, res) => {
    if (publicDemo) {
      res.sendStatus(404);
      return;
    }
    const ids = ComparisonIds.parse(
      typeof req.query.ids === "string" ? req.query.ids.split(",") : [],
    );
    const state = await read(ids);
    res
      .set("Cache-Control", "no-store")
      .json(
        compareOwnedCases(
          ids,
          state.cases,
          state.documents,
          workspaceOwner(),
          demo,
        ),
      );
  });
  app.put("/api/cases/:id/purchase-plan", async (req, res) => {
    const value = PurchasePlanSchema.parse(req.body);
    await updateOwnedCase(req.params.id as string, (c) => {
      c.purchasePlan = value;
    });
    res.json({ ok: true });
  });
  app.put(
    "/api/cases/:id/service-confirmations/:recordId",
    async (req, res) => {
      const { confirmed } = z
        .strictObject({ confirmed: z.boolean() })
        .parse(req.body);
      await updateOwnedCase(req.params.id as string, (c, docs) => {
        const available = serviceRecords(c, docs);
        const id = req.params.recordId as string;
        if (!available.some((record) => record.id === id))
          throw Object.assign(Error("Service evidence not found"), {
            status: 404,
          });
        const ids = new Set(available.map((record) => record.id));
        const existing = new Set(
          c.serviceConfirmations?.filter((key) => ids.has(key)),
        );
        if (confirmed) existing.add(id);
        else existing.delete(id);
        if (existing.size > 100)
          throw Object.assign(Error("Service confirmation limit reached"), {
            status: 400,
          });
        c.serviceConfirmations = [...existing];
      });
      res.json({ ok: true });
    },
  );
  app.get("/api/cases/:id/export", async (req, res) => {
    const state = await read(req.params.id as string);
    const c = requireOwnedCase(
      state.cases,
      req.params.id as string,
      workspaceOwner(),
    );
    res
      .set("Cache-Control", "no-store")
      .attachment("carproof-investigation.json")
      .json(investigationExport(c, state.documents, demo));
  });
  app.get("/api/cases/:id", async (req, res) => {
    const s = await read(req.params.id as string),
      c = s.cases.find((c) => c.id === req.params.id);
    if (!c) {
      res.status(404).json({ error: "Case not found" });
      return;
    }
    const documents = s.documents.filter((d) => d.caseId === c.id);
    const baseline = findings(documents);
    res.json({
      case: caseSummary(c),
      documents: documents.map(documentView),
      findings: baseline,
      intelligence: investigateVehicle(c, documents, demo, baseline),
      ...(!publicDemo && c.purchasePlan
        ? { purchasePlan: c.purchasePlan }
        : {}),
      evidenceVersion: evidenceVersion(c, documents),
    });
  });
  app.post(
    "/api/cases/:id/documents",
    async (req, res, next) => {
      requireOwnedCase(
        (await read(req.params.id as string)).cases,
        req.params.id as string,
        workspaceOwner(),
      );
      const id = randomUUID();
      const lease = await quota(["uploads", "extractions"], id);
      res.locals.documentId = id;
      res.locals.extractionLease = lease;
      res.on("close", () => {
        if (!res.locals.processingStarted) void lease.release().catch(() => {});
      });
      next();
    },
    transfer,
    uploadPdf,
    async (req, res) => {
      if (!req.file) throw new PdfError("PDF_TYPE");
      const lease = res.locals.extractionLease as ExtractionLease;
      const kind = z
        .enum(["listing", "service", "inspection"])
        .parse(req.body.kind);
      res.locals.handlingBytes = true;
      try {
        const bytes = req.file.buffer;
        const controller = new AbortController();
        res.once("close", () => controller.abort());
        await inspectPdf(bytes, { signal: controller.signal });
        requireOwnedCase(
          (await read(req.params.id as string)).cases,
          req.params.id as string,
          workspaceOwner(),
        );
        if (!(await lease.active()) || performance.now() >= lease.deadlineAt)
          throw new UsageError(
            "Upload reservation expired. Please upload the PDF again.",
            1,
          );
        controller.signal.throwIfAborted();
        const release = demo ? admitDemoJob() : () => {};
        let file: string;
        try {
          file = await storePdf(
            bytes,
            "uploads/" + randomUUID() + ".pdf",
            stageOriginal,
          );
        } catch (error) {
          release();
          throw error;
        }
        const d = {
          id: res.locals.documentId as string,
          caseId: req.params.id as string,
          name: displayName(req.file.originalname),
          kind,
          status: "processing",
          facts: [],
          file,
        };
        try {
          if (demo) await mutate((s) => s.documents.push(d));
          else {
            await addDocument(d, workspaceOwner());
            notifyWorkers();
          }
        } catch (error) {
          // COMMIT acknowledgement can be lost after a successful commit. Never
          // delete an original here: the durable cleanup intent checks attachment.
          release();
          if (demo) await unlink(file).catch(() => {});
          throw error;
        }

        res.locals.processingStarted = true;
        if (demo)
          void processDemoDoc(d.id, d.caseId, lease, release).catch(() => {});
        res.status(202).json(documentView(d));
      } finally {
        res.locals.releaseTransfer();
      }
    },
  );
  app.delete("/api/cases/:id", async (req, res) => {
    await deleteOwned(req.params.id as string);
    for (const job of demoJobs.values())
      if (job.caseId === req.params.id) job.controller.abort();
    notifyWorkers();
    res.status(202).json({
      deleted: true,
      cleanup: demo ? "synthetic originals preserved" : "pending",
    });
  });
  app.delete("/api/documents/:id", async (req, res) => {
    await deleteDocument(req.params.id as string);
    demoJobs.get(req.params.id as string)?.controller.abort();
    notifyWorkers();
    res.status(202).json({
      deleted: true,
      cleanup: demo ? "synthetic originals preserved" : "pending",
    });
  });
  app.get("/api/extraction-jobs", async (req, res) => {
    const ids = z
      .array(z.string().min(1).max(200))
      .max(100)
      .parse(
        typeof req.query.ids === "string"
          ? req.query.ids.split(",").filter(Boolean)
          : [],
      );
    if (!ids.length) {
      res.json([]);
      return;
    }
    if (demo) {
      res.json(
        (await read()).documents
          .filter((d) => ids.includes(d.id))
          .map((d) => ({
            documentId: d.id,
            caseId: d.caseId,
            status: d.status,
            state:
              d.status === "processing"
                ? "processing"
                : d.status === "failed"
                  ? "failed"
                  : "completed",
          })),
      );
      return;
    }
    const rows = await pool!.query(
      'SELECT d.id AS "documentId",d.case_id AS "caseId",d.payload->>\'status\' AS status,j.state,j.attempts,j.max_attempts AS "maxAttempts",j.available_at AS "retryAt",j.error FROM app_documents d JOIN app_cases c ON c.id=d.case_id LEFT JOIN extraction_jobs j ON j.document_id=d.id WHERE d.id=ANY($1::text[]) AND c.owner_id=$2 AND c.deleted_at IS NULL AND d.deleted_at IS NULL',
      [ids, workspaceOwner()],
    );
    res.json(rows.rows.map((r) => ({ ...r, error: safeJobError(r.error) })));
  });
  app.get("/api/documents/:id/file", transfer, async (req, res) => {
    const d = await readDocument(req.params.id as string);
    if (!d) {
      res.sendStatus(404);
      return;
    }
    const controller = new AbortController();
    res.once("close", () => controller.abort());
    if (res.destroyed) return;
    const bytes = await readPdf(d.file, controller.signal);
    await inspectPdf(bytes, { signal: controller.signal });
    if (!(await readDocument(d.id))) {
      res.sendStatus(404);
      return;
    }
    res
      .type("pdf")
      .set("Content-Disposition", "inline")
      .set("X-Content-Type-Options", "nosniff")
      .send(bytes);
  });
  app.post("/api/documents/:id/retry", async (req, res) => {
    const id = req.params.id as string;
    const document = await readDocument(id);
    if (!document)
      throw Object.assign(Error("Document not found"), { status: 404 });
    if (document.job && ["pending", "processing"].includes(document.job.state))
      throw Object.assign(
        Error(
          "This document is already queued or processing. Wait for the current job.",
        ),
        { status: 409 },
      );
    if (document.error === invalidDocument) throw new PdfError("PDF_INVALID");
    const lease = await quota(["extractions"], id);
    let release = () => {};
    try {
      if (demo) release = admitDemoJob();
      if (demo)
        await updateDocument(id, (d) => {
          if (demoJobs.has(id))
            throw Object.assign(Error("This document is already processing."), {
              status: 409,
            });
          d.status = "processing";
        });
      else
        await caseTransaction(document.caseId, workspaceOwner(), (client) =>
          enqueueExtraction(client, document, workspaceOwner(), true),
        );
    } catch (error) {
      release();
      await lease.release().catch(() => {});
      throw error;
    }
    if (demo)
      void processDemoDoc(id, document.caseId, lease, release).catch(() => {});
    else notifyWorkers();
    res.json({ status: "processing" });
  });
  app.patch("/api/documents/:id/facts/:index", async (req, res) => {
    const fact = FactSchema.omit({
      mileageProvenance: true,
      corrected: true,
    }).parse(req.body);
    await updateDocument(req.params.id as string, (d) => {
      if (d.status === "processing")
        throw Object.assign(
          Error("Wait for extraction to finish before correcting facts."),
          { status: 409 },
        );
      const index = Number(req.params.index);
      if (!d.facts[index])
        throw Object.assign(Error("Fact not found"), { status: 404 });
      const old = d.facts[index];
      d.facts[index] = normalizeFact({
        ...fact,
        page: old.page,
        excerpt: old.excerpt,
        extractionMethod: old.extractionMethod,
        reviewReasons: old.reviewReasons,
        corrected: true,
        mileageProvenance:
          fact.km === null
            ? undefined
            : fact.km !== old.km ||
                fact.date !== old.date ||
                !old.mileageProvenance
              ? "buyer"
              : old.mileageProvenance,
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
    const c = (await read(req.params.id as string)).cases.find(
      (c) => c.id === req.params.id,
    );
    if (!c) throw Object.assign(Error("Case not found"), { status: 404 });
    const version = evidenceVersion(
      c,
      (await read(c.id)).documents.filter((d) => d.caseId === c.id),
    );
    const question = z.string().min(1).max(2000).parse(req.body.question);
    await quota(["questions"]);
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
    if (!publicDemo) await saveAnswer(c.id, result, version);
    res.json(result);
  });
  app.use(express.static("dist"));
  app.get(["/demo", "/demo/"], (_req, res) =>
    res.sendFile(path.resolve("dist/index.html")),
  );
  app.use(apiError);
  return app;
}
export const app = createApp();

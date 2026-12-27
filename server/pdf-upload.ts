import multer from "multer";
import type { RequestHandler } from "express";
import { limits } from "./pdf-resources";
import { PdfError } from "./pdf-limits";

// Retain at most one bounded file per transfer. Never stage unverified bytes
// on disk. Multer counts file bytes independently of HTTP metadata.
const receive = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: limits.bytes,
    files: 1,
    fields: 1,
    parts: 2,
    fieldSize: 64,
    fieldNameSize: 32,
  },
  fileFilter: (_req, file, cb) => {
    if (
      file.mimetype !== "application/pdf" ||
      !file.originalname.toLowerCase().endsWith(".pdf")
    )
      return cb(new PdfError("PDF_TYPE"));
    cb(null, true);
  },
}).single("file");
export const uploadPdf: RequestHandler = (req, res, next) => {
  if (!req.is("multipart/form-data")) return next(new PdfError("PDF_TYPE"));
  const cap = limits.bytes + 64 * 1024;
  if (Number(req.headers["content-length"]) > cap)
    return next(new PdfError("PDF_TOO_LARGE"));
  let received = 0;
  let ended = false;
  function finish(error?: unknown) {
    if (ended) return;
    ended = true;
    req.off("data", count);
    clearTimeout(timer);
    if (
      error &&
      !(error instanceof PdfError || error instanceof multer.MulterError)
    )
      return next(new PdfError("PDF_INVALID"));
    next(error);
  }
  function stop(code: "PDF_TOO_LARGE" | "PDF_TIMEOUT") {
    req.unpipe();
    req.resume();
    res.set("Connection", "close");
    finish(new PdfError(code));
  }
  const timer = setTimeout(() => stop("PDF_TIMEOUT"), 60000);
  function count(chunk: Buffer) {
    received += chunk.length;
    if (received > cap) stop("PDF_TOO_LARGE");
  }
  req.on("data", count);
  req.once("aborted", () => clearTimeout(timer));
  receive(req, res, finish);
};
export function displayName(name: string) {
  const safe = name
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._()-]/gu, "_")
    .replace(/^[. ]+/, "")
    .trim();
  return safe.length > 4 && safe.length <= 160 && /\.pdf$/i.test(safe)
    ? safe
    : "document.pdf";
}

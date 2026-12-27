import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { PdfError } from "./pdf-limits";
import { UsageError } from "./usage";

const responses: Record<number, [string, string]> = {
  400: ["BAD_REQUEST", "Check the supplied fields and try again."],
  401: ["SIGN_IN", "Sign in to access this workspace."],
  403: ["FORBIDDEN", "This action is not allowed."],
  404: ["NOT_FOUND", "The requested record was not found."],
  409: [
    "CONFLICT",
    "The record has changed or is processing. Refresh and retry.",
  ],
  410: ["GONE", "This resource is no longer available."],
  413: ["BODY_TOO_LARGE", "The request exceeds the size limit."],
  415: ["UNSUPPORTED_TYPE", "Unsupported request type."],
  422: ["INVALID_DATA", "The supplied data could not be validated."],
  429: ["RATE_LIMIT", "Too many requests. Please retry later."],
  500: ["INTERNAL_ERROR", "Unable to complete the request. Please retry."],
  503: ["UNAVAILABLE", "Service temporarily unavailable. Please retry."],
  504: ["TIMEOUT", "Request timed out. Please retry."],
};
export const apiError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const id = randomUUID();
  let status =
    typeof err?.status === "number" && responses[err.status] ? err.status : 500;
  if (err instanceof ZodError || err instanceof URIError) status = 400;
  if (err instanceof multer.MulterError)
    status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
  let [code, error] = responses[status];
  if (err instanceof PdfError) {
    code = err.code;
    error = err.message;
  }
  if (err instanceof UsageError) {
    res.set(
      "Retry-After",
      String(
        Number.isSafeInteger(err.retryAfter) && err.retryAfter > 0
          ? err.retryAfter
          : 60,
      ),
    );
    const daily =
      /^Daily (uploads|extractions|questions) limit reached \((\d+)\)/.exec(
        err.message,
      );
    error = daily
      ? `Daily ${daily[1]} limit reached (${daily[2]}). Limits reset at 00:00 UTC.`
      : err.message.startsWith("Upload reservation")
        ? "Upload reservation expired. Please upload the PDF again."
        : "Your extraction slots are busy. Wait for processing to finish, then retry.";
  }
  if (status >= 500) console.error("API request failed", id, code);
  res.status(status).json({ code, error, requestId: id });
};

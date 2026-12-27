// No dotenv or application imports here. This module also runs in the isolated parser.
export function pdfLimits(env: NodeJS.ProcessEnv) {
  function limit(name: string, fallback: number, max: number, min = 1) {
    const raw = env[name];
    const value = raw === undefined ? fallback : Number(raw);
    if (
      (raw !== undefined && !/^\d+$/.test(raw)) ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    )
      throw Error("Invalid limit " + name);
    return value;
  }
  return {
    bytes: limit("PDF_MAX_BYTES", 10 * 1024 * 1024, 10 * 1024 * 1024, 1024),
    jsonBytes: limit("API_JSON_BYTES", 102400, 1048576, 1024),
    pages: limit("PDF_MAX_PAGES", 50, 100),
    pageChars: limit("PDF_PAGE_CHARS", 30000, 100000),
    totalChars: limit("PDF_TOTAL_CHARS", 200000, 500000),
    pixels: limit("PDF_IMAGE_PIXELS", 16000000, 24000000),
    totalPixels: limit("PDF_TOTAL_PIXELS", 100000000, 250000000),
    scanPages: limit("PDF_SCAN_PAGES", 25, 50, 0),
    parseMs: limit("PDF_PARSE_MS", 15000, 60000, 100),
    readMs: limit("PDF_READ_MS", 15000, 60000, 100),
    ocrMs: limit("PDF_OCR_MS", 45000, 120000, 100),
    aiMs: limit("PDF_AI_MS", 60000, 120000, 100),
    parallel: limit("PDF_PARSERS", 1, 2),
    transfers: limit("PDF_TRANSFERS", 2, 4),
    jobs: limit("EXTRACTION_WORKERS", 2, 4),
  };
}
export type Limits = ReturnType<typeof pdfLimits>;
const errors = {
  PDF_TOO_LARGE: [
    413,
    "PDF exceeds the file size limit. Upload a smaller document.",
  ],
  PDF_BUDGET: [
    413,
    "PDF exceeds the page, image, scan or text limit. Split it into smaller documents.",
  ],
  PDF_TYPE: [415, "Choose an application/pdf file with a .pdf filename."],
  PDF_INVALID: [422, "Choose a complete, readable, unencrypted PDF."],
  PDF_TIMEOUT: [
    422,
    "PDF processing time limit reached. Split the document or use a simpler PDF.",
  ],
  PDF_BUSY: [503, "Document processing is busy. Please retry shortly."],
  PDF_STORAGE: [
    503,
    "Original PDF storage is temporarily unavailable. Please retry.",
  ],
  PDF_CANCELLED: [410, "Document processing was cancelled."],
  PDF_WORKER: [503, "Document processing was interrupted. Please retry."],
} as const;
export class PdfError extends Error {
  readonly status: number;
  readonly code: keyof typeof errors;
  constructor(code: keyof typeof errors) {
    super(errors[code][1]);
    this.status = errors[code][0];
    this.code = code;
  }
}
export function checkBytes(bytes: Uint8Array, limit: number) {
  if (bytes.byteLength > limit) throw new PdfError("PDF_TOO_LARGE");
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(
    data.subarray(-1024).toString("latin1"),
  );
  if (!/^%PDF-\d\.\d/.test(data.subarray(0, 10).toString("latin1")) || !trailer)
    throw new PdfError("PDF_INVALID");
  // PDF.js repairs damaged xrefs. Refuse an impossible final offset before repair.
  const offset = Number(trailer[1]);
  if (
    offset < 8 ||
    offset >= bytes.length ||
    !/^(?:xref\b|\d+\s+\d+\s+obj\b)/.test(
      data.subarray(offset, offset + 64).toString("latin1"),
    )
  )
    throw new PdfError("PDF_INVALID");
}
export function needsScan(text: string) {
  const useful = text.match(/[\p{L}\p{N}]/gu)?.length || 0;
  return useful < 40 || (text.match(/\uFFFD/g)?.length || 0) > useful / 5;
}
export const invalidDocument =
  "PDF is invalid or exceeds processing limits. Upload a readable, smaller PDF.";

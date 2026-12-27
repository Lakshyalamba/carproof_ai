import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, PDFName, PDFNumber, PDFStream } from "pdf-lib";
import { needsScan, PdfError, type Limits, checkBytes } from "./pdf-limits.ts";

type Work = { bytes: Uint8Array; limits: Limits; page?: number };
function budget(ok: boolean) {
  if (!ok) throw new PdfError("PDF_BUDGET");
}

async function processPdf({ bytes, limits: l, page }: Work) {
  checkBytes(bytes, l.bytes);
  const source = await PDFDocument.load(bytes, {
    throwOnInvalidObject: true,
    updateMetadata: false,
  });
  const count = source.getPageCount();
  budget(count > 0 && count <= l.pages);
  // Check embedded image dictionaries before handing any page to PDF.js.
  let pixels = 0;
  function charge(w: number, h: number) {
    const area = w * h;
    pixels += area;
    budget(
      Number.isFinite(area) &&
        w > 0 &&
        h > 0 &&
        w <= 16384 &&
        h <= 16384 &&
        area <= l.pixels &&
        pixels <= l.totalPixels,
    );
  }
  for (const [, value] of source.context.enumerateIndirectObjects()) {
    if (
      value instanceof PDFStream &&
      value.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Image")
    ) {
      const dimension = (key: string) =>
        value.dict.lookup(PDFName.of(key), PDFNumber).asNumber();
      charge(dimension("Width"), dimension("Height"));
    }
  }
  if (page !== undefined) {
    if (!Number.isInteger(page) || page < 1 || page > count)
      throw new PdfError("PDF_INVALID");
    const single = await PDFDocument.create();
    const [copied] = await single.copyPages(source, [page - 1]);
    single.addPage(copied);
    const data = await single.save();
    checkBytes(data, l.bytes);
    return data;
  }
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    stopAtErrors: true,
    maxImageSize: l.pixels,
    verbosity: 0,
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages !== count) throw new PdfError("PDF_INVALID");
    const pages = [];
    let chars = 0,
      scans = 0;
    for (let i = 1; i <= count; i++) {
      const p = await pdf.getPage(i);
      const view = p.getViewport({ scale: 2 });
      charge(Math.ceil(view.width), Math.ceil(view.height));
      const reader = p.streamTextContent().getReader();
      let text = "";
      let lineBreak = false;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const part of value.items) {
          if (!("str" in part)) continue;
          const add = (text ? (lineBreak ? "\n" : " ") : "") + part.str;
          lineBreak = part.hasEOL;
          chars += add.length;
          budget(
            text.length + add.length <= l.pageChars && chars <= l.totalChars,
          );
          text += add;
        }
      }
      const scan = needsScan(text);
      if (scan) budget(++scans <= l.scanPages);
      pages.push({ page: i, text, scan });
      p.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

process.once("disconnect", () => process.exit(1));
process.once("message", async (work: Work) => {
  let reply;
  try {
    reply = { data: await processPdf(work) };
  } catch (error) {
    reply = { failure: error instanceof PdfError ? error.code : "PDF_INVALID" };
  }
  process.send!(reply, () => process.exit(0));
});

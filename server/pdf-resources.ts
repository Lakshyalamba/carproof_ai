import "dotenv/config";
import { pdfLimits, PdfError } from "./pdf-limits";
export const limits = pdfLimits(process.env);
export function admission(max: number) {
  let active = 0;
  return () => {
    if (active >= max) throw new PdfError("PDF_BUSY");
    active++;
    let released = false;
    return () => {
      if (!released) {
        active--;
        released = true;
      }
    };
  };
}
export const admitTransfer = admission(limits.transfers);
export const admitDemoJob = admission(limits.jobs);

// Metadata is only an early rejection hint. Count every chunk, including
// chunked HTTP bodies. Iteration stops and closes the stream on rejection.
export async function boundedBytes(
  stream: AsyncIterable<Uint8Array> & { destroy?: () => unknown },
  max: number,
  claimed?: number,
  signal?: AbortSignal,
) {
  let bytes = Buffer.alloc(0);
  let size = 0;
  const cancel = () => {
    stream.destroy?.();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    if (claimed !== undefined && claimed > max)
      throw new PdfError("PDF_TOO_LARGE");
    for await (const chunk of stream) {
      signal?.throwIfAborted();
      size += chunk.byteLength;
      if (size > max) throw new PdfError("PDF_TOO_LARGE");
      // Do not retain an unbounded number of tiny upstream chunk objects.
      if (size > bytes.length) {
        const next = Buffer.allocUnsafe(
          Math.min(max, Math.max(65536, size, bytes.length * 2)),
        );
        bytes.copy(next);
        bytes = next;
      }
      bytes.set(chunk, size - chunk.byteLength);
    }
    signal?.throwIfAborted();
    if (claimed !== undefined && size !== claimed)
      throw new PdfError("PDF_STORAGE");
    return bytes.subarray(0, size);
  } finally {
    signal?.removeEventListener("abort", cancel);
    cancel();
  }
}

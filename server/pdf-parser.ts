import { fork, type ChildProcess } from "node:child_process";
import { PdfError, checkBytes, type Limits } from "./pdf-limits";
import { limits } from "./pdf-resources";
export type PdfPage = { page: number; text: string; scan: boolean };
const running = new Set<ChildProcess>();
const waiting = new Set<() => void>();
process.once("exit", () => {
  for (const child of running) child.kill("SIGKILL");
});

// The permit is held through process exit, including crashes and timeouts.
// Queue depth also bounds retained upload/preview buffers.
async function slot(signal: AbortSignal) {
  while (running.size + reserved >= limits.parallel) {
    if (waiting.size >= limits.transfers + limits.jobs)
      throw new PdfError("PDF_BUSY");
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        waiting.delete(wake);
        signal.removeEventListener("abort", wake);
        if (signal.aborted) reject(new PdfError("PDF_BUSY"));
        else resolve();
      };
      waiting.add(wake);
      signal.addEventListener("abort", wake, { once: true });
      if (signal.aborted) wake();
    });
  }
  reserved++;
}
let reserved = 0;
export type ParseOptions = {
  signal?: AbortSignal;
  budget?: Limits;
  onSpawn?: (child: ChildProcess) => void;
};

async function parse(
  bytes: Uint8Array,
  page: number | undefined,
  options: ParseOptions,
): Promise<PdfPage[] | Uint8Array> {
  const budget = options.budget ?? limits;
  checkBytes(bytes, budget.bytes);
  const timeout = AbortSignal.timeout(budget.parseMs);
  const signal = options.signal
    ? AbortSignal.any([timeout, options.signal])
    : timeout;
  await slot(signal);
  reserved--;
  if (signal.aborted) {
    waiting.values().next().value?.();
    throw new PdfError(timeout.aborted ? "PDF_TIMEOUT" : "PDF_CANCELLED");
  }

  const child = fork(new URL("./pdf-child.ts", import.meta.url), [], {
    execArgv: ["--max-old-space-size=128", "--experimental-strip-types"],
    env: { PATH: process.env.PATH },
    serialization: "advanced",
    silent: true,
  });
  running.add(child);
  child.stdout?.resume();
  child.stderr?.resume();
  return new Promise<PdfPage[] | Uint8Array>((resolve, reject) => {
    let result:
      { failure?: PdfError["code"]; data?: PdfPage[] | Uint8Array } | undefined;
    const stop = () => {
      child.kill("SIGKILL");
    };
    signal.addEventListener("abort", stop, { once: true });
    child.once("message", (message) => {
      result = message as typeof result;
    });
    child.on("error", () => {
      if (child.pid && !child.killed) stop();
    });
    child.once("close", () => {
      signal.removeEventListener("abort", stop);
      running.delete(child);
      waiting.values().next().value?.();
      if (signal.aborted)
        reject(new PdfError(timeout.aborted ? "PDF_TIMEOUT" : "PDF_CANCELLED"));
      else if (result?.data) resolve(result.data);
      else reject(new PdfError(result?.failure ?? "PDF_WORKER"));
    });
    child.send({ bytes, limits: budget, page }, (err) => {
      if (err) stop();
    });
    options.onSpawn?.(child);
  });
}
export const inspectPdf = (bytes: Uint8Array, options: ParseOptions = {}) =>
  parse(bytes, undefined, options) as Promise<PdfPage[]>;
export const splitPage = (
  bytes: Uint8Array,
  page: number,
  signal: AbortSignal,
) => parse(bytes, page, { signal }) as Promise<Uint8Array>;

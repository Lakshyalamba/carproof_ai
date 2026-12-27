import { setTimeout as sleep } from "node:timers/promises";
// One retry owner at the provider boundary. No tool execution or evidence logging here.
export interface RetryClock {
  now(): number;
  wallNow(): number;
  random(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  setTimer(callback: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}
export const systemClock: RetryClock = {
  now: () => performance.now(),
  wallNow: () => Date.now(),
  random: Math.random,
  sleep: (ms, signal) => sleep(ms, undefined, { signal }),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
export const generationPolicy = {
  maxAttempts: 4,
  deadlineMs: 60000,
  attemptTimeoutMs: 20000,
  baseDelayMs: 1000,
  maxDelayMs: 8000,
};
export type RetryPolicy = typeof generationPolicy;
const transientStatuses = new Set([408, 429, 500, 502, 503, 504]);
export function transientStatus(status: number) {
  return transientStatuses.has(status);
}
export class GenerationFailure extends Error {
  constructor(
    public status: number | undefined,
    public attempts: number,
    public elapsedMs: number,
    public retryable: boolean,
    public deadlineExceeded = false,
  ) {
    super(
      retryable ? "Gemini temporarily unavailable" : "Gemini request rejected",
    );
    this.name = "GenerationFailure";
  }
}
export function retryAfterMs(value: string | undefined, wallNow: number) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - wallNow) : undefined;
}
function failureInfo(error: unknown) {
  const e = error as {
    status?: unknown;
    name?: string;
    message?: string;
    cause?: { code?: string };
    retryAfter?: string;
    headers?: Headers | Record<string, string>;
  };
  const status =
    typeof e?.status === "number" &&
    Number.isInteger(e.status) &&
    e.status >= 400 &&
    e.status <= 599
      ? e.status
      : undefined;
  const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
  const network =
    ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED"].includes(
      e?.cause?.code || "",
    ) ||
    (e instanceof TypeError && e.message === "fetch failed");
  const header =
    e?.retryAfter ||
    (e?.headers instanceof Headers
      ? e.headers.get("retry-after") || undefined
      : e?.headers?.["retry-after"]);
  return {
    status: timeout ? status || 504 : status,
    retryable:
      status !== undefined ? transientStatus(status) : timeout || network,
    header,
  };
}
export async function retryGeneration<T>(
  call: (attempt: {
    signal: AbortSignal;
    timeoutMs: number;
    number: number;
  }) => Promise<T>,
  options: {
    signal?: AbortSignal;
    clock?: RetryClock;
    policy?: Partial<RetryPolicy>;
    deadlineAt?: number;
  } = {},
): Promise<T> {
  const clock = options.clock || systemClock;
  const policy = { ...generationPolicy, ...options.policy };
  const start = clock.now();
  const deadline = Math.min(
    start + policy.deadlineMs,
    options.deadlineAt ?? Infinity,
  );
  let attempts = 0,
    lastStatus: number | undefined;
  while (attempts < policy.maxAttempts) {
    options.signal?.throwIfAborted();
    const remaining = deadline - clock.now();
    if (remaining <= 0)
      throw new GenerationFailure(
        lastStatus,
        attempts,
        clock.now() - start,
        true,
        true,
      );
    const timeoutMs = Math.min(policy.attemptTimeoutMs, remaining);
    const controller = new AbortController();
    let timer: unknown;
    attempts++;
    try {
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = clock.setTimer(() => {
          controller.abort();
          reject(
            Object.assign(new Error("Generation timed out"), {
              name: "TimeoutError",
              status: 504,
            }),
          );
        }, timeoutMs);
      });
      const result = await Promise.race([
        Promise.resolve().then(() =>
          call({
            signal: options.signal
              ? AbortSignal.any([controller.signal, options.signal])
              : controller.signal,
            timeoutMs,
            number: attempts,
          }),
        ),
        timeout,
      ]);
      if (clock.now() >= deadline)
        throw Object.assign(new Error("Generation deadline exceeded"), {
          name: "TimeoutError",
          status: 504,
        });
      return result;
    } catch (error) {
      options.signal?.throwIfAborted();
      const info = failureInfo(error);
      lastStatus = info.status;
      if (!info.retryable || attempts >= policy.maxAttempts)
        throw new GenerationFailure(
          info.status,
          attempts,
          clock.now() - start,
          info.retryable,
          clock.now() >= deadline,
        );
      const backoff =
        Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempts - 1)) *
        (0.5 + clock.random());
      const delay = Math.max(
        backoff,
        retryAfterMs(info.header, clock.wallNow()) || 0,
      );
      if (delay >= deadline - clock.now())
        throw new GenerationFailure(
          info.status,
          attempts,
          clock.now() - start,
          true,
          true,
        );
      // A completed attempt is never replayed at the agent/tool layer.
      clock.clearTimer(timer);
      timer = undefined;
      await clock.sleep(delay, options.signal);
    } finally {
      if (timer !== undefined) clock.clearTimer(timer);
    }
  }
  throw new GenerationFailure(lastStatus, attempts, clock.now() - start, true);
}

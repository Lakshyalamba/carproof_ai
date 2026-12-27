import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from "@google/genai";
import {
  retryGeneration,
  type RetryClock,
  type RetryPolicy,
} from "./generation-retry";
export interface GenerationClient {
  models: {
    generateContent(
      body: GenerateContentParameters,
    ): Promise<GenerateContentResponse>;
  };
}
export function createGenerator(
  options: {
    client?: GenerationClient;
    clock?: RetryClock;
    policy?: Partial<RetryPolicy>;
    fetch?: typeof fetch;
  } = {},
) {
  return async (
    body: unknown,
    context: {
      signal?: AbortSignal;
      deadlineAt?: number;
      isActive?: () => Promise<boolean>;
    } = {},
  ) => {
    let retryAfter: string | undefined;
    if (!options.client && !process.env.GEMINI_API_KEY)
      throw Error("GEMINI_API_KEY is required");
    const client =
      options.client ||
      new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          // The wrapper owns retries and the overall deadline; SDK retries must not multiply them.
          retryOptions: { attempts: 1 },
          fetch: async (url, init) => {
            const response = await (options.fetch || fetch)(url, init);
            retryAfter = response.headers.get("retry-after") || undefined;
            return response;
          },
        },
      });
    return retryGeneration(
      async ({ signal, timeoutMs }) => {
        retryAfter = undefined;
        if (context.isActive && !(await context.isActive()))
          throw Object.assign(Error("Extraction cancelled"), { status: 410 });
        if (
          signal.aborted ||
          (context.deadlineAt !== undefined &&
            (options.clock?.now() ?? performance.now()) >= context.deadlineAt)
        )
          throw Object.assign(Error("Generation deadline exceeded"), {
            name: "AbortError",
            status: 504,
          });
        try {
          const request = structuredClone(body) as GenerateContentParameters;
          request.config = {
            ...request.config,
            abortSignal: signal,
            httpOptions: {
              ...request.config?.httpOptions,
              timeout: timeoutMs,
              retryOptions: { attempts: 1 },
            },
          };
          return await client.models.generateContent(request);
        } catch (error) {
          // The SDK discards HTTP headers when constructing ApiError. Retain only Retry-After locally.
          if (retryAfter)
            throw {
              status: (error as { status?: number }).status,
              name: (error as Error).name,
              retryAfter,
            };
          throw error;
        }
      },
      {
        signal: context.signal,
        clock: options.clock,
        policy: options.policy,
        deadlineAt: context.deadlineAt,
      },
    );
  };
}
export const generate = createGenerator();

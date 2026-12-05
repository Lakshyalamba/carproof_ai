// Explicit local UI harness. No fault flags, fake results or simulation routes in the normal app.
process.env.DEMO_MODE = "true";
const { createApp } = await import("../server/app");
const { runAnswer } = await import("../server/agent");
const { createGenerator } = await import("../server/generation");
const { read } = await import("../server/store");
const { findings } = await import("../server/domain");
const { retrieve, loadReferences } = await import("../server/retrieval");
let failedOnce = false;
const app = createApp({
  answerCase: async (c, question) => {
    const evidence = async () => {
      const s = await read();
      const documents = s.documents.filter((d) => d.caseId === c.id);
      return { documents, findings: findings(documents) };
    };
    const search = (vehicle: typeof c, q: string) =>
      retrieve(vehicle, q, {
        mode: "demo",
        blockers: () => [],
        fixtures: loadReferences,
        variants: async () => [],
        embed: async () => [],
        aggregate: async () => [],
      });
    const failThisQuestion = !failedOnce;
    failedOnce = true;
    const generate = createGenerator({
      policy: {
        baseDelayMs: 10,
        maxDelayMs: 20,
        attemptTimeoutMs: 500,
        deadlineMs: 1000,
      },
      client: {
        models: {
          generateContent: async (body) => {
            if ((body.contents as unknown[]).length === 1)
              return {
                candidates: [
                  {
                    content: {
                      role: "model",
                      parts: [
                        {
                          functionCall: {
                            name: "get_case_evidence",
                            args: { caseId: c.id },
                          },
                        },
                        {
                          functionCall: {
                            name: "search_maintenance_reference",
                            args: { caseId: c.id, query: question },
                          },
                        },
                      ],
                    },
                  },
                ],
              } as any;
            throw Object.assign(new Error("Simulated unavailable provider"), {
              status: 503,
            });
          },
        },
      },
    });
    const result = await runAnswer(c, question, {
      mode: failThisQuestion ? "live" : "demo",
      blockers: () => [],
      evidence,
      search,
      complete: generate,
      parts: async () => ({}),
    });
    return {
      ...result,
      mode: "SIMULATED 503 / recovery UI check · not live verification",
      executionMode: "demo" as const,
      trace: { ...result.trace, executionMode: "demo" as const },
      simulated: true,
    };
  },
});
const port = Number(process.env.PORT || 3001);
app.listen(port, "127.0.0.1", () =>
  console.log(
    `SIMULATED ONLY: http://127.0.0.1:${port}. First question exhausts 503 retries; Retry question returns a labeled fixture answer. No Gemini calls.`,
  ),
);

export {};

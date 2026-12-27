import { lstatSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export const geminiAttemptLimit = 10;
const geminiHost = "generativelanguage.googleapis.com";

export class GeminiBudgetExceeded extends Error {
  readonly status = 403;
  constructor() {
    super("The staging Gemini request budget is exhausted");
    this.name = "GeminiBudgetExceeded";
  }
}

export function budgetGeminiFetch(
  runDirectory: string,
  transport: typeof fetch,
): typeof fetch {
  if (!isAbsolute(runDirectory))
    throw Error("Use an absolute staging Gemini budget directory");
  const directory = lstatSync(runDirectory);
  if (!directory.isDirectory() || (directory.mode & 0o077) !== 0)
    throw Error("Use an existing private staging Gemini budget directory");

  function reserveAttempt() {
    // Each mkdir is exclusive across processes. Never remove a reservation,
    // even if dispatch fails or a process exits before receiving a response.
    for (let attempt = 1; attempt <= geminiAttemptLimit; attempt++) {
      try {
        mkdirSync(join(runDirectory, `attempt-${attempt}`), { mode: 0o700 });
        return;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    throw new GeminiBudgetExceeded();
  }

  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== geminiHost) return transport(input, init);
    if (url.protocol !== "https:" || url.port)
      throw Error("Use the default HTTPS Gemini API endpoint");
    reserveAttempt();
    // A redirect could otherwise issue a second request from one reservation.
    return transport(input, { ...init, redirect: "error" });
  };
}

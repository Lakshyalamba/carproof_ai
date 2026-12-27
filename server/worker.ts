import { limits } from "./pdf-resources";
import { pool } from "./database";
import { demo } from "./workspace";
import { PostgresJobs, runExtractionJob } from "./jobs";
import { PostgresCleanup } from "./deletion";
const wakeups = new Set<() => void>();
export function notifyWorkers() {
  for (const wake of [...wakeups]) wake();
}
export function startWorkers() {
  if (demo) return async () => {};
  if (!pool) throw Error("DATABASE_URL is required for workers");
  const count = limits.jobs;
  const queue = new PostgresJobs(pool),
    cleanup = new PostgresCleanup(pool);
  let stopped = false;
  const pause = (ms: number) =>
    new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        wakeups.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      timer.unref();
      wakeups.add(wake);
    });
  const loop = async (work: () => Promise<boolean>) => {
    let idle = 1000;
    while (!stopped) {
      try {
        if (await work()) {
          idle = 1000;
          continue;
        }
      } catch {
        console.error(
          "Background work temporarily unavailable; queued work remains recoverable.",
        );
      }
      idle = Math.min(30000, idle * 2);
      if (!stopped) await pause(idle);
    }
  };
  const workers = Array.from({ length: count }, () =>
    loop(async () => {
      const job = await queue.claim();
      if (!job) return false;
      await runExtractionJob(queue, job);
      return true;
    }),
  );
  workers.push(
    loop(async () => {
      const job = await cleanup.claim();
      if (!job) return false;
      await cleanup.process(job);
      return true;
    }),
  );
  return async () => {
    stopped = true;
    notifyWorkers();
    await Promise.all(workers);
  };
}

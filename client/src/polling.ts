// Serial, visibility-aware scheduler. Actions coalesce into a full refresh;
// timers request only lightweight progress and stop when run returns false.
export function createPoller(options: {
  run: (full: boolean, signal: AbortSignal) => Promise<boolean>;
  visible: () => boolean;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (timer: unknown) => void;
  interval?: number | (() => number);
}) {
  const schedule = options.schedule || ((fn, ms) => setTimeout(fn, ms));
  const cancel =
    options.cancel ||
    ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  let stopped = false,
    running = false,
    fullRequested = false,
    active = false;
  let timer: unknown, controller: AbortController | undefined;
  const waiters: (() => void)[] = [];
  let currentWaiters: (() => void)[] = [];
  const clear = () => {
    if (timer !== undefined) cancel(timer);
    timer = undefined;
  };
  async function pump(full = false) {
    if (stopped || running || !options.visible()) return;
    running = true;
    clear();
    const fullRun = full || fullRequested;
    fullRequested = false;
    currentWaiters = fullRun ? waiters.splice(0) : [];
    controller = new AbortController();
    try {
      active = await options.run(fullRun, controller.signal);
    } catch {
      active = true;
    } finally {
      // Transport errors back off; run owns user-facing messages.
      running = false;
      for (const done of currentWaiters.splice(0)) done();
      if (!stopped && fullRequested && options.visible()) void pump(true);
      else if (!stopped && active && options.visible())
        timer = schedule(
          () => {
            void pump();
          },
          typeof options.interval === "function"
            ? options.interval()
            : options.interval || 5000,
        );
    }
  }
  return {
    refresh() {
      if (stopped) return Promise.resolve();
      fullRequested = true;
      clear();
      const done = new Promise<void>((resolve) => waiters.push(resolve));
      void pump(true);
      return done;
    },
    visibilityChanged() {
      clear();
      if (!options.visible()) controller?.abort();
      else {
        fullRequested = true;
        void pump(true);
      }
    },
    stop() {
      stopped = true;
      clear();
      controller?.abort();
      for (const done of currentWaiters.splice(0)) done();
      for (const done of waiters.splice(0)) done();
    },
  };
}

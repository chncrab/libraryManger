type Timer = ReturnType<typeof setTimeout>;

export function nasPollInterval(busy: boolean, foreground: boolean): number {
  return busy ? 3_000 : foreground ? 15_000 : 60_000;
}

export function makePollSchedule(
  run: () => Promise<boolean>,
  interval: () => number,
  random: () => number = Math.random,
): { reschedule(): void; trigger(): Promise<void>; stop(): void } {
  let timer: Timer | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;
  let failures = 0;
  let backoffUntil: number | undefined;

  function clearTimer(): void {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  }

  function armAt(at: number): void {
    clearTimer();
    if (stopped || running) {
      return;
    }

    timer = setTimeout(() => {
      timer = undefined;
      if (!stopped && !running) {
        void startRun();
      }
    }, Math.max(0, at - Date.now()));
    timer.unref();
  }

  function armFailure(): void {
    const base = Math.min(60_000, 5_000 * 2 ** Math.min(failures, 4));
    failures += 1;

    const delay = Math.min(60_000, base * (0.85 + random() * 0.3));
    backoffUntil = Date.now() + delay;
    armAt(backoffUntil);
  }

  function startRun(): Promise<void> {
    if (stopped) {
      return Promise.resolve();
    }
    if (running) {
      return running;
    }

    clearTimer();
    backoffUntil = undefined;

    let resolveRun!: () => void;
    const promise = new Promise<void>((resolve) => {
      resolveRun = resolve;
    });
    running = promise;

    void (async () => {
      let success = false;
      try {
        success = (await run()) === true;
      } catch {
        success = false;
      }

      running = undefined;

      if (!stopped) {
        if (success) {
          failures = 0;
          backoffUntil = undefined;
          armAt(Date.now() + interval());
        } else {
          armFailure();
        }
      }

      resolveRun();
    })();

    return promise;
  }

  function reschedule(): void {
    if (stopped) {
      return;
    }

    clearTimer();
    if (running) {
      return;
    }

    armAt(backoffUntil ?? Date.now() + interval());
  }

  function trigger(): Promise<void> {
    if (running) {
      clearTimer();
      return running;
    }
    if (stopped) {
      return Promise.resolve();
    }

    clearTimer();
    return startRun();
  }

  function stop(): void {
    stopped = true;
    clearTimer();
  }

  reschedule();

  return { reschedule, trigger, stop };
}

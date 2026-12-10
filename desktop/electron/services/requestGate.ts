import { setTimeout as delay } from 'node:timers/promises';

/**
 * Rejection thrown when the gate is in (or enters) a cooldown window.
 * `until` is the absolute timestamp on the gate's `now()` clock.
 */
export class RequestCooldownError extends Error {
  readonly until: number;

  constructor(until: number) {
    super(`Request gate is cooling down until ${until}`);
    this.name = 'RequestCooldownError';
    this.until = until;
    Object.setPrototypeOf(this, RequestCooldownError.prototype);
  }
}

export type RequestGateWait = (ms: number, signal: AbortSignal) => Promise<void>;

export interface RequestGateOptions {
  /** Minimum delay between the start of one task and the start of the next. */
  gapMs: number;
  /** Injectable clock returning epoch milliseconds. Defaults to `Date.now`. */
  now?: () => number;
  /** Injectable sleep used for the gap. Defaults to an abortable `node:timers/promises` timer. */
  wait?: RequestGateWait;
}

export interface RequestGate {
  /** Extend the cooldown to at least `timestamp`. Never shortens an active cooldown. */
  pauseUntil(timestamp: number): void;
  run<T>(signal: AbortSignal, work: () => Promise<T>, minimumGapMs?: number): Promise<T>;
}

const defaultWait: RequestGateWait = (ms, signal) => delay(ms, undefined, { signal });

function abortReason(signal: AbortSignal): unknown {
  const { reason } = signal;
  if (reason !== undefined) return reason;
  const error = new Error('This operation was aborted');
  error.name = 'AbortError';
  return error;
}

export function createRequestGate(options: RequestGateOptions): RequestGate {
  const { gapMs } = options;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? defaultWait;

  let lastStart: number | null = null;
  let cooldownUntil = Number.NEGATIVE_INFINITY;

  const queue: Array<() => void> = [];
  let busy = false;

  const activeCooldown = (): number | null => {
    const current = now();
    return cooldownUntil > current ? cooldownUntil : null;
  };

  const releaseSlot = (): void => {
    const next = queue.shift();
    if (next) next();
    else busy = false;
  };

  // Serializes the whole task (not just its start). Aborted while queued, the
  // ticket leaves the queue so later callers keep moving.
  const acquire = (signal: AbortSignal): Promise<() => void> =>
    new Promise<() => void>((resolve, reject) => {
      let settled = false;

      function onAbort(): void {
        if (settled) return;
        const index = queue.indexOf(grant);
        if (index === -1) return;
        queue.splice(index, 1);
        settled = true;
        reject(abortReason(signal));
      }

      function grant(): void {
        if (settled) return;
        if (signal.aborted) {
          settled = true;
          reject(abortReason(signal));
          // The slot was handed to us; pass it on instead of stalling.
          releaseSlot();
          return;
        }
        settled = true;
        signal.removeEventListener('abort', onAbort);
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          releaseSlot();
        });
      }

      signal.addEventListener('abort', onAbort, { once: true });

      if (busy) {
        queue.push(grant);
      } else {
        busy = true;
        grant();
      }
    });

  const run = async <T>(signal: AbortSignal, work: () => Promise<T>, minimumGapMs = gapMs): Promise<T> => {
    if (signal.aborted) throw abortReason(signal);

    const entryCooldown = activeCooldown();
    if (entryCooldown !== null) throw new RequestCooldownError(entryCooldown);

    const release = await acquire(signal);
    try {
      if (signal.aborted) throw abortReason(signal);

      // Cooldown may have been introduced while this task waited for its slot.
      const queuedCooldown = activeCooldown();
      if (queuedCooldown !== null) throw new RequestCooldownError(queuedCooldown);

      if (lastStart !== null) {
        const remaining = lastStart + Math.max(gapMs, minimumGapMs) - now();
        if (remaining > 0) {
          try {
            await wait(remaining, signal);
          } catch (error) {
            if (signal.aborted) throw abortReason(signal);
            throw error;
          }
          if (signal.aborted) throw abortReason(signal);

          const gapCooldown = activeCooldown();
          if (gapCooldown !== null) throw new RequestCooldownError(gapCooldown);
        }
      }

      if (signal.aborted) throw abortReason(signal);

      lastStart = now();
      return await work();
    } finally {
      release();
    }
  };

  const pauseUntil = (timestamp: number): void => {
    if (timestamp > cooldownUntil) cooldownUntil = timestamp;
  };

  return { pauseUntil, run };
}

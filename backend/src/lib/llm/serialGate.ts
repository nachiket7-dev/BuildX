import { waitAbortable } from './providerFailure';

/**
 * Race any promise against an optional AbortSignal and always detach the listener
 * once settled so long-lived signals do not leak listeners.
 */
function raceWithAbort(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('Aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/**
 * Strict FIFO serialization gate with optional inter-request spacing and
 * post-request cooldown. Aborting while queued releases this waiter's gate
 * without allowing subsequent callers to bypass the currently active holder.
 */
export function createSerialGate(options: { minIntervalMs?: number; releaseDelayMs?: number } = {}) {
  const minIntervalMs = options.minIntervalMs ?? 0;
  const releaseDelayMs = options.releaseDelayMs ?? 0;
  let tail: Promise<void> = Promise.resolve();
  let lastDispatchAt = 0;

  return async function acquire(signal?: AbortSignal): Promise<() => Promise<void>> {
    signal?.throwIfAborted();
    let released = false;
    let resolveSelf!: () => void;
    const selfDone = new Promise<void>((resolve) => {
      resolveSelf = () => {
        if (!released) {
          released = true;
          resolve();
        }
      };
    });

    const prev = tail;
    // Keep previous active holders ahead of future waiters even if this waiter aborts early.
    tail = prev.then(() => selfDone, () => selfDone);

    try {
      await raceWithAbort(prev, signal);
      if (minIntervalMs > 0) {
        const waitMs = Math.max(0, lastDispatchAt + minIntervalMs - Date.now());
        await waitAbortable(waitMs, signal);
        lastDispatchAt = Date.now();
      }
    } catch (error) {
      resolveSelf();
      throw error;
    }

    return async () => {
      try {
        if (releaseDelayMs > 0) {
          await waitAbortable(releaseDelayMs).catch(() => {});
        }
      } finally {
        resolveSelf();
      }
    };
  };
}

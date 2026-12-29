import { sleep } from './durableJobs';
import { request } from './request';

/** About two minutes without an answer, which covers a server that is restarting. */
const MAX_FAILED_POLLS = 40;

/** The server's final word on a run, as opposed to a connection that broke. */
export class RunEnded extends Error {
  constructor(message: string, readonly stopped = false) { super(message); }
}

/** Asks for the state of a run until `read` returns its result. Short interruptions are waited out. */
export async function followRun<T>(
  path: () => string,
  read: (run: any) => T | undefined,
  { gone, lost }: { gone: string; lost: string },
  signal: AbortSignal,
  pollMs: number,
): Promise<T> {
  for (let failures = 0; ;) {
    signal.throwIfAborted();
    const response = await request(path(), { signal }).catch(() => null);
    signal.throwIfAborted();
    if (response?.status === 404) throw new RunEnded(gone);
    if (response?.status === 401) throw new Error('Your session has ended. Sign in again to see the result.');
    const run = response?.ok ? await response.json().catch(() => null) : null;
    if (run) {
      failures = 0;
      const result = read(run);
      if (result !== undefined) return result;
    } else if (++failures >= MAX_FAILED_POLLS) {
      throw new Error(lost);
    }
    await sleep(pollMs, signal);
  }
}

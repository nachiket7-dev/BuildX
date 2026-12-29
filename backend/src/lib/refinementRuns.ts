import type { Blueprint } from './types';

export type RefinementState =
  | { status: 'running' }
  | { status: 'completed'; data: Blueprint }
  | { status: 'failed'; error: string }
  | { status: 'cancelled' };

interface RefinementRun {
  state: RefinementState;
  controller: AbortController;
  ended: Promise<void>;
}

/** A finished run can be collected this long, for example after a lost connection. */
const KEEP_MS = 15 * 60_000;
const runs = new Map<string, RefinementRun>();
const keyOf = (userId: string, runId: string) => `${userId}:${runId}`;

function addRun(key: string, state: RefinementState): RefinementRun {
  const run = { state, controller: new AbortController(), ended: Promise.resolve() };
  runs.set(key, run);
  return run;
}

const forgetLater = (key: string) => void setTimeout(() => runs.delete(key), KEEP_MS).unref();

/**
 * Carries out a refinement apart from the request that asked for it, so that neither a long
 * wait nor a lost connection affects it. The browser chooses the id: sending the same request
 * twice starts it once. Runs live in this process, and a restart of the server ends them.
 */
export function startRefinement(
  userId: string,
  runId: string,
  work: (signal: AbortSignal) => Promise<Blueprint>,
  describeFailure: (error: unknown) => string,
): void {
  const key = keyOf(userId, runId);
  if (runs.has(key)) return;
  const run = addRun(key, { status: 'running' });
  run.ended = work(run.controller.signal)
    .then(
      (data) => { run.state = { status: 'completed', data }; },
      (error) => {
        run.state = run.controller.signal.aborted
          ? { status: 'cancelled' }
          : { status: 'failed', error: describeFailure(error) };
      },
    )
    .finally(() => forgetLater(key));
}

export const refinementState = (userId: string, runId: string): RefinementState | undefined =>
  runs.get(keyOf(userId, runId))?.state;

/** Stops a refinement. If its request is still on the way, it will not start. */
export async function stopRefinement(userId: string, runId: string): Promise<RefinementState> {
  const key = keyOf(userId, runId);
  const run = runs.get(key);
  if (!run) {
    forgetLater(key);
    return addRun(key, { status: 'cancelled' }).state;
  }
  run.controller.abort();
  await run.ended;
  return run.state;
}

/** Stops every refinement of a person. */
export function stopRefinementsOf(userId: string): void {
  for (const [key, { controller }] of runs) if (key.startsWith(keyOf(userId, ''))) controller.abort();
}

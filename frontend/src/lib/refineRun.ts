import { jobProgressLabel } from './durableJobs';
import { followRun, RunEnded } from './followRun';
import { currentJobClient, queuedJobsEnabled } from './jobClient';
import { messageOf, refusalOf, request } from './request';
import { runSpecJob, stopSpecJob } from './specJobs';
import type { Blueprint } from './types';

const URL_PATH = '/api/blueprint/refine';
const POLL_MS = 2000;

/** The running change of a project, remembered for this tab so that a reload can pick it up. */
const slot = (blueprintId: string) => `buildx_refinement_${blueprintId}`;

export interface RefineRequest {
  blueprintId: string;
  message: string;
  model?: string;
}

async function waitForResult(runId: string, signal: AbortSignal, pollMs: number): Promise<Blueprint> {
  return followRun<Blueprint>(
    () => `${URL_PATH}/${runId}`,
    (run) => {
      if (run.status === 'completed') return run.data;
      if (run.status === 'cancelled') throw new RunEnded('Stopped. Your blueprint was not changed.', true);
      if (run.status === 'failed') throw new RunEnded(run.error || 'The change could not be made. Please try again.');
      return undefined;
    },
    {
      gone: 'The server no longer knows about this change, for example because it restarted. Reload the page to see the latest saved version.',
      lost: 'The connection to the server was lost. The change may still be saved: reload the page to check.',
    },
    signal,
    pollMs,
  );
}

/** Waits for a run and forgets it once the server has said how it ended. */
async function finish(blueprintId: string, result: Promise<Blueprint>): Promise<Blueprint> {
  try {
    const blueprint = await result;
    sessionStorage.removeItem(slot(blueprintId));
    return blueprint;
  } catch (error) {
    if (error instanceof RunEnded) sessionStorage.removeItem(slot(blueprintId));
    throw error;
  }
}

/** Asks for a change to a blueprint and waits for the result. Leaving the page does not stop the change. */
export async function refineBlueprint(
  { blueprintId, message, model }: RefineRequest,
  signal: AbortSignal,
  onProgress: (status: string) => void,
  pollMs = POLL_MS,
): Promise<Blueprint> {
  if (queuedJobsEnabled) return runSpecJob(blueprintId, 'refine', message, model, signal, onProgress);
  const runId = crypto.randomUUID();
  sessionStorage.setItem(slot(blueprintId), runId);
  const start = async () => {
    const response = await request(URL_PATH, {
      method: 'POST',
      body: JSON.stringify({ id: blueprintId, message, model, runId }),
      signal,
    }).catch((error) => {
      signal.throwIfAborted();
      throw new RunEnded(messageOf(error));
    });
    if (!response.ok) throw new RunEnded((await refusalOf(response)).message);
    const body = await response.json().catch(() => null);
    // A server from before background runs answers with the result itself.
    return (body?.data as Blueprint | undefined) ?? waitForResult(runId, signal, pollMs);
  };
  return finish(blueprintId, start());
}

/** Picks up a change that was still running when the page was left, or returns null if there is none. */
export function resumeRefinement(
  blueprintId: string,
  signal: AbortSignal,
  onProgress: (status: string) => void,
  pollMs = POLL_MS,
): Promise<Blueprint> | null {
  if (queuedJobsEnabled) {
    const client = currentJobClient();
    const scope = `spec:${blueprintId}`;
    const record = client.pending(scope);
    return record && client
      .watch<{ id: string; data: Blueprint }>(scope, record, signal, (job) => onProgress(jobProgressLabel(job)))
      .then((result) => {
        client.forget(scope, record);
        return result.data;
      });
  }
  const runId = sessionStorage.getItem(slot(blueprintId));
  return runId ? finish(blueprintId, waitForResult(runId, signal, pollMs)) : null;
}

/** Asks the server to stop a change. The change itself then reports how it ended. */
export async function stopRefinement(blueprintId: string): Promise<void> {
  if (queuedJobsEnabled) return stopSpecJob(blueprintId);
  const runId = sessionStorage.getItem(slot(blueprintId));
  if (!runId) return;
  const response = await request(`${URL_PATH}/${runId}`, { method: 'DELETE' }).catch(() => null);
  if (!response?.ok) throw new Error('Could not stop this change. Please try again.');
}

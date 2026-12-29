import { touchRun, type AgentRun } from './store';

const RUN_LIMIT_MS = 8 * 60_000;
export const CANCELLED_BY_USER = 'Run cancelled by user';
export const RUN_TIME_LIMIT = 'Run deadline exceeded';
const active = new Map<string, { run: AgentRun; controller: AbortController }>();

/** The stop switch of a run that is working in this process, if there is one. */
export const activeRunController = (id: string): AbortController | undefined => active.get(id)?.controller;

/** A run that is working in this process. It knows more than its saved version. */
export const activeRun = (id: string): AgentRun | undefined => active.get(id)?.run;

/**
 * Stops the runs of a person, or only those on one of their projects, and waits until they have
 * written their last word. One that hangs is not waited for longer than `limitMs`.
 */
export async function stopRunsOf(userId: string, blueprintId?: string, limitMs = 5000): Promise<void> {
  const theirs = () => [...active.values()].filter(({ run }) => run.userId === userId && (!blueprintId || run.blueprintId === blueprintId));
  for (const { controller } of theirs()) controller.abort(new Error(CANCELLED_BY_USER));
  for (const end = Date.now() + limitMs; theirs().length && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
}

export function abortAllActiveAgentRuns(): void {
  for (const { controller } of active.values()) {
    try { controller.abort(new Error('Server shutting down')); } catch {}
  }
}

/**
 * Looks after a saved run while it works: marks it alive every second, and stops it when
 * its owner cancels (from any process) or the time limit passes. A closed browser does
 * not stop it. Call the returned function once the run has ended.
 */
export function superviseRun(run: AgentRun, controller: AbortController, onHeartbeat: () => void, limitMs = RUN_LIMIT_MS): () => void {
  active.set(run.id, { run, controller });
  const deadline = setTimeout(() => controller.abort(new Error(RUN_TIME_LIMIT)), limitMs);
  let polling = false;
  let failures = 0;
  const heartbeat = setInterval(async () => {
    if (polling || run.status !== 'running') return;
    polling = true;
    try {
      if (await touchRun(run.id)) controller.abort(new Error(CANCELLED_BY_USER));
      failures = 0;
      run.updatedAt = new Date().toISOString();
      onHeartbeat();
    } catch (error: any) {
      failures += 1;
      console.warn(`[Agent] Run heartbeat persistence failed (${failures}/5):`, error?.message || error);
      if (failures >= 5) controller.abort(new Error('Run persistence unavailable'));
    } finally { polling = false; }
  }, 1000);
  return () => {
    clearTimeout(deadline);
    clearInterval(heartbeat);
    active.delete(run.id);
  };
}

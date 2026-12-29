import { generateCodeStream, type SSEEvent } from './api';
import { jobProgressLabel } from './durableJobs';
import { followRun, RunEnded } from './followRun';
import { currentJobClient, queuedJobsEnabled } from './jobClient';
import { request } from './request';
import type { StagedChange } from './stagedChanges';

// The server allows 60 agent requests a minute, and a followed run is not the only one asking.
const POLL_MS = 3000;

export interface GenerationResult {
  filesGenerated?: number;
  /** What to know about an app that is not as the AI should have written it. The next generation goes on with it. */
  note?: string;
  /** Some files are still to be written. */
  unfinished?: boolean;
  /** What the compiler says about the code, and whether it is all fine. */
  problems?: string[];
  checksPassed?: boolean;
  /** Missing when the files were saved straight into an empty workspace. */
  stagedDiffs?: Record<string, StagedChange>;
  /** Files to review that someone edited while the code was generated. */
  editedMeanwhile?: string[];
}

export interface GenerationOptions {
  model?: string;
  /** Writes everything again instead of going on with what an earlier generation left. */
  restart?: boolean;
}

export interface GenerationHandlers {
  /** The server has the run, and it is going. The time is known for one that was found again. */
  onStarted: (runId: string, elapsedMs?: number) => void;
  onEvent: (event: string, data: any) => void;
}

const FAILED = 'Code generation failed. Please try again.';
export const CONNECTION_LOST = 'The connection to the server was lost. The generation may still be running: try again to check on it.';

/** Queued jobs are listed as "job:<id>", next to the runs that the server carries out itself. */
const jobIdOf = (runId: string) => (runId.startsWith('job:') ? runId.slice(4) : null);
const jobScope = (blueprintId: string) => `workspace:${blueprintId}`;

/** Waits for a saved run to end, wherever it was started from. */
export async function followGeneration(
  blueprintId: string,
  runId: string,
  signal: AbortSignal,
  { onStarted, onEvent }: GenerationHandlers,
  pollMs = POLL_MS,
): Promise<GenerationResult> {
  const jobId = jobIdOf(runId);
  let started = false;
  let seen = 0;
  return followRun<GenerationResult>(
    () => `/api/agent/${blueprintId}/${jobId ? `jobs/${jobId}` : `runs/${runId}?after=${seen}`}`,
    (run) => {
      const ended = run.status !== 'running' && run.status !== 'queued';
      if (ended && jobId) currentJobClient().acknowledge(jobScope(blueprintId), jobId);
      if (!ended && !started) onStarted(runId, run.elapsedMs);
      started = true;
      // Also those of a run that is over: they tell what it left behind.
      for (const item of (run.events ?? []) as Array<{ sequence: number; event: string; data: unknown }>) {
        seen = Math.max(seen, item.sequence);
        onEvent(item.event, item.data);
      }
      if (run.status === 'completed') return run.result ?? {};
      if (run.status === 'interrupted') throw new RunEnded('The server restarted during the generation. You can continue at any time.');
      if (ended) throw new RunEnded(run.error || FAILED, run.status === 'cancelled');
      return undefined;
    },
    { gone: 'This generation is no longer available. Please start it again.', lost: CONNECTION_LOST },
    signal,
    pollMs,
  );
}

/** Reads a live run. Resolves to null when the connection closed before the run ended. */
async function readRun(events: AsyncIterable<SSEEvent>, handlers: GenerationHandlers): Promise<GenerationResult | null> {
  for await (const { event, data } of events) {
    const payload = data as any;
    if (event === 'run_started') handlers.onStarted(payload.runId);
    else if (event === 'codegen_done') return payload ?? {};
    else if (event === 'error') throw new RunEnded(payload?.error || payload?.message || FAILED, Boolean(payload?.cancelled));
    else handlers.onEvent(event, payload);
  }
  return null;
}

/** Starts a generation and waits for its result, also when the connection drops on the way. */
export async function startGeneration(
  blueprintId: string,
  options: GenerationOptions,
  signal: AbortSignal,
  handlers: GenerationHandlers,
  pollMs = POLL_MS,
): Promise<GenerationResult> {
  if (queuedJobsEnabled) return runQueuedGeneration(blueprintId, options.model, signal, handlers);
  let runId = '';
  try {
    const result = await readRun(generateCodeStream(blueprintId, options, signal), {
      ...handlers,
      onStarted: (id) => { runId = id; handlers.onStarted(id); },
    });
    if (result) return result;
  } catch (error) {
    if (signal.aborted || error instanceof RunEnded || !runId) throw error;
  }
  if (!runId) throw new Error('The connection closed before the code was ready. Please try again.');
  return followGeneration(blueprintId, runId, signal, handlers, pollMs);
}

/** Asks the server to stop. The run itself then reports that it ended. */
export async function stopGeneration(blueprintId: string, runId: string): Promise<void> {
  if (queuedJobsEnabled) {
    const client = currentJobClient();
    const record = client.pending(jobScope(blueprintId));
    if (record) await client.stop(jobScope(blueprintId), record);
    return;
  }
  const response = await request(`/api/agent/${blueprintId}/runs/${runId}/cancel`, { method: 'POST' });
  // 409: it had already ended, so its result is on the way.
  if (!response.ok && response.status !== 409) throw new Error('Could not stop the generation. Please try again.');
}

async function runQueuedGeneration(
  blueprintId: string,
  model: string | undefined,
  signal: AbortSignal,
  { onStarted, onEvent }: GenerationHandlers,
): Promise<GenerationResult> {
  const client = currentJobClient();
  const scope = jobScope(blueprintId);
  const record = client.begin(scope, `/api/agent/${blueprintId}/jobs`, {
    kind: 'codegen',
    prompt: 'Implement the complete application described by the saved blueprint. Preserve existing working behavior, validate the application and return reviewed file changes.',
    ...(model ? { model } : {}),
  });
  onStarted(`job:${await client.submit(scope, record, signal)}`);
  const result = await client.watch<GenerationResult>(scope, record, signal, (job) => onEvent('thinking', { step: jobProgressLabel(job) }));
  client.forget(scope, record);
  return result;
}

const CHECKS: Record<string, string> = { typecheck: 'Type check', build: 'Build', test: 'Tests', security: 'Security check' };
const EDITS: Record<string, string> = { apply_patch: 'Writing', replace_file: 'Writing', delete_file: 'Removing' };

/** What a progress event means to the person waiting, or null if it is not worth showing. */
export function describeStep(event: string, data: any): string | null {
  switch (event) {
    case 'thinking':
      // Sent before every AI call; what happened last says more.
      return data?.step && !/^Inspecting results/.test(data.step) ? String(data.step).slice(0, 160) : null;
    case 'agent_plan':
      return data?.plan?.length ? `Planned ${data.plan.length} steps` : null;
    case 'tool_result':
      return EDITS[data?.tool] && data.path ? `${EDITS[data.tool]} ${data.path}` : null;
    case 'agent_model_attempt':
      if (data?.stage === 'INDEPENDENT_REVIEW' && data.outcome === 'succeeded') return 'Reviewing the code';
      return data?.outcome && !['succeeded', 'cancelled'].includes(data.outcome) ? 'The AI model did not answer. Trying another one' : null;
    case 'validation':
      return data?.status === 'passed' || data?.status === 'failed'
        ? `${CHECKS[data.kind] ?? 'Check'} ${data.status}${data.status === 'failed' ? '. Fixing it' : ''}`
        : null;
    default:
      return null;
  }
}

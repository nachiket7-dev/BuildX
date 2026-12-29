import { useCallback, useEffect, useRef, useState } from "react";
import { useVFS } from "../context/VFSContext";
import { useCodeGeneration } from "../context/CodeGenerationContext";
import { useAuth } from "../hooks/useAuth";
import { jobClient, queuedJobsEnabled } from "../lib/jobClient";
import { request } from "../lib/request";
import type { StagedChange } from "../lib/stagedChanges";
import { Button } from "./ui/Button";
import { ChevronRight } from "./ui/icons";

interface Run {
  id: string;
  requestKey?: string;
  prompt: string;
  status: string;
  updatedAt: string;
  nextAttemptAt?: string | null;
  resumable: boolean;
  /** Whether it left changes to review. Older servers do not say. */
  reviewable?: boolean;
  error?: string;
}
const STATUSES: Record<string, string> = {
  queued: "Waiting",
  running: "Working",
  completed: "Finished",
  failed: "Did not finish",
  cancelled: "Stopped",
  expired: "Expired",
};
export function AgentRunHistory({
  blueprintId,
  onResume,
}: {
  blueprintId: string;
  onResume: (runId: string, prompt: string) => void;
}) {
  const { user } = useAuth();
  const [runs, setRuns] = useState<Run[]>([]);
  const [error, setError] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const pending = useRef(new Set<string>());
  const restored = useRef(new Set<string>());
  const { stageChanges, isAgentExecuting, stagedDiffs, files } = useVFS();
  // The code generation shown at the top of the page delivers its own result.
  const { runId: generationId, status: generationStatus } = useCodeGeneration();
  const latest = useRef({ blueprintId, isAgentExecuting, stagedDiffs, files, generationId });
  latest.current = { blueprintId, isAgentExecuting, stagedDiffs, files, generationId };
  const restore = useCallback(
    async (runId: string) => {
      try {
        const [runResponse, filesResponse] = await Promise.all([
          request(`/api/agent/${blueprintId}/${runId.startsWith('job:') ? 'jobs/' + runId.slice(4) : 'runs/' + runId}`),
          request(`/api/blueprints/${blueprintId}/vfs`),
        ]);
        if (!runResponse.ok || !filesResponse.ok)
          throw new Error("The changes could not be loaded. Try again.");
        const run = await runResponse.json();
        // Reload may interrupt the submission before its response stores jobId.
        // The owned server result can acknowledge the original request key.
        if (runId.startsWith('job:') && user && run.status === 'completed')
          jobClient(user.id).acknowledge(`workspace:${blueprintId}`,runId.slice(4),run.requestKey);
        const current = (await filesResponse.json()).data.fileTree;
        const changes: Record<string, StagedChange> = run.result?.stagedDiffs || {};
        const diffs = Object.entries(changes);
        const state = latest.current;
        if (state.blueprintId !== blueprintId) return;
        if (state.isAgentExecuting || Object.keys(state.stagedDiffs).length)
          throw new Error("Accept or discard the open changes first.");
        if (diffs.some(([path, diff]) => (state.files[path] ?? "") !== diff.original))
          throw new Error("You edited files that this run changes. Its changes would overwrite your edits, so they are not shown.");
        if (
          diffs.some(([path, diff]) => (current[path] ?? "") !== diff.original)
        )
          throw new Error(
            "Your files changed since this run, so its changes no longer fit. Ask for them again.",
          );
        stageChanges(changes);
        restored.current.add(runId);
        setError("");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Recovery failed");
      }
    },
    [blueprintId, stageChanges, user],
  );
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const controller = new AbortController();
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await request(`/api/agent/${blueprintId}/runs`, { signal: controller.signal });
        if (!response.ok) throw new Error("Run history is unavailable");
        const data = await response.json();
        if (!Array.isArray(data.runs)) throw new Error("Run history returned an invalid response");
        if (queuedJobsEnabled) {
          const queued = await request(`/api/agent/${blueprintId}/jobs`, { signal: controller.signal });
          if (!queued.ok) throw new Error('Queued run history is unavailable');
          const queuedData = await queued.json();
          if (!Array.isArray(queuedData.runs)) throw new Error('Queued run history returned an invalid response');
          data.runs = [...queuedData.runs.map((run: Run) => ({...run,id:`job:${run.id}`,resumable:run.status==='queued'||run.status==='running'})), ...data.runs];
        }
        if (controller.signal.aborted) return;
        setRuns(data.runs);
        setError("");
        for (const run of data.runs as Run[]) {
          if (user && run.id.startsWith('job:') && (run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled' || run.status === 'expired')) {
            jobClient(user.id).acknowledge(`workspace:${blueprintId}`,run.id.slice(4),run.requestKey);
          }
          if (run.status === "running" || run.status === "queued") pending.current.add(run.id);
          if (run.id === latest.current.generationId) restored.current.add(run.id);
          if (
            !isAgentExecuting &&
            run.status === "completed" &&
            pending.current.has(run.id) &&
            !restored.current.has(run.id)
          ) {
            restored.current.add(run.id);
            await restore(run.id);
          }
        }
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : "Unable to load runs");
      } finally {
        busy = false;
      }
    };
    refreshRef.current = refresh;
    void refresh();
    return () => {
      controller.abort();
    };
  }, [blueprintId, isAgentExecuting, restore, user]);

  const cannotRestore =
    isAgentExecuting || ["checking", "running"].includes(generationStatus) || Object.keys(stagedDiffs).length > 0;
  const hasActiveRun = runs.some((run) => run.status === "running" || run.status === "queued");
  useEffect(() => {
    if (!hasActiveRun && !isAgentExecuting && !isOpen) return;
    const timer = setInterval(() => {
      void refreshRef.current();
    }, 5000);
    return () => clearInterval(timer);
  }, [hasActiveRun, isAgentExecuting, isOpen]);

  if (!runs.length && !error) return null;
  return (
    <details
      className="agent-run-details"
      open={isOpen}
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
    >
      <summary>
        <ChevronRight size={16} aria-hidden />
        Run history {runs.length > 0 && <span>{runs.length}</span>}
      </summary>
      {error && (
        <p
          role="alert"
          className="mt-2 rounded-lg border border-red-500/25 bg-red-500/10 px-3 py-2 text-ui text-red-300"
        >
          {error}
        </p>
      )}
      {runs.map((run) => (
        <article
          className="agent-history-card"
          key={run.id}
        >
          <div className="agent-history-card__meta">
            <span>{run.status === 'queued' && run.nextAttemptAt ? 'Waiting for AI capacity' : STATUSES[run.status] ?? run.status}</span>
            <time>{new Date(run.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
          </div>
          {run.status === 'queued' && run.nextAttemptAt && (
            <p className="mt-1 text-xs text-zinc-400">
              Retry scheduled for {new Date(run.nextAttemptAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}. You can leave this page and reconnect later.
            </p>
          )}
          <p className="agent-history-card__prompt">{run.prompt.slice(0, 160)}</p>
          {run.error && !(run.status === 'queued' && run.nextAttemptAt) && (
            <p className="mt-1.5 text-xs text-red-300" role="alert">{run.error}</p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {run.id.startsWith('job:') && (run.status === 'queued' || run.status === 'running') && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => {
                  void request(`/api/agent/${blueprintId}/jobs/${run.id.slice(4)}/cancel`, { method: 'POST' })
                    .then(async response => {
                      if (!response.ok) throw new Error('Could not stop the job. Try again.');
                      const data = await response.json();
                      if (!data.cancelled) throw new Error('Job already finished. Refresh history to retrieve its result.');
                      if (user) {
                        jobClient(user.id).acknowledge(`workspace:${blueprintId}`,run.id.slice(4),run.requestKey);
                      }
                      setRuns(previous=>previous.map(item=>item.id===run.id?{...item,status:'cancelled',resumable:false}:item));
                      setError('');
                    }).catch(err=>setError(err.message));
                }}
              >
                Stop job
              </Button>
            )}
            {run.status === "completed" && run.reviewable !== false && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={cannotRestore}
                onClick={() => void restore(run.id)}
              >
                Review saved changes
              </Button>
            )}
            {run.resumable && (run.id.startsWith("job:") || run.status !== "running") && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={cannotRestore}
                onClick={() => onResume(run.id, run.prompt)}
              >
                {run.id.startsWith("job:") ? "Reconnect to job" : "Continue"}
              </Button>
            )}
          </div>
        </article>
      ))}
    </details>
  );
}

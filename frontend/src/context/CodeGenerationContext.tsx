import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { fetchBlueprintFilesWithContent } from '../lib/api';
import { atRest, leftSomething, NO_PROGRESS, withEvent, type BuildProgress } from '../lib/buildProgress';
import { describeStep, followGeneration, startGeneration, stopGeneration, type GenerationOptions, type GenerationResult } from '../lib/codegenRun';
import { RunEnded } from '../lib/followRun';
import { queuedJobsEnabled } from '../lib/jobClient';
import { changesToReview } from '../lib/stagedChanges';
import { countLabel } from '../lib/utils';
import { useVFS } from './VFSContext';

interface GenerationState {
  /** 'checking': asking how a run from an earlier visit ended. 'unfinished': some files are still to be written. */
  status: 'idle' | 'checking' | 'running' | 'unfinished' | 'review' | 'saved' | 'error';
  runId: string | null;
  /** 0 while unknown, for a run that was found again. */
  startedAt: number;
  /** What it is doing, or what to know about its result. */
  step: string;
  stopping: boolean;
  /** Files saved, or still to review, once it has ended. */
  files: number;
  /** Whether the app is not what the AI should have written, so that going on with it is of use. */
  improvable: boolean;
  error: string;
  progress: BuildProgress;
}

interface CodeGeneration extends GenerationState {
  blueprintId?: string;
  /** Starts a generation, or goes on with one that ended early. */
  generate: (model?: string) => void;
  /** Goes on, or writes everything again. */
  proceed: (options?: { restart: boolean }) => void;
  retry: () => void;
  stop: () => void;
  dismiss: () => void;
}

/** Kept in the browser so a reload finds the run again, and which of its files are still to review. */
interface SavedRun {
  runId: string;
  model?: string;
  waiting?: string[];
}

const IDLE: GenerationState = {
  status: 'idle', runId: null, startedAt: 0, step: '', stopping: false, files: 0, improvable: false, error: '', progress: NO_PROGRESS,
};
/** New files show up in an open workspace after this time, several at once if they come quickly. */
const REFRESH_MS = 1500;

/** What to know about an app that was saved. */
function savedText({ note, problems = [], filesGenerated = 0, checksPassed }: GenerationResult): string {
  const saved = `${countLabel(filesGenerated, 'file')} saved to your workspace`;
  if (problems.length) return `${saved}. The code check found ${countLabel(problems.length, 'problem')}: ${problems[0]}`;
  return note ?? `${saved}${checksPassed ? ', and the code compiles' : ''}.`;
}

function readSaved(slot: string): SavedRun | null {
  try {
    const saved = JSON.parse(localStorage.getItem(slot) ?? 'null');
    return typeof saved?.runId === 'string' ? saved : null;
  } catch {
    return null;
  }
}

function writeSaved(slot: string, saved: SavedRun | null): void {
  try {
    if (saved) localStorage.setItem(slot, JSON.stringify(saved));
    else localStorage.removeItem(slot);
  } catch {
    // Private browsing. The run is still listed in the workspace's run history.
  }
}

const CodeGenerationContext = createContext<CodeGeneration | null>(null);

/**
 * One project's code generation, shared by its blueprint page and its workspace. The run lives
 * on the server, so leaving the page or reloading it only disconnects from it.
 */
export function CodeGenerationProvider({ blueprintId, children }: { blueprintId?: string; children: ReactNode }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const vfs = useVFS();
  const latestVfs = useRef(vfs);
  latestVfs.current = vfs;
  const [state, setState] = useState<GenerationState>(IDLE);
  const connection = useRef<AbortController | null>(null);
  const runId = useRef<string | null>(null);
  const stopRequested = useRef(false);
  const lastModel = useRef<string>();
  const lastOptions = useRef<GenerationOptions>();
  const slot = user && blueprintId ? `buildx.codegen:${user.id}:${blueprintId}` : null;

  const sendStop = useCallback(async () => {
    if (!blueprintId || (!runId.current && !queuedJobsEnabled)) return;
    try {
      await stopGeneration(blueprintId, runId.current ?? '');
    } catch (error) {
      stopRequested.current = false;
      setState((prev) => ({ ...prev, stopping: false }));
      toast((error as Error).message, 'error');
    }
  }, [blueprintId, toast]);

  const present = useCallback(async (result: GenerationResult, signal: AbortSignal, waiting?: string[]) => {
    if (!blueprintId || !slot) return;
    const { loadVFS, stageChanges } = latestVfs.current;
    const improvable = Boolean(result.note);
    if (!result.stagedDiffs) {
      // With a note there is something left to do, so it stays there after a reload.
      if (!improvable) writeSaved(slot, null);
      if (!improvable) toast('Your app code is ready', 'success');
      setState((prev) => ({
        ...prev, status: result.unfinished ? 'unfinished' : 'saved', improvable, files: result.filesGenerated ?? 0,
        step: result.unfinished ? result.note ?? '' : savedText(result),
      }));
      void loadVFS(blueprintId);
      return;
    }
    const files = await fetchBlueprintFilesWithContent(blueprintId);
    signal.throwIfAborted();
    const changes = changesToReview(result.stagedDiffs, Object.fromEntries(files.map((file) => [file.path, file.content])), waiting);
    const paths = Object.keys(changes);
    if (!paths.length) {
      writeSaved(slot, null);
      setState(IDLE);
      if (!waiting) toast('Nothing to review: your files already match the generated code.', 'info');
      return;
    }
    const edited = paths.filter((path) => result.editedMeanwhile?.includes(path) || changes[path].original !== result.stagedDiffs![path].original);
    const note = edited.length
      ? `You changed ${edited[0]}${edited.length > 1 ? ` and ${edited.length - 1} more` : ''} while the code was generated. Check what gets replaced there before you accept.`
      : '';
    stageChanges(changes);
    setState((prev) => ({
      ...prev, status: 'review', improvable, files: paths.length,
      step: [note || 'Your project stays as it is until you accept them.', result.note].filter(Boolean).join(' '),
    }));
    if (!waiting) toast(`${countLabel(paths.length, 'generated file')} ready to review${note && `. ${note}`}`, 'success');
  }, [blueprintId, slot, toast]);

  const refresh = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(refresh.current), []);
  const showNewFiles = useCallback(() => {
    // The workspace loads its files when it opens. There is nothing to refresh before that.
    if (!blueprintId || refresh.current || !Object.keys(latestVfs.current.files).length) return;
    refresh.current = setTimeout(() => {
      refresh.current = undefined;
      void latestVfs.current.loadVFS(blueprintId);
    }, REFRESH_MS);
  }, [blueprintId]);

  const run = useCallback(async (saved: SavedRun | null, options: GenerationOptions = {}) => {
    if (!blueprintId || !slot || connection.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    connection.current = controller;
    runId.current = saved?.runId ?? null;
    if (saved?.model) lastModel.current = saved.model;
    const model = lastModel.current;
    lastOptions.current = options;
    stopRequested.current = false;
    let progress = NO_PROGRESS;
    setState({
      ...IDLE,
      status: saved ? 'checking' : 'running',
      runId: runId.current,
      startedAt: saved ? 0 : Date.now(),
      step: 'This can take several minutes. You can leave this page meanwhile.',
    });
    const onEvent = (event: string, data: any) => {
      if (signal.aborted) return;
      if (event === 'pipeline_heartbeat' && data?.elapsedMs) setState((prev) => ({ ...prev, startedAt: Date.now() - data.elapsedMs }));
      if (event === 'codegen_files') showNewFiles();
      const next = withEvent(progress, event, data);
      if (next !== progress) {
        progress = next;
        setState((prev) => ({ ...prev, progress: next }));
      }
      const step = describeStep(event, data);
      if (step) setState((prev) => ({ ...prev, step }));
    };
    const onStarted = (id: string, elapsedMs?: number) => {
      runId.current = id;
      writeSaved(slot, { runId: id, ...(model ? { model } : {}) });
      setState((prev) => ({ ...prev, status: 'running', runId: id, startedAt: elapsedMs === undefined ? prev.startedAt : Date.now() - elapsedMs }));
      if (stopRequested.current) void sendStop();
    };
    try {
      const handlers = { onStarted, onEvent };
      const result = saved
        ? await followGeneration(blueprintId, saved.runId, signal, handlers)
        : await startGeneration(blueprintId, { ...options, ...(model ? { model } : {}) }, signal, handlers);
      signal.throwIfAborted();
      await present(result, signal, saved?.waiting);
    } catch (error) {
      if (signal.aborted) return;
      const { message } = error as Error;
      const ended = error instanceof RunEnded;
      if (ended && leftSomething(progress)) {
        setState((prev) => ({ ...prev, status: 'unfinished', improvable: true, stopping: false, step: message, progress: atRest(progress) }));
        return;
      }
      if (ended) writeSaved(slot, null);
      const stopped = ended ? error.stopped : queuedJobsEnabled && stopRequested.current;
      setState(stopped ? IDLE : { ...IDLE, status: 'error', error: message });
      if (stopped) toast(ended ? message : 'Generation stopped. Your files were not changed.', 'info');
    } finally {
      if (connection.current === controller) connection.current = null;
    }
  }, [blueprintId, slot, present, sendStop, showNewFiles, toast]);

  // Pick up a run that was still going, or still to be reviewed, when the page was left.
  useEffect(() => {
    const saved = slot ? readSaved(slot) : null;
    if (saved) void run(saved);
    return () => {
      connection.current?.abort();
      connection.current = null;
    };
  }, [slot, run]);

  // Remember what is still to be reviewed, and forget the run after the last file.
  const { stagedDiffs } = vfs;
  useEffect(() => {
    if (state.status !== 'review' || !slot) return;
    const waiting = Object.keys(stagedDiffs);
    writeSaved(slot, waiting.length && state.runId ? { runId: state.runId, waiting } : null);
    setState((prev) => (waiting.length ? { ...prev, files: waiting.length } : IDLE));
  }, [state.status, state.runId, stagedDiffs, slot]);

  const value = useMemo<CodeGeneration>(() => {
    // After a lost connection, or in a second tab, the last run may still be going or waiting.
    const start = () => void run(slot ? readSaved(slot) : null);
    const canStart = () => {
      if (!Object.keys(latestVfs.current.stagedDiffs).length) return true;
      toast('Review or discard the changes that are waiting before you generate again.', 'info');
      return false;
    };
    return {
      ...state,
      blueprintId,
      generate: (model) => {
        if (!canStart()) return;
        lastModel.current = model;
        // A run that is known to have ended is not looked up again.
        if (state.improvable) void run(null);
        else start();
      },
      proceed: (options) => {
        if (canStart()) void run(null, options);
      },
      // Without a run id, the request itself did not get through.
      retry: () => (runId.current ? start() : void run(null, lastOptions.current)),
      stop: () => {
        stopRequested.current = true;
        setState((prev) => ({ ...prev, stopping: true }));
        void sendStop();
      },
      dismiss: () => {
        if (state.improvable && slot) writeSaved(slot, null);
        setState(IDLE);
      },
    };
  }, [state, blueprintId, run, sendStop, slot, toast]);

  return <CodeGenerationContext.Provider value={value}>{children}</CodeGenerationContext.Provider>;
}

export function useCodeGeneration(): CodeGeneration {
  const context = useContext(CodeGenerationContext);
  if (!context) throw new Error('useCodeGeneration must be used within a CodeGenerationProvider');
  return context;
}

import React, { createContext, useContext, useState, useCallback } from 'react';
import { useAuth } from '../hooks/useAuth';
import { jobClient, queuedJobsEnabled } from '../lib/jobClient';
import { jobProgressLabel, type PendingJob } from '../lib/durableJobs';
import { ask, messageOf, readOn, refusalOf, request } from '../lib/request';
import { isDeletion, type StagedChange } from '../lib/stagedChanges';

export interface VFSFile {
  path: string;
  content: string;
  language: string;
}

export interface StagedDiff {
  filePath: string;
  originalCode: string;
  incomingCode: string;
  /** Accepting it removes the file. */
  deleted: boolean;
}

export interface RuntimeErrorPayload {
  title?: string;
  message: string;
  line?: number;
  column?: number;
  path?: string;
  /** The preview itself could not start, so this says nothing about the code. */
  notStarted?: boolean;
}

interface VFSContextType {
  files: Record<string, string>;
  previewFiles: Record<string, string>;
  /** The staged change that is open for review. */
  pendingDiff: StagedDiff | null;
  stagedDiffs: Record<string, StagedDiff>;
  fileList: VFSFile[];
  activeFile: VFSFile | null;
  activeFilePath: string | null;
  activeFileLine: number | null;
  runtimeError: RuntimeErrorPayload | null;
  /** The preview has run the code as it is now. */
  previewRan: boolean;
  /** What the preview says after it ran: its error, or null when the app is showing. */
  setRuntimeError: (err: RuntimeErrorPayload | null) => void;
  /** The code changed: what the preview said about it no longer counts. */
  clearRuntimeError: () => void;
  setActiveFile: (file: VFSFile | string | null) => void;
  setActiveFileAndLine: (filePath: string, lineNumber?: number | null) => void;
  updateFile: (blueprintId: string, path: string, content: string) => Promise<void>;
  stageChanges: (changes: Record<string, StagedChange>) => void;
  acceptDiff: (blueprintId: string, path: string) => Promise<void>;
  acceptAllDiffs: (blueprintId: string) => Promise<void>;
  rejectDiff: (path: string) => void;
  clearAllDiffs: () => void;
  initVFS: (blueprintId: string) => Promise<Record<string, string>>;
  loadVFS: (blueprintId: string) => Promise<Record<string, string>>;
  isLoadingVFS: boolean;
  streamAgentPrompt: (
    blueprintId: string,
    prompt: string,
    model: string,
    callbacks?: AgentStreamCallbacks,
    resumeRunId?: string
  ) => Promise<void>;
  cancelAgentStream: () => void;
  isAgentExecuting: boolean;
}

export interface AgentStreamCallbacks {
  onThinking?: (step: string) => void;
  onTelemetry?: (telemetry: any) => void;
  onPlan?: (plan: string[]) => void;
  onPipelineHeartbeat?: (heartbeat: { elapsedMs?: number; activeStage?: string; activeModel?: string }) => void;
  onPipelineStage?: (stagePayload: { stage: string; state: string; detail?: string }) => void;
  onDone?: (payload: any) => void;
  /** With the id of the run if it can be continued. */
  onError?: (error: string, resumeRunId?: string) => void;
}

const VFSContext = createContext<VFSContextType | undefined>(undefined);

export const VFSProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const jobs = React.useMemo(() => queuedJobsEnabled && user ? jobClient(user.id) : null, [user]);
  const queuedRef = React.useRef<{ scope: string; record: PendingJob } | null>(null);
  const onCancelError = React.useRef<((error: string) => void) | undefined>();
  const [files, setFiles] = useState<Record<string, string>>({});
  const latestFiles = React.useRef(files);
  latestFiles.current = files;
  const [pendingDiff, setPendingDiff] = useState<StagedDiff | null>(null);
  const [stagedDiffs, setStagedDiffs] = useState<Record<string, StagedDiff>>({});
  const latestStagedDiffs = React.useRef(stagedDiffs);
  latestStagedDiffs.current = stagedDiffs;
  const [fileList, setFileList] = useState<VFSFile[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [activeFileLine, setActiveFileLine] = useState<number | null>(null);
  const [runtimeError, setRuntimeError] = useState<RuntimeErrorPayload | null>(null);
  const [previewRan, setPreviewRan] = useState(false);
  const [isLoadingVFS, setIsLoadingVFS] = useState<boolean>(false);

  const clearRuntimeError = useCallback(() => {
    setRuntimeError((prev) => (prev ? null : prev));
    setPreviewRan(false);
  }, []);

  const setRuntimeErrorSafe = useCallback((err: RuntimeErrorPayload | null) => {
    setPreviewRan(true);
    setRuntimeError((prev) => {
      if (!prev && !err) return prev;
      if (
        prev &&
        err &&
        prev.message === err.message &&
        prev.title === err.title &&
        prev.path === err.path &&
        prev.line === err.line &&
        prev.column === err.column
      ) {
        return prev;
      }
      return err;
    });
  }, []);

  const getLanguageFromPath = (path: string): string => {
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    switch (ext) {
      case 'ts':
      case 'tsx':
        return 'typescript';
      case 'js':
      case 'jsx':
        return 'javascript';
      case 'json':
        return 'json';
      case 'sql':
        return 'sql';
      case 'md':
        return 'markdown';
      case 'html':
        return 'html';
      case 'css':
        return 'css';
      default:
        return 'plaintext';
    }
  };

  const syncFilesState = useCallback((fileArray: VFSFile[]) => {
    setFiles(Object.fromEntries(fileArray.map(file=>[file.path,file.content])));
    setFileList(fileArray);
    setActiveFilePath((current) => {
      if (current && (fileArray.some((file) => file.path === current) || latestStagedDiffs.current[current])) {
        return current;
      }
      return (fileArray.find((file) => file.path !== 'preview.html' && /\.tsx?$/.test(file.path)) || fileArray[0])?.path || '';
    });
  }, []);

  /** Counts the files that were saved from here. */
  const saves = React.useRef(0);

  const loadVFS = useCallback(async (blueprintId: string): Promise<Record<string, string>> => {
    setIsLoadingVFS(true);
    try {
      let data;
      let before;
      do {
        // An answer that was on its way during a save may still have the old content of that file.
        before = saves.current;
        ({ data } = await ask<any>(`/api/blueprints/${blueprintId}/vfs`));
      } while (before !== saves.current);
      if (data && Array.isArray(data.files)) {
        syncFilesState(data.files);
        return data.fileTree || {};
      }
      return {};
    } catch (err) {
      console.error('[VFSContext] Failed to load VFS', err);
      return {};
    } finally {
      setIsLoadingVFS(false);
    }
  }, [syncFilesState]);

  const initVFS = useCallback(async (blueprintId: string): Promise<Record<string, string>> => {
    setIsLoadingVFS(true);
    try {
      const { data } = await ask<any>(`/api/blueprints/${blueprintId}/vfs/init`, { method: 'POST' });
      if (data && data.files) {
        syncFilesState(data.files);
        return data.fileTree || {};
      }
      return {};
    } catch (err) {
      console.error('[VFSContext] Failed to init VFS', err);
      throw err;
    } finally {
      setIsLoadingVFS(false);
    }
  }, [syncFilesState]);

  const rememberFile = useCallback((path: string, content: string) => {
    saves.current++;
    const file = { path, content, language: getLanguageFromPath(path) };
    setFiles((prev) => ({ ...prev, [path]: content }));
    setFileList((prev) => prev.some((item) => item.path === path)
      ? prev.map((item) => (item.path === path ? file : item))
      : [...prev, file]);
  }, []);

  const updateFile = useCallback(
    async (blueprintId: string, path: string, content: string): Promise<void> => {
      try {
        await ask(`/api/blueprints/${blueprintId}/vfs/file`, { method: 'PUT', body: { path, content } });
        rememberFile(path, content);
      } catch (err) {
        console.error('[VFSContext] Failed to update file', err);
        throw err;
      }
    },
    [rememberFile]
  );

  /** Puts changes up for review. The one that is open already stays open. */
  const stageChanges = useCallback((changes: Record<string, StagedChange>) => {
    const diffs = Object.entries(changes).map(([filePath, change]): StagedDiff => ({
      filePath,
      originalCode: change.original,
      incomingCode: change.modified,
      deleted: isDeletion(change),
    }));
    if (!diffs.length) return;
    setStagedDiffs((prev) => ({ ...prev, ...Object.fromEntries(diffs.map((diff) => [diff.filePath, diff])) }));
    setPendingDiff((open) => diffs.find(({ filePath }) => filePath === open?.filePath) ?? open ?? diffs[0]);
  }, []);

  /** Ends the review of one change and opens the next. A file that does not exist cannot stay open. */
  const closeDiff = useCallback((path: string, fileExists: boolean) => {
    const next = Object.values(latestStagedDiffs.current).find((diff) => diff.filePath !== path) ?? null;
    setStagedDiffs(({ [path]: _reviewed, ...rest }) => rest);
    setPendingDiff(next);
    setActiveFilePath((current) => next?.filePath ?? (current === path && !fileExists ? null : current));
  }, []);

  const acceptDiff = useCallback(async (blueprintId: string, path: string): Promise<void> => {
    const staged = latestStagedDiffs.current[path];
    if (!staged) return;
    const url = `/api/blueprints/${blueprintId}/vfs/file`;
    // The server refuses when the file is no longer what this change was made for.
    const expectedContent = staged.originalCode;
    try {
      if (staged.deleted) {
        await ask(url, { method: 'DELETE', body: { path, expectedContent } });
        saves.current++;
        setFiles(({ [path]: _removed, ...rest }) => rest);
        setFileList((prev) => prev.filter((file) => file.path !== path));
      } else {
        await ask(url, { method: 'PUT', body: { path, content: staged.incomingCode, expectedContent } });
        rememberFile(path, staged.incomingCode);
      }
      closeDiff(path, !staged.deleted);
    } catch (err) {
      console.error('[VFSContext] Failed to accept and persist diff', err);
      throw err;
    }
  }, [closeDiff, rememberFile]);

  /** Saves all of them, or none if a file is no longer what its change was made for. */
  const acceptAllDiffs = useCallback(async (blueprintId: string): Promise<void> => {
    const staged = Object.values(latestStagedDiffs.current);
    const changes = Object.fromEntries(staged.map(({ filePath, originalCode, incomingCode, deleted }): [string, StagedChange] =>
      [filePath, { original: originalCode, modified: incomingCode, deleted }]));
    try {
      await ask(`/api/blueprints/${blueprintId}/vfs/changes`, { method: 'POST', body: { changes } });
    } catch (err) {
      console.error('[VFSContext] Failed to accept and persist diffs', err);
      throw err;
    }
    saves.current++;
    const kept = staged.filter((diff) => !diff.deleted);
    setFiles((prev) => ({
      ...Object.fromEntries(Object.entries(prev).filter(([path]) => !changes[path])),
      ...Object.fromEntries(kept.map(({ filePath, incomingCode }) => [filePath, incomingCode])),
    }));
    setFileList((prev) => [
      ...prev.filter((file) => !changes[file.path]),
      ...kept.map(({ filePath, incomingCode }) => ({ path: filePath, content: incomingCode, language: getLanguageFromPath(filePath) })),
    ]);
    setStagedDiffs({});
    setPendingDiff(null);
    setActiveFilePath((current) => (current && changes[current]?.deleted ? null : current));
  }, []);

  const rejectDiff = useCallback((path: string) => closeDiff(path, path in latestFiles.current), [closeDiff]);

  const clearAllDiffs = useCallback(() => {
    setStagedDiffs({});
    setPendingDiff(null);
    setActiveFilePath((current) => (current && current in latestFiles.current ? current : null));
  }, []);

  const handleSetActiveFile = useCallback((file: VFSFile | string | null) => {
    if (!file) {
      setActiveFilePath(null);
    } else if (typeof file === 'string') {
      setActiveFilePath(file);
    } else {
      setActiveFilePath(file.path);
    }
    setActiveFileLine(null);
  }, []);

  const setActiveFileAndLine = useCallback((filePath: string, lineNumber?: number | null) => {
    setActiveFilePath(filePath);
    setActiveFileLine(lineNumber ?? 1);
  }, []);

  const activeFile = activeFilePath
    ? fileList.find(f => f.path === activeFilePath) || {
        path: activeFilePath,
        content: files[activeFilePath] || '',
        language: getLanguageFromPath(activeFilePath),
      }
    : null;

  /** The files as they would be with every staged change accepted. */
  const previewFiles = React.useMemo(() => {
    const overlaid = { ...files };
    for (const { filePath, incomingCode, deleted } of Object.values(stagedDiffs)) {
      if (deleted) delete overlaid[filePath];
      else overlaid[filePath] = incomingCode;
    }
    return overlaid;
  }, [files, stagedDiffs]);

  const agentAbortRef = React.useRef<AbortController | null>(null);
  const [isAgentExecuting, setIsAgentExecuting] = useState(false);
  const agentLockRef = React.useRef(false);
  const activeRunRef = React.useRef<{ blueprintId: string; runId: string } | null>(null);

  const cancelRequestedRef = React.useRef(false);
  const cancelAgentStream = useCallback(() => {
    cancelRequestedRef.current = true;
    if (jobs && queuedRef.current) {
      const { scope, record } = queuedRef.current;
      void jobs.stop(scope, record).catch(error => onCancelError.current?.(error instanceof Error ? error.message : 'Stop failed. Try again.'));
      return;
    }
    const run = activeRunRef.current;
    // Keep the connection until acknowledgement so Stop cannot leave a hidden run.
    if (run) void ask(`/api/agent/${run.blueprintId}/runs/${run.runId}/cancel`, { method: 'POST' })
      .catch(error => console.error('[VFSContext] Cancellation failed', error));
  }, [jobs]);

  React.useEffect(() => () => { agentAbortRef.current?.abort(); }, []);

  const streamAgentPrompt = useCallback(
    async (
      blueprintId: string,
      prompt: string,
      model: string,
      callbacks?: AgentStreamCallbacks,
    resumeRunId?: string
    ): Promise<void> => {
      if (agentLockRef.current || isAgentExecuting) {
        console.warn('[VFSContext] Agent pipeline already active; ignoring concurrent trigger');
        return;
      }
      if (Object.keys(latestStagedDiffs.current).length) {
        callbacks?.onError?.('Accept or discard the open changes first.');
        return;
      }
      agentLockRef.current = true;
      setIsAgentExecuting(true);

      cancelRequestedRef.current = false;
      const controller = new AbortController();
      agentAbortRef.current = controller;

      let gotDone = false;

      let sequence = 0;
      const dispatch = (event: string, payload: any) => {
                if (event === 'run_started') {
                  activeRunRef.current = { blueprintId, runId: payload.runId };
                  if (cancelRequestedRef.current) cancelAgentStream();
                } else if (event === 'thinking') {
                  callbacks?.onThinking?.(payload.step ?? '');
                } else if (event === 'pipeline_heartbeat') {
                  callbacks?.onPipelineHeartbeat?.(payload);
                } else if (event === 'pipeline_stage') {
                  callbacks?.onPipelineStage?.(payload);
                } else if (event === 'agent_telemetry') {
                  callbacks?.onTelemetry?.(payload);
                } else if (event === 'agent_routing') {
                  callbacks?.onPipelineStage?.({ stage: 'PLANNING', state: 'active', detail: payload.author });
                } else if (event === 'agent_model_attempt') {
                  if (payload?.modelUsed) {
                    if (payload.stage === 'INDEPENDENT_REVIEW') {
                      callbacks?.onPipelineStage?.({ stage: 'SCHEMA_VERIFIER', state: 'active', detail: payload.modelUsed });
                    } else if (payload.stage === 'ARCHITECT_CONSULTATION') {
                      callbacks?.onPipelineStage?.({ stage: 'PLANNING', state: 'active', detail: payload.modelUsed });
                    }
                    callbacks?.onTelemetry?.({
                      stage: payload.stage === 'IMPLEMENTATION' ? 'PLANNER' : payload.stage,
                      modelUsed: payload.modelUsed,
                      executionTimeMs: payload.executionTimeMs,
                      wasFallback: payload.fallback,
                    });
                  }
                } else if (event === 'validation') {
                  callbacks?.onPipelineStage?.({ stage: 'SCHEMA_VERIFIER', state: payload?.status || 'active', detail: payload?.kind || 'checks' });
                  callbacks?.onThinking?.(
                    payload?.status === 'passed'
                      ? `Check passed (${payload.kind})`
                      : payload?.status === 'failed'
                        ? `Check failed (${payload.kind})`
                        : `Check ${payload?.status || 'completed'} (${payload?.kind || 'check'})`,
                  );
                } else if (event === 'agent_plan') {
                  callbacks?.onPipelineStage?.({ stage: 'PLANNING', state: 'active', detail: 'Plan updated' });
                  callbacks?.onPlan?.(payload.plan || []);
                } else if (event === 'file_patch' || event === 'agent_patch') {
                  if (payload.filePath) {
                    callbacks?.onPipelineStage?.({ stage: 'DIFF_GENERATION', state: 'active', detail: payload.filePath });
                  }
                  if (payload.filePath && payload.content) {
                    const orig = latestFiles.current[payload.filePath] || '';
                    if (orig.length > 200 && payload.content.length < 100) {
                      console.warn(`[VFSContext] Refusing to stage corrupt patch (<100 chars) for ${payload.filePath}`);
                    } else {
                      stageChanges({ [payload.filePath]: { original: orig, modified: payload.content } });
                    }
                  }
                } else if (event === 'staged_diff') {
                  if (payload.path) {
                    callbacks?.onPipelineStage?.({ stage: 'DIFF_GENERATION', state: 'active', detail: payload.path });
                  }
                  if (payload.path && typeof payload.modified === 'string') {
                    stageChanges({ [payload.path]: { ...payload, original: payload.original ?? latestFiles.current[payload.path] ?? '' } });
                  }
                } else if (event === 'done' || event === 'agent_complete') {
                  if (!gotDone) {
                    gotDone = true;
                    callbacks?.onDone?.(payload);
                  }
                } else if (event === 'error') {
                  gotDone = true;
                  callbacks?.onError?.(payload.error || 'Agent encountered an error', payload.resumable ? payload.runId : undefined);
                }
      };
      const recover = async () => {
        const run = activeRunRef.current;
        if (!run) throw new Error('Connection interrupted before the run was acknowledged. Check run history.');
        callbacks?.onThinking?.('Reconnecting to the saved run');
        const deadline = Date.now() + 9 * 60_000;
        while (!controller.signal.aborted && Date.now() < deadline) {
          const response = await request(`/api/agent/${blueprintId}/runs/${run.runId}?after=${sequence}`, { signal: controller.signal });
          if (!response.ok) throw new Error('Could not retrieve saved run');
          const saved = await response.json();
          for (const item of saved.events || []) {
            if (item.sequence <= sequence) continue;
            dispatch(item.event, item.data);
            sequence = item.sequence;
          }
          if (gotDone) return;
          if (saved.status === 'completed' && saved.result) {
            for (const [path, diff] of Object.entries(saved.result.stagedDiffs || {})) dispatch('staged_diff', { path, ...(diff as object) });
            dispatch('done', saved.result); return;
          }
          if (saved.status !== 'running') throw new Error(saved.error || 'Run interrupted. Resume it from run history.');
          await new Promise(resolve => setTimeout(resolve, 2000));
        }
        if (!controller.signal.aborted) throw new Error('Run is still pending. Check run history.');
      };
      try {
        if (jobs && (!resumeRunId || resumeRunId.startsWith('job:'))) {
          const scope = `workspace:${blueprintId}`;
          const endpoint = `/api/agent/${blueprintId}/jobs`;
          const body = { kind: 'chat', prompt, model, ...(activeFilePath ? { activeFilePath } : {}), ...(runtimeError ? { previewErrors: [runtimeError] } : {}) };
          const record = resumeRunId
            ? await jobs.attach(scope, { key: crypto.randomUUID(), endpoint, body, jobId: resumeRunId.slice(4) })
            : jobs.begin(scope, endpoint, body);
          queuedRef.current = { scope, record };
          onCancelError.current = callbacks?.onError;
          if (cancelRequestedRef.current) cancelAgentStream();
          const result = await jobs.watch<{message: string; stagedDiffs: Record<string, StagedChange>}>(scope, record, controller.signal, job => {
            callbacks?.onThinking?.(jobProgressLabel(job));
            if (job.progress?.stage || job.progress?.activeModel) {
              callbacks?.onPipelineHeartbeat?.({
                activeStage: job.progress.stage || 'PLANNING',
                activeModel: job.progress.activeModel || model || 'auto',
              });
            }
          });
          // The completed result remains available in server history, even when
          // current edits prevent staging it. Release the local submission slot.
          jobs.forget(scope, record);
          const currentResponse = await request(`/api/blueprints/${blueprintId}/vfs`, { signal: controller.signal });
          if (!currentResponse.ok) throw new Error('Your files could not be loaded, so the changes are not shown. They are in the run history.');
          const current = (await currentResponse.json()).data.fileTree;
          for (const [path, diff] of Object.entries(result.stagedDiffs)) {
            if ((latestFiles.current[path] ?? '') !== diff.original || (current[path] ?? '') !== diff.original)
              throw new Error('Your files changed in the meantime, so the changes no longer fit. Ask for them again.');
          }
          for (const [path, diff] of Object.entries(result.stagedDiffs)) dispatch('staged_diff', { path, ...diff });
          dispatch('done', result);
          return;
        }
        const response = await request(`/api/agent/${blueprintId}/chat`, {
          method: 'POST',
          body: JSON.stringify({
            prompt,
            model,
            resumeRunId,
            activeFilePath: activeFilePath ?? undefined,
            previewErrors: runtimeError ? [runtimeError] : undefined,
          }),
          signal: controller.signal,
        });

        if (!response.ok || !response.body) throw await refusalOf(response);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        // SSE event name persists across chunks: an `event:` line and its `data:`
        // line may arrive in different network chunks, so this must NOT be reset
        // per read — only after the blank line that terminates an SSE message.
        let pendingEvent = '';
        let pendingDataLines: string[] = [];
        let pendingSequence = sequence;

        for (;;) {
          if (controller.signal.aborted) {
            break;
          }
          const { done, value } = await readOn(reader);
          if (done) {
            break;
          }
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.replace(/\r$/, '');
            if (line.startsWith('id: ')) {
              pendingSequence = Number(line.slice(4)) || sequence;
            } else if (line.startsWith('event: ')) {
              pendingEvent = line.slice(7).trim();
            } else if (line.startsWith('data: ')) {
              pendingDataLines.push(line.slice(6));
            } else if (line === '') {
              if (pendingDataLines.length > 0) {
                const raw = pendingDataLines.join('\n').trim();
                try {
                  dispatch(pendingEvent, JSON.parse(raw));
                  sequence = pendingSequence;
                } catch {
                  // ignore individual SSE parse lines
                }
              }
              pendingEvent = '';
              pendingDataLines = [];
            }
          }
        }

        if (!gotDone && !controller.signal.aborted) await recover();
      } catch (err: any) {
        if (!controller.signal.aborted) {
          try { if (!gotDone && activeRunRef.current) await recover(); else throw err; }
          catch (recoveryError) { callbacks?.onError?.(messageOf(recoveryError)); }
        }
      } finally {
        activeRunRef.current = null;
        queuedRef.current = null;
        onCancelError.current = undefined;
        agentLockRef.current = false;
        setIsAgentExecuting(false);
        if (agentAbortRef.current === controller) {
          agentAbortRef.current = null;
        }
        // Auto-sync files from backend to guarantee fresh workspace state
        if (!jobs || (resumeRunId && !resumeRunId.startsWith('job:'))) loadVFS(blueprintId).catch(() => {});
      }
    },
    [stageChanges, isAgentExecuting, activeFilePath, runtimeError, loadVFS, cancelAgentStream, jobs]
  );

  return (
    <VFSContext.Provider
      value={{
        files,
        previewFiles,
        pendingDiff,
        stagedDiffs,
        fileList,
        activeFile,
        activeFilePath,
        activeFileLine,
        runtimeError,
        previewRan,
        setRuntimeError: setRuntimeErrorSafe,
        clearRuntimeError,
        setActiveFile: handleSetActiveFile,
        setActiveFileAndLine,
        updateFile,
        stageChanges,
        acceptDiff,
        acceptAllDiffs,
        rejectDiff,
        clearAllDiffs,
        initVFS,
        loadVFS,
        isLoadingVFS,
        streamAgentPrompt,
        cancelAgentStream,
        isAgentExecuting,
      }}
    >
      {children}
    </VFSContext.Provider>
  );
};

export const useVFS = () => {
  const context = useContext(VFSContext);
  if (!context) {
    throw new Error('useVFS must be used within a VFSProvider');
  }
  return context;
};

export default VFSContext;

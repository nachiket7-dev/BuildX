import { useState, useCallback, useRef, useEffect } from 'react';
import { generateCodeStream, fetchBlueprintFilesWithContent, saveBlueprintFile, getAuthHeaders } from '../lib/api';
import { useVFS } from '../context/VFSContext';
import { currentJobClient, queuedJobsEnabled } from '../lib/jobClient';
import { jobProgressLabel, type PendingJob } from '../lib/durableJobs';
import type { PipelineErrorEvent, PipelineStage, PipelineStageEvent, PatchApplyEvent } from '../lib/types';

export interface CodegenProgress {
  totalFiles: number;
  currentFileIndex: number;
  currentFilePath: string;
  status: 'idle' | 'generating' | 'loading' | 'completed' | 'review' | 'error';
  error: string | null;
  activeStage?: PipelineStage | null;
  retryable?: boolean;
  partialOutput?: boolean;
  failureStage?: PipelineStage;
}

export function useCodeGeneration() {
  const vfs=useVFS();const latestVfs=useRef(vfs);latestVfs.current=vfs;
  const queued=useRef<{scope:string;record:PendingJob}|null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<CodegenProgress>({
    totalFiles: 0,
    currentFileIndex: 0,
    currentFilePath: '',
    status: 'idle',
    error: null,
    activeStage: null,
    retryable: false,
    partialOutput: false,
  });
  const [files, setFiles] = useState<Record<string, string>>({});
  const [pipelineEvents, setPipelineEvents] = useState<PipelineStageEvent[]>([]);
  const [patchEvents, setPatchEvents] = useState<PatchApplyEvent[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const operationGenRef = useRef(0);
  const lastRequestRef = useRef<{ blueprintId: string; model?: string } | null>(null);

  const detach = useCallback(() => {
    operationGenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
    setProgress(prev => ({ ...prev, status: 'idle' }));
  }, []);

  useEffect(()=>()=>{abortRef.current?.abort();},[]);
  const cancel=useCallback(()=>{
    if(queuedJobsEnabled && queued.current){
      const {scope,record}=queued.current;
      void currentJobClient().stop(scope,record).then(()=>{detach();queued.current=null;})
        .catch(err=>setProgress(prev=>({...prev,error:err.message})));
    }else detach();
  },[detach]);

  const clearFiles = useCallback(() => {
    setFiles({});
  }, []);

  const generateCode = useCallback(async (blueprintId: string, model?: string): Promise<boolean> => {
    detach();
    lastRequestRef.current = { blueprintId, model };
    const generation = ++operationGenRef.current;
    const controller = new AbortController();
    abortRef.current = controller;

    setIsGenerating(true);
    setProgress({
      totalFiles: 0,
      currentFileIndex: 0,
      currentFilePath: 'Initializing generator...',
      status: 'generating',
      error: null,
      activeStage: 'INGESTION',
      retryable: false,
      partialOutput: false,
    });
    setFiles({});
    setPipelineEvents([]);
    setPatchEvents([]);

    let sawDone = false;
    let pipelineFailure: PipelineErrorEvent | null = null;
    const stagedInStream = new Set<string>();

    try {
      if(queuedJobsEnabled){
        const client=currentJobClient();const scope=`workspace:${blueprintId}`;
        if(Object.keys(latestVfs.current.stagedDiffs).length)throw new Error('Review or discard the existing candidate first');
        const record=client.begin(scope,`/api/agent/${blueprintId}/jobs`,{kind:'codegen',prompt:'Implement the complete application described by the saved blueprint. Preserve existing working behavior, validate the application and return reviewed file changes.',...(model?{model}:{})});
        queued.current={scope,record};
        const result=await client.watch<{stagedDiffs:Record<string,{original:string;modified:string}>}>(scope,record,controller.signal,job=>setProgress(prev=>({...prev,currentFilePath:jobProgressLabel(job)})));
        client.forget(scope,record);
        const current=Object.fromEntries((await fetchBlueprintFilesWithContent(blueprintId)).map(file=>[file.path,file.content]));
        controller.signal.throwIfAborted();
        for(const [path,diff] of Object.entries(result.stagedDiffs)){
          if((current[path]??'')!==diff.original || (path in latestVfs.current.files && latestVfs.current.files[path]!==diff.original))throw new Error('Workspace changed. Recover the candidate from run history after resolving edits.');
        }
        for(const [path,diff] of Object.entries(result.stagedDiffs))latestVfs.current.stageFileDiff(path,diff.modified,diff.original);
        setFiles(Object.fromEntries(Object.entries(result.stagedDiffs).map(([path,diff])=>[path,diff.modified])));
        setProgress(prev=>({...prev,status:'review',activeStage:null,currentFilePath:'Candidate ready — review changes before accepting',totalFiles:Object.keys(result.stagedDiffs).length}));
        setIsGenerating(false);queued.current=null;return true;
      }
      const stream = generateCodeStream(blueprintId, model, controller.signal);

      for await (const event of stream) {
        if (controller.signal.aborted || generation !== operationGenRef.current) break;

        switch (event.event) {
          case 'pipeline_stage': {
            const data = event.data as PipelineStageEvent;
            setProgress(prev => ({ ...prev, activeStage: data.stage }));
            setPipelineEvents(prev => [...prev, data]);
            break;
          }
          case 'patch_apply': {
            const data = event.data as PatchApplyEvent;
            setPatchEvents(prev => [...prev, data]);
            break;
          }
          case 'codegen_start': {
            const data = event.data as { totalFiles: number };
            setProgress(prev => ({
              ...prev,
              totalFiles: data.totalFiles,
              currentFileIndex: 0
            }));
            break;
          }
          case 'codegen_file_start': {
            const data = event.data as { path: string; index: number };
            setProgress(prev => ({
              ...prev,
              currentFilePath: data.path,
              currentFileIndex: data.index
            }));
            break;
          }
          case 'codegen_file_ready': {
            const data = event.data as { path: string; index: number };
            setProgress(prev => ({
              ...prev,
              currentFilePath: `Validated ${data.path} — waiting for final commit`,
              currentFileIndex: data.index,
            }));
            break;
          }
          case 'codegen_file_done': {
            const data = event.data as { path: string; content: string };
            setFiles(prev => ({
              ...prev,
              [data.path]: data.content
            }));
            break;
          }
          case 'staged_diff': {
            const data = event.data as { path?: string; original?: string; modified?: string };
            if (data.path && data.modified !== undefined) {
              stagedInStream.add(data.path);
              latestVfs.current.stageFileDiff(data.path, data.modified, data.original ?? '');
            }
            break;
          }
          case 'codegen_done': {
            sawDone = true;
            const data = event.data as {
              requiresReview?: boolean;
              stagedDiffs?: Record<string, { original: string; modified: string }>;
            } | undefined;
            if (data?.requiresReview && data.stagedDiffs) {
              for (const [path, diff] of Object.entries(data.stagedDiffs)) {
                if (!stagedInStream.has(path)) {
                  latestVfs.current.stageFileDiff(path, diff.modified, diff.original);
                }
              }
              setFiles(Object.fromEntries(Object.entries(data.stagedDiffs).map(([path, diff]) => [path, diff.modified])));
              setProgress(prev => ({
                ...prev,
                currentFilePath: 'Candidate ready — review changes before accepting',
                status: 'review',
                activeStage: null,
                totalFiles: Object.keys(data.stagedDiffs!).length,
              }));
            } else {
              setProgress(prev => ({
                ...prev,
                currentFilePath: 'Code generation completed!',
                status: 'completed',
                activeStage: null,
              }));
            }
            setIsGenerating(false);
            break;
          }
          case 'pipeline_error': {
            pipelineFailure = event.data as PipelineErrorEvent;
            setProgress(prev => ({
              ...prev,
              currentFilePath: pipelineFailure?.message || 'Pipeline failed before commit.',
              retryable: pipelineFailure?.retryable,
              partialOutput: pipelineFailure?.partial,
              failureStage: pipelineFailure?.stage,
            }));
            break;
          }
          case 'codegen_retry': {
            const data = event.data as { message: string; waitSeconds: number };
            setProgress(prev => ({
              ...prev,
              currentFilePath: `⏳ ${data.message}`
            }));
            break;
          }
          case 'agent_routing': {
            const data = event.data as { author?: string; label?: string; model?: string; role?: string };
            setProgress(prev => ({
              ...prev,
              currentFilePath: `Routing to ${data.author || data.label || data.role || data.model || 'codegen agent'}...`,
            }));
            break;
          }
          case 'agent_model_attempt': {
            const data = event.data as { modelUsed?: string; model?: string; outcome?: string; status?: string; reason?: string };
            const attemptModel = data.modelUsed || data.model;
            const attemptStatus = data.outcome || data.status;
            if (attemptModel) {
              const failed = Boolean(attemptStatus && attemptStatus !== 'succeeded');
              setProgress(prev => ({
                ...prev,
                currentFilePath: failed
                  ? `Model ${attemptModel} (${attemptStatus})${data.reason ? `: ${data.reason}` : ''}, switching...`
                  : `Running ${attemptModel}...`,
              }));
            }
            break;
          }
          case 'thinking': {
            const data = event.data as { step?: string; content?: string; text?: string };
            const snippet = (data.step || data.content || data.text || '').trim();
            if (snippet) {
              setProgress(prev => ({
                ...prev,
                currentFilePath: snippet.slice(0, 120),
              }));
            }
            break;
          }
          case 'agent_plan': {
            const data = event.data as { plan?: unknown[]; steps?: Array<{ title?: string }> };
            const steps = Array.isArray(data.plan) ? data.plan : data.steps;
            setProgress(prev => ({
              ...prev,
              currentFilePath: steps?.length ? `Plan: ${steps.length} steps` : 'Planning workspace implementation...',
            }));
            break;
          }
          case 'validation': {
            const data = event.data as { label?: string; check?: string; kind?: string; status?: string; passed?: boolean; message?: string; output?: string };
            const checkName = data.label || data.check || data.kind || 'Checks';
            const checkStatus = data.status || (data.passed === false ? 'failed' : 'passed');
            setProgress(prev => ({
              ...prev,
              currentFilePath: data.message || `${checkName}: ${checkStatus}${checkStatus === 'failed' && data.output ? ` — ${String(data.output).slice(0, 80)}` : ''}`,
            }));
            break;
          }
          case 'error': {
            const data = event.data as { error?: string; message?: string };
            throw new Error(data.error || data.message || 'Code generation failed.');
          }
        }
      }

      if (!sawDone && !controller.signal.aborted && generation === operationGenRef.current) {
        throw new Error(pipelineFailure?.message || 'Code generation stream closed before completing.');
      }
      return Boolean(sawDone && !controller.signal.aborted);
    } catch (err: any) {
      if (err.name === 'AbortError') return false;
      console.error('[useCodeGeneration] Error:', err);
      setProgress(prev => ({
        ...prev,
        status: 'error',
        error: err.message || 'Failed to generate application code.',
        retryable: pipelineFailure?.retryable ?? true,
        partialOutput: pipelineFailure?.partial ?? false,
        failureStage: pipelineFailure?.stage,
      }));
      setIsGenerating(false);
      return false;
    }
  }, [detach]);

  const retry = useCallback(() => {
    const request = lastRequestRef.current;
    if (request) void generateCode(request.blueprintId, request.model);
  }, [generateCode]);

  const loadExistingFiles = useCallback(async (blueprintId: string) => {
    if (queuedJobsEnabled && getAuthHeaders().Authorization) {
      let pending: PendingJob | null = null;
      try {
        pending = currentJobClient().pending(`workspace:${blueprintId}`);
      } catch (err) {
        console.warn('[useCodeGeneration] Ignoring corrupt pending job record:', err);
      }
      if (pending?.body.kind === 'codegen') {
        await generateCode(blueprintId, typeof pending.body.model === 'string' ? pending.body.model : undefined);
        return;
      }
    }
    detach();
    const generation = ++operationGenRef.current;
    setIsGenerating(true);
    setProgress({
      totalFiles: 0,
      currentFileIndex: 0,
      currentFilePath: 'Loading files from server...',
      status: 'loading',
      error: null
    });

    try {
      const fetched = await fetchBlueprintFilesWithContent(blueprintId);
      if (generation !== operationGenRef.current) return;

      const fileMap: Record<string, string> = {};
      fetched.forEach(f => {
        fileMap[f.path] = f.content;
      });

      setFiles(fileMap);
      setProgress({
        totalFiles: fetched.length,
        currentFileIndex: fetched.length,
        currentFilePath: 'Loaded successfully',
        status: 'completed',
        error: null
      });
    } catch (err: any) {
      if (generation !== operationGenRef.current) return;
      console.error('[useCodeGeneration] Load error:', err);
      setProgress(prev => ({
        ...prev,
        status: 'error',
        error: err.message || 'Failed to load project files.'
      }));
    } finally {
      if (generation === operationGenRef.current) {
        setIsGenerating(false);
      }
    }
  }, [detach, generateCode]);

  const updateSingleFile = useCallback(async (blueprintId: string, path: string, content: string, language: string) => {
    setFiles(prev => ({ ...prev, [path]: content }));
    try {
      await saveBlueprintFile(blueprintId, path, content, language);
    } catch (err) {
      console.error(`[useCodeGeneration] Error saving file ${path}:`, err);
    }
  }, []);

  return {
    isGenerating,
    progress,
    files: queuedJobsEnabled && progress.status==='review' ? Object.fromEntries(Object.entries(files).filter(([path])=>path in vfs.stagedDiffs || path in vfs.files)) : files,
    pipelineEvents,
    patchEvents,
    generateCode,
    retry,
    loadExistingFiles,
    loadGeneratedFiles: loadExistingFiles,
    updateSingleFile,
    clearFiles,
    cancel
  };
}

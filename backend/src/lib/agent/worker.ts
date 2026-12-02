import type { PoolClient } from 'pg';
import { AgentQueue, Job } from './queue';
import { isTransientProviderFailure, queueRetryDelayMs } from '../llm/providerFailure';
export type JobHandler=(job:Job,context:{signal:AbortSignal;checkpoint:(state:unknown)=>Promise<void>;reportProgress?:(progress:unknown)=>Promise<void>})=>Promise<{result:unknown;commit?:(client:PoolClient)=>Promise<void>}>;

export interface SanitizedJobProgress {
  stage: string;
  activeModel?: string;
  summary: string;
  steps: string[];
  updatedAt: string;
}

/** Create a throttled, redacted progress sink for queued engine/blueprint runs. */
export function createProgressReporter(report?: (progress: unknown) => Promise<void>) {
  const state: SanitizedJobProgress = { stage: 'STARTING', summary: 'Starting job', steps: [], updatedAt: new Date().toISOString() };
  let lastFlushedAt = 0;
  let lastStage = '';
  const flush = (force = false) => {
    if (!report) return;
    const now = Date.now();
    if (!force && state.stage === lastStage && now - lastFlushedAt < 1200) return;
    lastFlushedAt = now;
    lastStage = state.stage;
    state.updatedAt = new Date(now).toISOString();
    void report({ ...state, steps: [...state.steps] }).catch(() => {});
  };
  return {
    state,
    emit(event: string, data: unknown) {
      if (event === 'agent_routing' && data && typeof data === 'object' && 'author' in data) {
        state.activeModel = String((data as { author: unknown }).author || state.activeModel || '');
        flush(true);
      } else if (event === 'agent_model_attempt' && data && typeof data === 'object') {
        const d = data as { stage?: unknown; modelUsed?: unknown };
        if (d.stage) state.stage = String(d.stage);
        if (d.modelUsed) state.activeModel = String(d.modelUsed);
        flush(true);
      } else if (event === 'thinking' && data && typeof data === 'object' && 'step' in data) {
        const step = String((data as { step: unknown }).step || '').trim().slice(0, 240);
        if (step && state.steps.at(-1) !== step) {
          state.steps.push(step);
          if (state.steps.length > 20) state.steps.shift();
          state.summary = step;
          flush(false);
        }
      } else if (event === 'tool_result' && data && typeof data === 'object' && 'tool' in data) {
        state.summary = `Ran ${String((data as { tool: unknown }).tool || 'tool')}`;
        flush(false);
      } else if (event === 'validation' && data && typeof data === 'object' && 'kind' in data) {
        const d = data as { kind?: unknown; status?: unknown; project?: unknown };
        state.summary = `Check ${String(d.kind || 'check')} (${String(d.project || '.')}) · ${String(d.status || 'done')}`;
        flush(true);
      }
    },
  };
}
/** One bounded claim/execute cycle. Deployment supervisor owns polling/concurrency.
 * Handler commits must use the queue-provided transaction, never a second pool. */
export async function workOnce(queue:AgentQueue,handlers:Partial<Record<Job['kind'],JobHandler>>,shutdown:AbortSignal,options={leaseMs:30000,deadlineMs:480000}):Promise<boolean> {
 shutdown.throwIfAborted();
 if(!Number.isInteger(options.deadlineMs)||options.deadlineMs<100||options.deadlineMs>900000)throw new Error('Invalid worker deadline');
 const job=await queue.claim(options.leaseMs);
 if(!job)return false;
 const controller=new AbortController();
 const stop=()=>controller.abort(new Error('Worker shutting down'));
 shutdown.addEventListener('abort',stop,{once:true});
 if(shutdown.aborted)stop();
 let pending:Promise<void>|undefined;
 const timer=setInterval(()=>{
  if(pending || controller.signal.aborted)return;
  pending=queue.heartbeat(job,options.leaseMs).catch(error=>controller.abort(error)).finally(()=>{pending=undefined;});
 },Math.max(25,Math.floor(options.leaseMs/3)));
 const deadline=setTimeout(()=>controller.abort(new Error('Job deadline exceeded')),options.deadlineMs);
 try {
  controller.signal.throwIfAborted();
  const handler=handlers[job.kind];
  if(!handler)throw new Error('No handler for job kind: '+job.kind);
  const output=await handler(job,{signal:controller.signal,checkpoint:state=>queue.checkpoint(job,state),reportProgress:progress=>queue.reportProgress(job,progress)});
  controller.signal.throwIfAborted();
  await queue.complete(job,output.result,output.commit);
 } catch(error) {
  // Shutdown leaves the lease/checkpoint for bounded recovery by another worker.
  // Cancelled or lease-lost attempts cannot overwrite another owner's state.
  if(!shutdown.aborted){
   if(!controller.signal.aborted && isTransientProviderFailure(error) && job.attempt<job.max_attempts){
    await queue.defer(job,queueRetryDelayMs(error,job.attempt)).catch(()=>{});
   }else{
    const message=isTransientProviderFailure(error)
     ? 'AI capacity remained unavailable after the retry limit. Your saved work was not changed; try again later.'
     : error instanceof Error?error.message:String(error);
    await queue.fail(job,message).catch(()=>{});
   }
  }
 } finally {
  clearInterval(timer);clearTimeout(deadline);shutdown.removeEventListener('abort',stop);await pending;
 }
 return true;
}

import { getBlueprintOwnedByUser, getBlueprintFiles, getChatMessages, getUsageCount, assertWithinUsageLimit } from '../db';
import { acquireWorkspace } from './store';
import { runEngineeringAgent, AgentState } from './engine';
import { revision } from './validation';
import { generateMonorepoFiles } from '../scaffold';
import { trimBlueprintForAgent } from '../normalizeBlueprint';
import { isPremiumModel, resolveModelId } from '../llm/router';
import { createProgressReporter, type JobHandler } from './worker';

/** Candidate-only workspace execution. Queue completion never applies code to the
 * user's workspace; acceptance remains a separate compare-and-swap operation. */
export const queuedWorkspaceHandler:JobHandler=async(job,context)=>{
 const controller=new AbortController();
 const signal=AbortSignal.any([context.signal,controller.signal]);
 const release=await acquireWorkspace(job.workspace_id,()=>controller.abort(new Error('Workspace lock lost')));
 try {
  const blueprint=await getBlueprintOwnedByUser(job.workspace_id,job.owner_id);
  if(!blueprint)throw new Error('Workspace unavailable');
  const saved=await getBlueprintFiles(job.workspace_id);
  const sourceRevision=revision(Object.fromEntries(saved.map(file=>[file.path,file.content])));
  const payload=job.payload as {prompt:string;model?:string;activeFilePath?:string;previewErrors?:unknown};
  const modelId=isPremiumModel(payload.model)?resolveModelId(payload.model):undefined;
  if(modelId)assertWithinUsageLimit(await getUsageCount(job.owner_id,modelId),modelId,5);
  const checkpoint=job.checkpoint as {sourceRevision:string;state:AgentState}|null;
  if(checkpoint && checkpoint.sourceRevision!==sourceRevision)throw new Error('Workspace changed since checkpoint');
  const initial=saved.length?saved:job.kind==='codegen'?Object.entries(generateMonorepoFiles(blueprint.parsedBlueprint)).map(([path,content])=>({path,content})):[];
  if(!initial.length)throw new Error('Initialize the workspace before starting a chat job');
  const history = await getChatMessages(job.workspace_id, job.owner_id);
  const reporter = createProgressReporter(context.reportProgress);
  const result=await runEngineeringAgent(payload.prompt,initial,{
   taskKind: job.kind === 'codegen' ? 'codegen' : 'edit',
   model:payload.model,signal,activeFilePath:payload.activeFilePath,previewErrors:payload.previewErrors,history:history.slice(-6),schema:trimBlueprintForAgent(blueprint.parsedBlueprint),resume:checkpoint?.state,
   checkpoint:state=>context.checkpoint({sourceRevision,state}),
  },reporter.emit);
  signal.throwIfAborted();
  // A fresh codegen candidate includes the scaffold, not just model edits to it.
  if (!saved.length) {
   const candidate = {...Object.fromEntries(initial.map(file=>[file.path,file.content])),
    ...Object.fromEntries(result.modifiedFiles.map(file=>[file.path,file.content]))};
   result.modifiedFiles=Object.entries(candidate).map(([path,content])=>({path,content}));
   result.stagedDiffs=Object.fromEntries(Object.entries(candidate).map(([path,modified])=>[path,{original:'',modified}]));
   result.revision=sourceRevision;
  }
  const assistantMeta = JSON.stringify({
   thinkingSteps: reporter.state.steps.length ? reporter.state.steps : undefined,
   model: reporter.state.activeModel,
   checksPassed: result.checksPassed,
   modifiedFiles: result.modifiedFiles.length,
  });
  return {result,commit:async client=>{
   // All existing workspace writes lock this blueprint row before changing files.
   const owned=await client.query('SELECT id FROM blueprints WHERE id=$1 AND user_id=$2 FOR UPDATE',[job.workspace_id,job.owner_id]);
   if(!owned.rowCount)throw new Error('Workspace unavailable at completion');
   const current=await client.query('SELECT file_path,content FROM blueprint_files WHERE blueprint_id=$1',[job.workspace_id]);
   if(revision(Object.fromEntries(current.rows.map(row=>[row.file_path,row.content])))!==sourceRevision)throw new Error('Workspace changed during job; candidate not finalized');
   if(modelId){
    const usage=await client.query(`INSERT INTO model_usage(user_id,model,date,count) VALUES($1,$2,(clock_timestamp() AT TIME ZONE 'UTC')::date,1)
     ON CONFLICT(user_id,model,date) DO UPDATE SET count=model_usage.count+1 WHERE model_usage.count<5 RETURNING count`,[job.owner_id,modelId]);
    if(!usage.rowCount)throw new Error('Daily model limit reached before completion');
   }
   await client.query('INSERT INTO chat_messages(blueprint_id,user_id,role,content,metadata) VALUES($1,$2,$3,$4,$5),($1,$2,$6,$7,$8)',
    [job.workspace_id,job.owner_id,'user',payload.prompt,null,'assistant',result.message,assistantMeta]);
  }};
 }finally{await release();}
};

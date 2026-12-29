import { Router, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireAuth } from '../lib/auth';
import { getBlueprintOwnedByUser, getBlueprintFiles, saveChatMessage, getChatMessages, reserveDailyUsageSlot, releaseDailyUsageSlot } from '../lib/db';
import { runEngineeringAgent, whyEngineGaveUp, withNewBudget } from '../lib/agent/engine';
import { wishesIn } from '../lib/agent/wishes';
import { newRun, saveRun, readRun, recordEvent, acquireWorkspace, listRuns, requestCancellation } from '../lib/agent/store';
import { activeRun, activeRunController, CANCELLED_BY_USER, RUN_TIME_LIMIT, superviseRun } from '../lib/agent/activeRuns';
import { isWorkspacePath, revision } from '../lib/agent/validation';
import { isTransientProviderFailure, providerStatus } from '../lib/llm/providerFailure';
import { resolveModelKey, resolveModelId, isPremiumModel } from '../lib/llm/router';
import { trimBlueprintForAgent } from '../lib/normalizeBlueprint';

const GPT_OSS_DAILY_LIMIT = 5;
const previewErrorsSchema = z.array(
  z.object({
    message: z.string().max(10000),
    path: z.string().max(500).optional(),
    title: z.string().max(500).optional(),
    line: z.number().int().nonnegative().optional(),
    column: z.number().int().nonnegative().optional(),
  }).passthrough()
).max(5);

const autoHealBodySchema = z.object({
  errorMessage: z.string().trim().min(1, 'errorMessage is required').max(10000),
  errorPath: z.string().max(500).optional(),
  errorLine: z.coerce.number().int().nonnegative().optional(),
  errorColumn: z.coerce.number().int().nonnegative().optional(),
  model: z.string().max(200).optional(),
});

/** Why a request ended without a result, for the person who sent it. */
function whyEnded(error: unknown, signal: AbortSignal): string {
  const unchanged = 'Your files were not changed.';
  if (signal.aborted) {
    const reason = signal.reason instanceof Error ? signal.reason.message : '';
    if (reason === CANCELLED_BY_USER) return `You stopped this request. ${unchanged}`;
    if (reason === RUN_TIME_LIMIT) return `This request took longer than 8 minutes and was stopped. ${unchanged}`;
    return `The server was interrupted. ${unchanged}`;
  }
  console.error('[Agent] Run failed:', (error as Error)?.message || error);
  const gaveUp = whyEngineGaveUp(error, unchanged);
  if (gaveUp) return gaveUp;
  if (isTransientProviderFailure(error)) return `The AI models are busy at the moment. ${unchanged} Continue in a minute, or choose another model.`;
  if ([401, 403].includes(providerStatus(error)) || /not configured/i.test((error as Error)?.message)) return `This AI model cannot be used on this server. ${unchanged} Choose another model.`;
  return `Something went wrong. ${unchanged} Try again, or choose another model.`;
}

function validateWorkspaceId(id?: string): id is string {
  return Boolean(id && id.length >= 6 && id.length <= 16);
}

const router = Router();
router.use((req, res, next) => {
  if (process.env.AGENT_QUEUE_ENABLED === 'true' && req.method === 'POST' && /^\/[^/]+\/(chat|auto-heal)$/.test(req.path)) {
    res.status(409).json({ error: 'Durable execution is enabled. Reload the updated application to submit a queued job.' });
    return;
  }
  next();
});
router.use(rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false }));
function write(res: Response, event: string, data: unknown, sequence?: number) {
  if (res.destroyed || res.writableEnded) return;
  res.write(`${sequence ? `id: ${sequence}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

const chatHandler = async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const { prompt, model, resumeRunId, requestId, activeFilePath, previewErrors } = req.body;
  const controller = new AbortController();
  if (!validateWorkspaceId(id)) { res.status(400).json({ error: 'Invalid workspace ID' }); return; }
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 16000) { res.status(400).json({ error: 'A prompt of 1–16000 characters is required' }); return; }
  if (activeFilePath !== undefined && !isWorkspacePath(activeFilePath)) { res.status(400).json({ error: 'Invalid activeFilePath' }); return; }
  let validatedPreviewErrors: unknown;
  if (previewErrors !== undefined) {
    const parsedErrors = previewErrorsSchema.safeParse(previewErrors);
    if (!parsedErrors.success) { res.status(400).json({ error: 'Invalid previewErrors payload' }); return; }
    validatedPreviewErrors = parsedErrors.data;
  }
  let release: (() => Promise<void>) | undefined;
  let endSupervision: (() => void) | undefined;
  let reservedUsage: { modelId: string; date: string } | null = null;
  try {
    if (model && model !== 'pipeline') {
      try { resolveModelKey(model); } catch (err: any) { throw Object.assign(err, { status: 400 }); }
    }
    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) { res.status(404).json({ error: 'Workspace not found' }); return; }
    const previous = resumeRunId ? await readRun(resumeRunId) : null;
    if (resumeRunId && (!previous || previous.userId !== req.user!.userId || previous.blueprintId !== id || !previous.state || previous.status === 'completed')) {
      res.status(409).json({ error: 'No resumable checkpoint for this workspace' }); return;
    }
    if (requestId && !/^[a-f0-9-]{36}$/.test(requestId)) { res.status(400).json({ error: 'Invalid request ID' }); return; }
    if (requestId) {
      const existing = await readRun(requestId);
      if (existing) { res.status(409).json({ error: 'Request already started. Retrieve its saved run.', runId: existing.userId === req.user!.userId ? existing.id : undefined }); return; }
    }
    if (isPremiumModel(model)) {
      const modelId = resolveModelId(model);
      try {
        const reservedDate = await reserveDailyUsageSlot(req.user!.userId, modelId, GPT_OSS_DAILY_LIMIT);
        reservedUsage = { modelId, date: reservedDate };
      } catch (limitErr: any) {
        throw Object.assign(limitErr instanceof Error ? limitErr : new Error(String(limitErr)), { status: 429 });
      }
    }
    release = await acquireWorkspace(id, () => controller.abort(new Error('Workspace lock lost')));
    const files = await getBlueprintFiles(id);
    if (!files.length) {
      if (reservedUsage) {
        await releaseDailyUsageSlot(req.user!.userId, reservedUsage.modelId, reservedUsage.date).catch(() => {});
        reservedUsage = null;
      }
      res.status(409).json({ error: 'Initialize the workspace before starting the agent' });
      return;
    }
    const run = newRun(req.user!.userId, id, previous?.prompt || prompt);
    if (requestId) run.id = requestId;
    await saveRun(run);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    res.setTimeout(0);
    write(res, 'run_started', { runId: run.id });
    const startedAt = Date.now();
    let activeStage = 'PLANNING';
    let activeModel = model && model !== 'pipeline' ? model : 'auto';
    endSupervision = superviseRun(run, controller, () => write(res, 'pipeline_heartbeat', {
      runId: run.id,
      status: run.status,
      activeStage,
      elapsedMs: Date.now() - startedAt,
      activeModel,
    }));
    const thinkingSteps: string[] = [];
    let latestTelemetry: Record<string, unknown> | undefined;
    const emit = (event: string, data: unknown) => {
      if (event === 'agent_routing' && data && typeof data === 'object' && 'author' in data) {
        activeModel = String((data as { author: unknown }).author || activeModel);
      } else if (event === 'agent_model_attempt' && data && typeof data === 'object') {
        const d = data as { stage?: unknown; modelUsed?: unknown };
        if (d.stage) activeStage = String(d.stage);
        if (d.modelUsed) activeModel = String(d.modelUsed);
      } else if (event === 'thinking' && data && typeof data === 'object' && 'step' in data) {
        const step = String((data as { step: unknown }).step || '').trim();
        if (step && thinkingSteps.at(-1) !== step) {
          thinkingSteps.push(step.slice(0, 300));
          if (thinkingSteps.length > 30) thinkingSteps.shift();
        }
      } else if (event === 'agent_telemetry' && data && typeof data === 'object') {
        latestTelemetry = data as Record<string, unknown>;
      }
      write(res, event, data, recordEvent(run, event, data));
    };
    try {
      const history = await getChatMessages(id, req.user!.userId);
      const result = await runEngineeringAgent(run.prompt, files, {
        model, signal: controller.signal, history: history.slice(-6), schema: trimBlueprintForAgent(blueprint.parsedBlueprint),
        previewErrors: validatedPreviewErrors, activeFilePath,
        resume: previous?.state && withNewBudget(previous.state),
        answers: true,
        wishes: () => wishesIn(run.prompt, controller.signal),
        checkpoint: async state => { run.state = state; await saveRun(run); },
      }, emit);
      controller.signal.throwIfAborted();
      const current = Object.fromEntries((await getBlueprintFiles(id)).map(f => [f.path, f.content]));
      if (revision(current) !== result.revision) throw new Error('Workspace changed during generation. Changes were not applied; start a fresh run.');
      await saveChatMessage(id, req.user!.userId, 'user', run.prompt);
      await saveChatMessage(id, req.user!.userId, 'assistant', result.message, {
        thinkingSteps: thinkingSteps.length ? thinkingSteps : undefined,
        model: activeModel,
        checksPassed: result.checksPassed,
        modifiedFiles: result.modifiedFiles.length,
        telemetry: latestTelemetry,
      });
      run.result = result;
      run.status = 'completed';
      await saveRun(run);
      for (const [path, diff] of Object.entries(result.stagedDiffs)) emit('staged_diff', { path, ...diff });
      emit('agent_complete', { ...result, success: true, modifiedFiles: result.modifiedFiles.map(f => f.path) });
      emit('done', { ...result, success: true });
    } catch (error: any) {
      if (reservedUsage) {
        await releaseDailyUsageSlot(req.user!.userId, reservedUsage.modelId, reservedUsage.date).catch(() => {});
        reservedUsage = null;
      }
      run.status = controller.signal.aborted ? 'cancelled' : 'failed';
      run.error = whyEnded(error, controller.signal);
      emit('error', { error: run.error, message: run.error, runId: run.id, resumable: Boolean(run.state) });
    } finally {
      await saveRun(run);
      if (!res.destroyed && !res.writableEnded) res.end();
    }
  } catch (error: any) {
    if (reservedUsage) {
      await releaseDailyUsageSlot(req.user!.userId, reservedUsage.modelId, reservedUsage.date).catch(() => {});
      reservedUsage = null;
    }
    const msg = error?.message || 'Agent request failed';
    if (!res.headersSent) res.status(error?.status || 500).json({ error: msg });
    else { write(res, 'error', { error: msg, message: msg }); res.end(); }
  } finally {
    endSupervision?.();
    await release?.();
  }
};

router.get('/:id/messages', requireAuth, async (req, res, next) => {
  try {
    if (!validateWorkspaceId(req.params.id)) { res.status(400).json({ error: 'Invalid workspace ID' }); return; }
    if (!await getBlueprintOwnedByUser(req.params.id, req.user!.userId)) { res.status(404).json({ error: 'Workspace not found' }); return; }
    const messages = await getChatMessages(req.params.id, req.user!.userId);
    res.json({ messages });
  } catch (error) { next(error); }
});

router.get('/:id/runs', requireAuth, async (req, res, next) => {
  try {
    if (!await getBlueprintOwnedByUser(req.params.id, req.user!.userId)) { res.status(404).json({ error: 'Workspace not found' }); return; }
    const runs = await listRuns(req.user!.userId, req.params.id);
    res.json({ runs: runs.map(run => ({ id: run.id, prompt: run.prompt, updatedAt: run.updatedAt,
      status: run.status === 'running' && Date.now() - Date.parse(run.updatedAt) > 30000 ? 'interrupted' : run.status,
      resumable: run.resumable, reviewable: run.reviewable, error: run.error })) });
  } catch (error) { next(error); }
});

router.get('/:id/runs/:runId', requireAuth, async (req, res, next) => {
  try {
    const run = activeRun(req.params.runId) ?? await readRun(req.params.runId);
    if (!run || run.userId !== req.user!.userId || run.blueprintId !== req.params.id) { res.status(404).json({ error: 'Run not found' }); return; }
    const after = Number(req.query.after || 0);
    res.json({
      id: run.id,
      status: run.status === 'running' && Date.now() - Date.parse(run.updatedAt) > 30000 ? 'interrupted' : run.status,
      // The clock of the browser may be off, so it gets a duration.
      elapsedMs: run.startedAt ? Date.now() - Date.parse(run.startedAt) : undefined,
      result: run.result, error: run.error, events: run.events.filter(e => e.sequence > after), updatedAt: run.updatedAt,
    });
  } catch (error) { next(error); }
});
router.post('/:id/runs/:runId/cancel', requireAuth, async (req, res, next) => {
  try {
    const run = await readRun(req.params.runId);
    if (!run || run.userId !== req.user!.userId || run.blueprintId !== req.params.id) { res.status(404).json({ error: 'Run not found' }); return; }
    const controller = activeRunController(run.id);
    if (run.status !== 'running') { res.status(409).json({ error: 'Run is not active' }); return; }
    await requestCancellation(run.id);
    if (controller) {
      controller.abort(new Error(CANCELLED_BY_USER));
    } else if (Date.now() - Date.parse(run.updatedAt) > 30000) {
      run.cancelRequested = true;
      run.status = 'cancelled';
      run.error = 'Run cancelled after interruption.';
      await saveRun(run);
    }
    res.json({ success: true });
  } catch (error) { next(error); }
});

router.post('/:id/chat', requireAuth, chatHandler);

/**
 * POST /:id/auto-heal — Autonomous Self-Healing Endpoint
 *
 * Accepts runtime error context from the Sandpack preview and dispatches
 * a targeted subagent fix using the same SSE pipeline as normal chat.
 */
router.post('/:id/auto-heal', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const parsed = autoHealBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'errorMessage is required' });
    return;
  }
  const { errorMessage, errorPath, errorLine, errorColumn, model } = parsed.data;
  if (errorPath !== undefined && !isWorkspacePath(errorPath)) {
    res.status(400).json({ error: 'Invalid errorPath' });
    return;
  }

  // Build a focused auto-heal prompt
  const targetFile = errorPath || 'the active component';
  const lineInfo = errorLine ? ` at line ${errorLine}` : '';
  const columnInfo = errorColumn ? `:${errorColumn}` : '';
  const healPrompt = `CRITICAL FIX NEEDED: Fix the runtime preview error in file "${targetFile}"${lineInfo}${columnInfo}.\n\nError message: ${errorMessage}\n\nInstructions:\n1. Identify the exact cause of this runtime error\n2. Fix ONLY the broken code — do not refactor or change unrelated logic\n3. Ensure the fix compiles and runs without errors\n4. Preserve all existing functionality`;

  // Delegate to the existing chat handler with validated normalized fields
  req.body = {
    prompt: healPrompt,
    model: model || 'pipeline',
    activeFilePath: errorPath,
    previewErrors: [{ message: errorMessage, path: errorPath, line: errorLine, column: errorColumn }],
  };

  await chatHandler(req, res);
});

export default router;

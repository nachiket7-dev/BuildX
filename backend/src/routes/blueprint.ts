import { Router, Request, Response, NextFunction } from 'express';
import { BlueprintRequestSchema, BlueprintSchema, type Blueprint } from '../lib/types';
import { generateBlueprintAgentic, runAgenticBlueprintPipeline } from '../lib/orchestrator';
import { generateApplicationCode } from '../lib/codegen/agent';
import { revision } from '../lib/agent/validation';
import {
  saveBlueprint,
  getBlueprintForUser,
  getBlueprintOwnedByUser,
  getBlueprintMeta,
  listBlueprints,
  reserveDailyUsageSlot,
  releaseDailyUsageSlot,
  updateBlueprintVisibility,
  updateBlueprintJson,
  updateBlueprintGithubUrl,
  getUserById,
  getBlueprintAny,
  getBlueprintFiles,
  getBlueprintFile,
  saveBlueprintFilesAtomically,
  listBlueprintVersions,
  getBlueprintVersion,
  restoreBlueprintVersion,
} from '../lib/db';
import { sendSSE, endSSE } from '../lib/stream';
import { streamScaffoldZip, generateMonorepoFiles } from '../lib/scaffold';
import { generateAgentExportFiles, generateBlueprintJsonFile, type BlueprintExportMeta } from '../lib/agentExports';
import { generateSpecDocFiles } from '../lib/specExports';
import { refineBlueprint } from '../lib/refine';
import { coerceBlueprintInput, appendIntakeToIdea } from '../lib/normalizeBlueprint';
import {
  resolveModelKey,
  resolveModelId,
  isPremiumModel,
  getProviderHealth,
} from '../lib/llm/router';
import { ProviderCapacityError } from '../lib/llm/providerFailure';
import { generatePreviewToken, isValidPreviewToken, requireAuth, optionalAuth } from '../lib/auth';
import { getPreviewSession, startPreviewSession, stopPreviewSession } from '../lib/preview/runner';
import rateLimit from 'express-rate-limit';

const router = Router();

// When the durable transport is activated, old clients must upgrade rather than
// bypass queue admission, fencing and candidate review through legacy endpoints.
router.use((req, res, next) => {
  if (process.env.AGENT_QUEUE_ENABLED === 'true' && req.method === 'POST' &&
      (/^\/(generate|generate-stream|refine|regenerate|regenerate-stream)$/.test(req.path) || /^\/[^/]+\/(codegen|refine)$/.test(req.path))) {
    res.status(409).json({ error: 'Durable execution is enabled. Reload the updated application to submit a queued job.' });
    return;
  }
  next();
});

// Stricter limiter for AI generation only (expensive Groq calls)
const blueprintLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,             // 10 generations per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Blueprint rate limit hit. Max 10 blueprints per minute.' },
});


const GPT_OSS_DAILY_LIMIT = 5;
const MAX_REFINE_PROMPT_LENGTH = 16000;
const GITHUB_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;

function parseGithubRepoUrl(rawUrl: unknown): { owner: string; repo: string } | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : trimmed.startsWith('github.com/')
      ? `https://${trimmed}`
      : '';
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (!/(^|\.)github\.com$/i.test(parsed.hostname)) return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) return null;
    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, '');
    if (
      !GITHUB_SEGMENT_PATTERN.test(owner) ||
      !GITHUB_SEGMENT_PATTERN.test(repo) ||
      owner === '.' || owner === '..' ||
      repo === '.' || repo === '..' ||
      owner.includes('..') || repo.includes('..')
    ) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
}

function normalizeRepoSlug(appName: unknown): string {
  if (typeof appName !== 'string') return 'generated-scaffold';
  const slug = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || 'generated-scaffold';
}

function attachModelMeta(blueprint: Blueprint, model?: string): Blueprint {
  // The pipeline records the provider/model that actually completed the first
  // stage. Preserve it instead of relabeling the result with the request key.
  return blueprint.modelUsed ? blueprint : model ? { ...blueprint, modelUsed: model } : blueprint;
}

function createBuildxExportMeta(id?: string): BlueprintExportMeta | undefined {
  if (!id) return undefined;
  const baseUrl = (process.env.BUILDX_APP_URL || 'https://my-buildx.vercel.app').replace(/\/+$/, '');
  return {
    buildxId: id,
    buildxUrl: `${baseUrl}/blueprint/${id}`,
  };
}

function validateOptionalModel(res: Response, model?: string): boolean {
  if (!model || model === 'pipeline') return true;
  try {
    resolveModelKey(model);
    return true;
  } catch {
    res.status(400).json({ error: `Unknown model: ${model}` });
    return false;
  }
}

function validateRefinePrompt(res: Response, text: unknown, field: 'message' | 'prompt'): text is string {
  const label = field === 'message' ? 'Refinement message' : 'Refinement prompt';
  if (!text || typeof text !== 'string' || text.trim().length < 3) {
    res.status(400).json({
      error: 'Invalid request',
      details: [{ field, message: `${label} must be at least 3 characters` }],
    });
    return false;
  }
  if (text.length > MAX_REFINE_PROMPT_LENGTH) {
    res.status(400).json({
      error: 'Invalid request',
      details: [{ field, message: `${label} must be under ${MAX_REFINE_PROMPT_LENGTH} characters` }],
    });
    return false;
  }
  return true;
}

function handleRefineError(res: Response, next: NextFunction, err: unknown, model: string | undefined, tag: string): void {
  const errObj = err as { message?: string; status?: number } | undefined;
  const msg = errObj?.message || 'Refinement failed';
  if (errObj?.status === 409) {
    res.status(409).json({ error: msg });
    return;
  }
  if (msg.includes('Daily limit')) {
    res.status(429).json({ error: msg });
    return;
  }
  console.error(`[${tag}] Error:`, msg);
  if (
    msg.includes('JSON') ||
    msg.includes('malformed') ||
    msg.includes('empty response') ||
    msg.includes('No valid JSON')
  ) {
    res.status(502).json({ error: msg });
    return;
  }
  const friendly = toFriendlyLLMError(msg, model);
  if (err instanceof ProviderCapacityError || isLLMRateLimit(msg)) {
    res.status(429).json({ error: friendly });
    return;
  }
  if (msg.includes('API key') || msg.includes('401') || msg.includes('authentication')) {
    res.status(502).json({ error: friendly });
    return;
  }
  next(err);
}

function isPublicSafeFile(filePath: string): boolean {
  return !/(^|\/)\.env($|\.)/.test(filePath) && !filePath.startsWith('backend/');
}

function githubFetch(url: string, options: RequestInit = {}, timeoutMs = 15000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('GitHub API request timed out')), timeoutMs);
  return fetch(url, {
    ...options,
    signal: controller.signal as any,
  }).finally(() => clearTimeout(timer));
}

async function reservePremiumUsageIfNeeded(userId: string, model?: string): Promise<string | null> {
  if (!isPremiumModel(model)) return null;
  return reserveDailyUsageSlot(userId, resolveModelId(model), GPT_OSS_DAILY_LIMIT);
}

async function releaseReservedUsage(userId: string, model: string | undefined, reservedDate: string | null): Promise<void> {
  if (!reservedDate || !isPremiumModel(model)) return;
  await releaseDailyUsageSlot(userId, resolveModelId(model), reservedDate).catch(() => {});
}

function isClientAborted(req: Request): boolean {
  return Boolean(req.aborted || (req.socket as { destroyed?: boolean }).destroyed);
}

/** Detects LLM rate-limit / token / quota errors across providers. */
function isLLMRateLimit(message: string): boolean {
  const m = message.toLowerCase();
  return (
    m.includes('rate limit') ||
    m.includes('rate_limit') ||
    m.includes('tokens per minute') ||
    m.includes('tpm') ||
    m.includes('token limit') ||
    m.includes('quota') ||
    m.includes('resourceexhausted') ||
    m.includes('too many requests') ||
    m.includes('too large') ||
    m.includes('maximum context length') ||
    (m.includes('reduce') && m.includes('max_tokens'))
  );
}

/** Converts raw LLM SDK error text into a clear, actionable user message. */
function toFriendlyLLMError(message: string, model?: string): string {
  if (isLLMRateLimit(message)) {
    return (
      'The AI provider hit a token or rate limit for this request. ' +
      'Wait ~60 seconds and try again, or switch to a high-quota model (e.g. Gemini 3.5 Flash-Lite, Flint v1, or GLM 4.7 Flash).'
    );
  }

  const lower = message.toLowerCase();
  if (lower.includes('api key') || message.includes('401')) {
    if (model?.startsWith('gemini') || model?.startsWith('gemma') || lower.includes('gemini')) {
      return 'Gemini authentication failed. Verify GEMINI_API_KEY on the server.';
    }
    if (lower.includes('openrouter')) {
      return 'OpenRouter authentication failed. Verify OPENROUTER_API_KEY on the server.';
    }
    if (model === 'glm-4.7-flash' || lower.includes('z.ai') || lower.includes('zai')) {
      return 'Z.ai authentication failed. Verify ZAI_API_KEY on the server.';
    }
    if (model?.includes('nemotron') || lower.includes('nvidia')) {
      return 'NVIDIA authentication failed. Verify NVIDIA_API_KEY on the server.';
    }
    return 'Groq authentication failed. Verify GROQ_API_KEY on the server.';
  }

  return message;
}

function validateBlueprintId(id: string): boolean {
  return Boolean(id && id.length >= 6 && id.length <= 16);
}

// Public health check (no auth)
router.get('/health', (_req: Request, res: Response) => {
  const providers = getProviderHealth();
  const configured = Object.values(providers).filter((p) => p.configured);
  const autoReady = Boolean(
    providers.gemini?.configured ||
    providers.openrouter?.configured ||
    providers.zai?.configured ||
    providers.nvidia?.configured ||
    providers.custom?.configured,
  );
  res.json({
    service: 'blueprint',
    ready: configured.length > 0,
    autoReady,
    providers,
    message: autoReady
      ? `${configured.map((p) => p.label).join(', ')} configured; provider availability is checked per request`
      : configured.length > 0
      ? `${configured.map((p) => p.label).join(', ')} configured; Auto recommends GEMINI_API_KEY, OPENROUTER_API_KEY, or ZAI_API_KEY`
      : 'No LLM API keys configured — add GEMINI_API_KEY, OPENROUTER_API_KEY, ZAI_API_KEY, or GROQ_API_KEY',
  });
});

router.post(
  '/generate',
  requireAuth,
  blueprintLimiter,
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const parseResult = BlueprintRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: 'Invalid request',
        details: parseResult.error.issues.map((i) => ({
          field: i.path.join('.'),
          message: i.message,
        })),
      });
      return;
    }

    const { idea, model, stack, intake } = parseResult.data;
    if (!validateOptionalModel(res, model)) return;
    const promptIdea = appendIntakeToIdea(idea, intake);
    const userId = req.user!.userId;
    console.log(`[Blueprint] Generating for idea: "${idea.slice(0, 80)}..." with stack:`, stack);

    let reservedDate: string | null = null;
    try {
      reservedDate = await reservePremiumUsageIfNeeded(userId, model);
      const blueprint = await runAgenticBlueprintPipeline(promptIdea, model, undefined, stack);
      const id = await saveBlueprint(idea, attachModelMeta(blueprint, model), userId, false);
      console.log(`[Blueprint] Success: ${blueprint.appName} (id: ${id})`);
      console.log('--- GENERATED BLUEPRINT LAYOUT ---', { id, layoutParadigm: blueprint.layoutParadigm, productArchetype: blueprint.productArchetype });
      res.json({ success: true, data: attachModelMeta(blueprint, model), id });
    } catch (err) {
      await releaseReservedUsage(userId, model, reservedDate);
      if ((err as Error).message.includes('Daily limit')) {
        res.status(429).json({ error: (err as Error).message });
        return;
      }
      console.error('[Blueprint] Error:', (err as Error).message);
      next(err);
    }
  }
);

router.post('/generate-stream', requireAuth, blueprintLimiter, async (req: Request, res: Response): Promise<void> => {
  const parseResult = BlueprintRequestSchema.safeParse(req.body);
  if (!parseResult.success) {
    res.status(400).json({
      error: 'Invalid request',
      details: parseResult.error.issues.map((i) => ({
        field: i.path.join('.'),
        message: i.message,
      })),
    });
    return;
  }

  const { idea, model, stack, intake } = parseResult.data;
  if (!validateOptionalModel(res, model)) return;
  const promptIdea = appendIntakeToIdea(idea, intake);
  const userId = req.user!.userId;
  console.log(`[Blueprint:stream] Generating for idea: "${idea.slice(0, 80)}..." with stack:`, stack);

  let reservedDate: string | null = null;
  try {
    reservedDate = await reservePremiumUsageIfNeeded(userId, model);
    req.socket.setTimeout(10 * 60 * 1000); // 10 minutes
    const blueprint = await generateBlueprintAgentic(promptIdea, res, model, stack);

    // Unconditional DB persistence: generated blueprint specs are always preserved
    try {
      const id = await saveBlueprint(idea, attachModelMeta(blueprint, model), userId, false);
      console.log(`[Blueprint:stream] Success: ${blueprint.appName} (id: ${id})`);
      console.log('--- GENERATED BLUEPRINT LAYOUT ---', { id, layoutParadigm: blueprint.layoutParadigm, productArchetype: blueprint.productArchetype });
      sendSSE(res, 'saved', { id });
      endSSE(res);
    } catch (saveErr) {
      await releaseReservedUsage(userId, model, reservedDate);
      console.error('[Blueprint:stream] Save error:', (saveErr as Error).message);
      if (!res.writableEnded) {
        const msg = 'Blueprint generated but could not be saved. Check your database connection.';
        sendSSE(res, 'error', { error: msg, message: msg });
        endSSE(res);
      }
    }
  } catch (err) {
    await releaseReservedUsage(userId, model, reservedDate);
    const rawMessage = (err as Error).message || 'Unknown error';
    console.error('[Blueprint:stream] Error:', rawMessage);
    sendStreamFailure(res, err, model);
  }
});

function sendStreamFailure(res: Response, err: unknown, model?: string, genericFailure?: string): void {
  const errObj = err as { message?: string; status?: number } | undefined;
  const rawMessage = errObj?.message || (err instanceof Error ? err.message : 'Unknown error');
  const isCapacityOrQuota =
    err instanceof ProviderCapacityError ||
    rawMessage.includes('Daily limit') ||
    isLLMRateLimit(rawMessage);
  const message = rawMessage.includes('Daily limit')
    ? rawMessage
    : isCapacityOrQuota || errObj?.status === 409 || !genericFailure
      ? toFriendlyLLMError(rawMessage, model)
      : genericFailure;

  if (!res.headersSent) {
    const status = errObj?.status === 409 ? 409 : isCapacityOrQuota ? 429 : 500;
    res.status(status).json({ error: message });
    return;
  }
  if (!res.writableEnded) {
    sendSSE(res, 'error', { error: message, message });
    endSSE(res);
  }
}

/** Triggers streaming file-by-file code generation for a blueprint */
router.post('/:id/codegen', requireAuth, blueprintLimiter, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  const { model } = req.body;

  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }
  if (!validateOptionalModel(res, model)) return;

  let reservedDate: string | null = null;
  try {
    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    reservedDate = await reservePremiumUsageIfNeeded(req.user!.userId, model);

    // Extend socket timeout for large models before generateApplicationCode locks and initializes SSE.
    req.socket.setTimeout(10 * 60 * 1000); // 10 minutes

    // Run the codegen agent (acquires workspace lock before initSSE)
    await generateApplicationCode(id, blueprint.parsedBlueprint, res, model);
    
    // Close SSE connection
    endSSE(res);
  } catch (err: any) {
    await releaseReservedUsage(req.user!.userId, model, reservedDate);
    const rawMessage = err?.message || 'Unknown error';
    console.error('[Codegen Route] Error:', rawMessage);
    sendStreamFailure(res, err, model, 'Code generation failed. Please try again.');
  }
});

router.post('/export', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId || '';
    const id = req.query.id as string | undefined;
    const mode = req.query.mode === 'agent' ? 'agent' : 'full';

    if (id) {
      if (!validateBlueprintId(id)) {
        res.status(400).json({ error: 'Invalid blueprint ID' });
        return;
      }
      const result = await getBlueprintForUser(id, userId, { incrementViews: false });
      if (!result) {
        res.status(404).json({ error: 'Blueprint not found' });
        return;
      }
      console.log(`[Scaffold] Exporting blueprint ${id} (mode=${mode}): ${result.parsedBlueprint.appName}`);
      const isOwner = Boolean(userId && result.userId === userId);
      const rawFiles = mode === 'agent' ? [] : await getBlueprintFiles(id);
      const savedFiles = isOwner ? rawFiles : rawFiles.filter(f => isPublicSafeFile(f.path));
      streamScaffoldZip(
        result.parsedBlueprint,
        res,
        savedFiles.length ? Object.fromEntries(savedFiles.map(f => [f.path, f.content])) : undefined,
        { mode, meta: createBuildxExportMeta(id) },
      );
      return;
    }

    const parseResult = BlueprintSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: 'Invalid blueprint data. Provide a valid blueprint JSON or ?id=xxx query param.',
      });
      return;
    }

    console.log(`[Scaffold] Exporting blueprint (mode=${mode}): ${parseResult.data.appName}`);
    streamScaffoldZip(parseResult.data, res, undefined, { mode });
  } catch (err) {
    console.error('[Scaffold] Error:', (err as Error).message);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Failed to generate project scaffold' });
    }
  }
});

router.post('/export-github', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const { id: blueprintId } = req.body;
    let { blueprint } = req.body;
    let exportFiles: Record<string, string> | undefined;
    if (blueprintId) {
      const owned = await getBlueprintOwnedByUser(blueprintId, req.user!.userId);
      if (!owned) { res.status(404).json({ error: "Blueprint not found" }); return; }
      blueprint = owned.parsedBlueprint;
      const saved = await getBlueprintFiles(blueprintId);
      if (saved.length) exportFiles = Object.fromEntries(saved.map(f => [f.path, f.content]));
    } else {
      const parsed = BlueprintSchema.safeParse(blueprint);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid blueprint data for GitHub export' });
        return;
      }
      blueprint = parsed.data;
    }

    const userId = req.user!.userId;
    const userRecord = await getUserById(userId);

    if (!userRecord || !userRecord.githubToken) {
      res.status(400).json({
        error: 'Your GitHub account is not linked. Please connect with GitHub to export repositories.',
        require_github_auth: true
      });
      return;
    }

    const githubToken = userRecord.githubToken;
    const baseRepoName = normalizeRepoSlug(blueprint.appName);

    console.log(`[GitHub Export] Starting export for "${blueprint.appName}" to GitHub...`);

    // 1. Get user profile and verify token scopes
    const userProfileRes = await githubFetch('https://api.github.com/user', {
      headers: {
        'Authorization': `token ${githubToken}`,
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      }
    });

    if (!userProfileRes.ok) {
      if (userProfileRes.status === 401) {
        throw new Error('Your GitHub token has expired. Please re-link your GitHub account from the user menu.');
      }
      throw new Error(`Failed to fetch GitHub profile: ${userProfileRes.statusText}`);
    }

    // Check that the token has repo scope
    const tokenScopes = userProfileRes.headers.get('x-oauth-scopes') || '';
    if (!tokenScopes.includes('repo')) {
      throw new Error('Your GitHub token does not have repository access. Please re-link your GitHub account to grant the "repo" permission.');
    }

    const userProfile = await userProfileRes.json() as { login: string };
    const owner = userProfile.login;
    let repoOwner = owner;

    // 2. Create the repository on GitHub (handle name conflicts) or verify existing
    let createdRepoName = '';
    let repoHtmlUrl = '';
    let defaultBranch = 'main';
    let isExistingRepo = false;

    // Check if the blueprint already has a githubUrl
    if (blueprint.githubUrl) {
      const parsedRepo = parseGithubRepoUrl(blueprint.githubUrl);
      if (parsedRepo) {
        const { owner: urlOwner, repo: urlRepo } = parsedRepo;

        console.log(`[GitHub Export] Found existing repository in blueprint: ${urlOwner}/${urlRepo}. Verifying accessibility...`);
        const checkRepoRes = await githubFetch(`https://api.github.com/repos/${urlOwner}/${urlRepo}`, {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'BuildX-App',
            'Accept': 'application/vnd.github.v3+json',
          }
        });

        if (checkRepoRes.ok) {
          const checkRepoInfo = await checkRepoRes.json() as { name: string; default_branch?: string; html_url: string };
          createdRepoName = checkRepoInfo.name;
          repoHtmlUrl = checkRepoInfo.html_url;
          defaultBranch = checkRepoInfo.default_branch || 'main';
          isExistingRepo = true;
          repoOwner = urlOwner;
          console.log(`[GitHub Export] Verified existing repository: ${repoOwner}/${createdRepoName}. Will push updates to it.`);
        } else {
          console.log(`[GitHub Export] Existing repository not accessible or deleted (status: ${checkRepoRes.status}). Will create a new repository.`);
        }
      }
    }

    if (!isExistingRepo) {
      let repoName = baseRepoName;
      let createRepoRes: globalThis.Response | null = null;
      let repoCreated = false;

      for (let attempt = 0; attempt < 5; attempt++) {
        const candidateName = attempt === 0 ? repoName : `${baseRepoName}-${attempt}`;
        createRepoRes = await githubFetch('https://api.github.com/user/repos', {
          method: 'POST',
          headers: {
            'Authorization': `token ${githubToken}`,
            'Content-Type': 'application/json',
            'User-Agent': 'BuildX-App',
            'Accept': 'application/vnd.github.v3+json',
          },
          body: JSON.stringify({
            name: candidateName,
            description: (blueprint.description || 'Scaffolded by BuildX AI App Architect').slice(0, 350),
            auto_init: true,
            private: true
          })
        });

        if (createRepoRes.ok) {
          repoName = candidateName;
          repoCreated = true;
          break;
        }

        // Check if it's a name conflict (422 with "name already exists")
        const errData = await createRepoRes.json() as { message?: string; errors?: Array<{ message?: string }> };
        const isNameConflict = createRepoRes.status === 422 &&
          (errData.errors?.some(e => e.message?.includes('name already exists')) ||
           errData.message?.includes('name already exists'));

        if (!isNameConflict) {
          // Not a name conflict — real error, throw immediately
          const details = errData.errors?.map(e => e.message).join('; ') || '';
          throw new Error(`Failed to create repository "${candidateName}": ${errData.message || createRepoRes.statusText}${details ? ` (${details})` : ''}`);
        }

        console.log(`[GitHub Export] Repo "${candidateName}" already exists, trying next name...`);
      }

      if (!repoCreated || !createRepoRes) {
        throw new Error(`Could not create repository — all name variants of "${baseRepoName}" already exist on your GitHub account.`);
      }

      const repoInfo = await createRepoRes.json() as { html_url: string; name: string; default_branch?: string };
      createdRepoName = repoInfo.name;
      repoHtmlUrl = repoInfo.html_url;
      defaultBranch = repoInfo.default_branch || 'main';

      // Wait a brief moment to let GitHub propagate branch creation
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }

    // 3. Get the latest commit ref on heads/defaultBranch
    const refRes = await githubFetch(`https://api.github.com/repos/${repoOwner}/${createdRepoName}/git/refs/heads/${defaultBranch}`, {
      headers: {
        'Authorization': `token ${githubToken}`,
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      }
    });

    if (!refRes.ok) {
      throw new Error(`Failed to fetch ${defaultBranch} branch ref: ${refRes.statusText}`);
    }

    const refData = await refRes.json() as { object: { sha: string } };
    const baseCommitSha = refData.object.sha;

    // Get the tree SHA of that commit
    const commitRes = await githubFetch(`https://api.github.com/repos/${repoOwner}/${createdRepoName}/git/commits/${baseCommitSha}`, {
      headers: {
        'Authorization': `token ${githubToken}`,
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      }
    });
    if (!commitRes.ok) {
      throw new Error(`Failed to fetch commit tree: ${commitRes.statusText}`);
    }
    const commitData = await commitRes.json() as { tree: { sha: string } };
    const baseTreeSha = commitData.tree.sha;

    // 4. Generate monorepo files dictionary (always include agent-ready & spec docs unless overridden)
    const buildxMeta = createBuildxExportMeta(typeof blueprintId === 'string' && blueprintId ? blueprintId : undefined);
    const files = exportFiles
      ? {
          ...generateAgentExportFiles(blueprint, buildxMeta),
          ...generateSpecDocFiles(blueprint),
          ...exportFiles,
          ...(buildxMeta ? { 'blueprint.json': generateBlueprintJsonFile(blueprint, buildxMeta) } : {}),
        }
      : generateMonorepoFiles(blueprint, buildxMeta);

    // 5. Create a new Git Tree with all files
    const treeEntries = Object.entries(files).map(([filepath, content]) => ({
      path: filepath,
      mode: '100644',
      type: 'blob',
      content: content
    }));

    const createTreeRes = await githubFetch(`https://api.github.com/repos/${repoOwner}/${createdRepoName}/git/trees`, {
      method: 'POST',
      headers: {
        'Authorization': `token ${githubToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      },
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeEntries
      })
    });

    if (!createTreeRes.ok) {
      const errData = await createTreeRes.json() as { message?: string };
      throw new Error(`Failed to create Git Tree: ${errData.message || createTreeRes.statusText}`);
    }
    const treeData = await createTreeRes.json() as { sha: string };
    const newTreeSha = treeData.sha;

    // 6. Create a commit pointing to the new tree
    const createCommitRes = await githubFetch(`https://api.github.com/repos/${repoOwner}/${createdRepoName}/git/commits`, {
      method: 'POST',
      headers: {
        'Authorization': `token ${githubToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      },
      body: JSON.stringify({
        message: isExistingRepo
          ? 'Refined project scaffold update by BuildX AI App Architect'
          : 'Initial project scaffold generated by BuildX AI App Architect',
        tree: newTreeSha,
        parents: [baseCommitSha]
      })
    });

    if (!createCommitRes.ok) {
      throw new Error(`Failed to create commit: ${createCommitRes.statusText}`);
    }
    const newCommitData = await createCommitRes.json() as { sha: string };
    const newCommitSha = newCommitData.sha;

    // 7. Update reference heads/defaultBranch to point to the new commit
    const updateRefRes = await githubFetch(`https://api.github.com/repos/${repoOwner}/${createdRepoName}/git/refs/heads/${defaultBranch}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `token ${githubToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'BuildX-App',
        'Accept': 'application/vnd.github.v3+json',
      },
      body: JSON.stringify({
        sha: newCommitSha,
        force: false
      })
    });

    if (!updateRefRes.ok) {
      throw new Error(`Failed to update ${defaultBranch} branch reference: ${updateRefRes.statusText}`);
    }

    console.log(`[GitHub Export] Successfully exported "${blueprint.appName}" to: ${repoHtmlUrl}`);

    // Update the blueprint JSON in database if it exists
    if (blueprintId) {
      try {
        await updateBlueprintGithubUrl(blueprintId, userId, repoHtmlUrl);
      } catch (dbErr) {
        console.error('[GitHub Export] Failed to update blueprint with githubUrl:', dbErr);
      }
    }

    res.json({
      success: true,
      repoUrl: repoHtmlUrl,
      message: isExistingRepo
        ? 'Successfully pushed refined blueprint updates to your GitHub repository!'
        : 'Successfully exported scaffold code to GitHub repository!',
    });
  } catch (err) {
    console.error('[GitHub Export] Error:', (err as Error).message);
    if (!res.headersSent) {
      res.status(500).json({ error: (err as Error).message || 'Failed to export to GitHub' });
    }
  }
});

router.post('/check-github-repo', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const { githubUrl, appName, id: blueprintId } = req.body;
    const userId = req.user!.userId;
    if (blueprintId !== undefined && blueprintId !== null && blueprintId !== '') {
      if (typeof blueprintId !== 'string' || !validateBlueprintId(blueprintId)) {
        res.status(400).json({ error: 'Invalid blueprint ID' });
        return;
      }
      const owned = await getBlueprintOwnedByUser(blueprintId, userId);
      if (!owned) {
        res.status(404).json({ error: 'Blueprint not found or not owned by you' });
        return;
      }
    }
    const userRecord = await getUserById(userId);
    if (!userRecord || !userRecord.githubToken) {
      res.json({ exists: false });
      return;
    }

    const githubToken = userRecord.githubToken;
    let exists = false;
    let resolvedUrl = '';

    // 1. If githubUrl is provided, check it first
    const parsedRepo = parseGithubRepoUrl(githubUrl);
    if (parsedRepo) {
      const { owner, repo } = parsedRepo;
      const checkRepoRes = await githubFetch(`https://api.github.com/repos/${owner}/${repo}`, {
        headers: {
          'Authorization': `token ${githubToken}`,
          'User-Agent': 'BuildX-App',
          'Accept': 'application/vnd.github.v3+json',
        }
      });

      if (checkRepoRes.ok) {
        const repoInfo = await checkRepoRes.json() as { html_url: string };
        exists = true;
        resolvedUrl = repoInfo.html_url;
      }
    }

    let isHeuristicMatch = false;

    // 2. If it did not exist or wasn't provided, try to find a repository with the default app name
    if (!exists && appName && typeof appName === 'string') {
      const sanitizedAppSlug = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (sanitizedAppSlug) {
        const userProfileRes = await githubFetch('https://api.github.com/user', {
          headers: {
            'Authorization': `token ${githubToken}`,
            'User-Agent': 'BuildX-App',
            'Accept': 'application/vnd.github.v3+json',
          }
        });

        if (userProfileRes.ok) {
          const userProfile = await userProfileRes.json() as { login: string };
          const owner = userProfile.login;

          const checkRepoRes = await githubFetch(`https://api.github.com/repos/${owner}/${sanitizedAppSlug}`, {
            headers: {
              'Authorization': `token ${githubToken}`,
              'User-Agent': 'BuildX-App',
              'Accept': 'application/vnd.github.v3+json',
            }
          });

          if (checkRepoRes.ok) {
            const repoInfo = await checkRepoRes.json() as { html_url: string };
            exists = true;
            resolvedUrl = repoInfo.html_url;
            isHeuristicMatch = true;
            console.log(`[Check GitHub Repo] Self-healed/found repository for app "${appName}": ${resolvedUrl}`);
          }
        }
      }
    }

    // 3. If we found a repository, self-heal/update the database blueprint record with the githubUrl
    if (exists && resolvedUrl && blueprintId && !isHeuristicMatch) {
      try {
        const blueprintRecord = await getBlueprintOwnedByUser(blueprintId, userId);
        if (blueprintRecord && !blueprintRecord.parsedBlueprint.githubUrl) {
          await updateBlueprintGithubUrl(blueprintId, userId, resolvedUrl);
          console.log(`[Check GitHub Repo] Successfully updated blueprint ${blueprintId} database record with githubUrl: ${resolvedUrl}`);
        }
      } catch (dbErr) {
        console.error('[Check GitHub Repo] Database update error:', dbErr);
      }
    }

    res.json({ exists, repoUrl: resolvedUrl });
  } catch (err) {
    console.error('[Check GitHub Repo] Error:', (err as Error).message);
    res.json({ exists: false });
  }
});

router.post('/refine', requireAuth, blueprintLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { blueprint, message, model, id: blueprintId } = req.body;
  const userId = req.user!.userId;

  if (!validateRefinePrompt(res, message, 'message')) return;
  if (blueprintId && !validateBlueprintId(blueprintId)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }
  if (!blueprintId && (!blueprint || typeof blueprint !== 'object')) {
    res.status(400).json({ error: 'Blueprint is required for refinement' });
    return;
  }
  if (!validateOptionalModel(res, model)) return;

  let reservedDate: string | null = null;
  try {
    let sourceBlueprint: Blueprint;
    let expectedRaw: string | undefined;

    if (blueprintId) {
      const ownedBlueprint = await getBlueprintOwnedByUser(blueprintId, userId);
      if (!ownedBlueprint) {
        res.status(404).json({ error: 'Blueprint not found or not owned by you' });
        return;
      }
      sourceBlueprint = coerceBlueprintInput(ownedBlueprint.parsedBlueprint, { skipScaffoldRegen: true });
      expectedRaw = ownedBlueprint.blueprint;
    } else {
      const coerced = coerceBlueprintInput(blueprint, { skipScaffoldRegen: true });
      const parsed = BlueprintSchema.safeParse(coerced);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid blueprint payload' });
        return;
      }
      sourceBlueprint = parsed.data;
    }

    reservedDate = await reservePremiumUsageIfNeeded(userId, model);
    const refined = await refineBlueprint(sourceBlueprint, message.trim(), model);
    const refinedWithModel = attachModelMeta(refined, model || sourceBlueprint.modelUsed);

    if (blueprintId) {
      const saved = await updateBlueprintJson(blueprintId, userId, refinedWithModel, {
        expectedRaw,
        versionSource: 'refine',
        versionSummary: message.trim().slice(0, 160),
      });
      if (!saved) {
        res.status(404).json({ error: 'Blueprint not found or not owned by you' });
        return;
      }
      // Saved workspace files remain authoritative; specification changes do not delete edits.
    }

    console.log(`[Refine] Success: ${refined.appName}`);
    res.json({ success: true, data: refinedWithModel });
  } catch (err) {
    await releaseReservedUsage(userId, model, reservedDate);
    handleRefineError(res, next, err, model, 'Refine');
  }
});

router.post('/regenerate-stream', requireAuth, blueprintLimiter, async (req: Request, res: Response): Promise<void> => {
  const { id: blueprintId, model } = req.body;
  const userId = req.user!.userId;

  if (!blueprintId || !validateBlueprintId(blueprintId)) {
    res.status(400).json({ error: 'Valid blueprint ID is required' });
    return;
  }
  if (!validateOptionalModel(res, model)) return;

  let reservedDate: string | null = null;
  try {
    const existing = await getBlueprintOwnedByUser(blueprintId, userId);
    if (!existing) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    const originalIdea = existing.idea;
    console.log(`[Regenerate:stream] Re-generating blueprint ${blueprintId} from idea: "${originalIdea.slice(0, 80)}..."`);

    reservedDate = await reservePremiumUsageIfNeeded(userId, model);
    req.socket.setTimeout(10 * 60 * 1000); // 10 minutes
    const blueprint = await generateBlueprintAgentic(originalIdea, res, model, existing.parsedBlueprint.stack);

    if (isClientAborted(req)) {
      await releaseReservedUsage(userId, model, reservedDate);
      return;
    }

    if (existing.parsedBlueprint.githubUrl) {
      blueprint.githubUrl = existing.parsedBlueprint.githubUrl;
    }

    const blueprintWithModel = attachModelMeta(blueprint, model || existing.parsedBlueprint.modelUsed);
    const saved = await updateBlueprintJson(blueprintId, userId, blueprintWithModel, {
      expectedRaw: existing.blueprint,
      versionSource: 'regenerate',
      versionSummary: 'Regenerated specification from original idea',
    });
    if (!saved) {
      await releaseReservedUsage(userId, model, reservedDate);
      if (!res.writableEnded) {
        const msg = 'Failed to save regenerated blueprint';
        sendSSE(res, 'error', { error: msg, message: msg });
        endSSE(res);
      }
      return;
    }

    console.log(`[Regenerate:stream] Success: ${blueprint.appName} (id: ${blueprintId})`);
    sendSSE(res, 'saved', { id: blueprintId });
    endSSE(res);
  } catch (err) {
    await releaseReservedUsage(userId, model, reservedDate);
    const rawMessage = (err as Error).message || 'Unknown error';
    console.error('[Regenerate:stream] Error:', rawMessage);
    sendStreamFailure(res, err, model);
  }
});

/** @deprecated Use POST /regenerate-stream — kept for backwards compatibility */
router.post('/regenerate', requireAuth, blueprintLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id: blueprintId, model } = req.body;
  const userId = req.user!.userId;

  if (!blueprintId || !validateBlueprintId(blueprintId)) {
    res.status(400).json({ error: 'Valid blueprint ID is required' });
    return;
  }
  if (!validateOptionalModel(res, model)) return;

  let reservedDate: string | null = null;
  try {
    const existing = await getBlueprintOwnedByUser(blueprintId, userId);
    if (!existing) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    const originalIdea = existing.idea;
    console.log(`[Regenerate] Re-generating blueprint ${blueprintId} from idea: "${originalIdea.slice(0, 80)}..."`);

    reservedDate = await reservePremiumUsageIfNeeded(userId, model);
    const blueprint = await runAgenticBlueprintPipeline(originalIdea, model, undefined, existing.parsedBlueprint.stack);

    if (existing.parsedBlueprint.githubUrl) {
      blueprint.githubUrl = existing.parsedBlueprint.githubUrl;
    }

    const blueprintWithModel = attachModelMeta(blueprint, model || existing.parsedBlueprint.modelUsed);
    const saved = await updateBlueprintJson(blueprintId, userId, blueprintWithModel, {
      expectedRaw: existing.blueprint,
      versionSource: 'regenerate',
      versionSummary: 'Regenerated specification from original idea',
    });
    if (!saved) {
      res.status(500).json({ error: 'Failed to save regenerated blueprint' });
      return;
    }

    console.log(`[Regenerate] Success: ${blueprint.appName} (id: ${blueprintId})`);
    res.json({ success: true, data: blueprintWithModel });
  } catch (err) {
    await releaseReservedUsage(userId, model, reservedDate);
    const errObj = err as { message?: string; status?: number } | undefined;
    if (errObj?.status === 409) {
      res.status(409).json({ error: errObj.message });
      return;
    }
    const msg = errObj?.message || 'Unknown error';
    if (msg.includes('Daily limit')) {
      res.status(429).json({ error: msg });
      return;
    }
    console.error('[Regenerate] Error:', msg);
    const friendly = toFriendlyLLMError(msg, model);
    if (err instanceof ProviderCapacityError || isLLMRateLimit(msg)) {
      res.status(429).json({ error: friendly });
      return;
    }
    next(err);
  }
});

router.get('/list', optionalAuth, async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const items = await listBlueprints(30);
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/meta', optionalAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const meta = await getBlueprintMeta(id, req.user?.userId || '');
    if (!meta) {
      res.status(404).json({ error: 'Blueprint not found' });
      return;
    }
    res.json({ success: true, data: meta });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', optionalAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const result = await getBlueprintForUser(id, req.user?.userId || '');
    if (!result) {
      res.status(404).json({ error: 'Blueprint not found' });
      return;
    }

    res.json({
      success: true,
      data: {
        ...result.parsedBlueprint,
        id: result.id,
        idea: result.idea,
        views: result.views,
        createdAt: result.createdAt,
        isPublic: result.isPublic,
        isOwner: Boolean(req.user?.userId && result.userId === req.user.userId),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id/visibility', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { is_public } = req.body;
  if (typeof is_public !== 'boolean') {
    res.status(400).json({ error: 'is_public must be a boolean' });
    return;
  }

  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const ok = await updateBlueprintVisibility(id, req.user!.userId, is_public);
    if (!ok) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    res.json({ success: true, is_public });
  } catch (err) {
    next(err);
  }
});

// ─── Blueprint Files Storage API Endpoints ───────────────────

/** List all generated files for a blueprint (metadata only) */
router.get('/:id/files', optionalAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const bp = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false });
    if (!bp) {
      res.status(404).json({ error: 'Blueprint not found or access denied' });
      return;
    }

    const isOwner = Boolean(req.user?.userId && bp.userId === req.user.userId);
    const rawFiles = await getBlueprintFiles(id);
    const files = isOwner ? rawFiles : rawFiles.filter(f => isPublicSafeFile(f.path));
    const fileList = files.map(f => ({ path: f.path, language: f.language }));
    res.json({ success: true, data: { files: fileList } });
  } catch (err) {
    next(err);
  }
});

/** List all generated files with full contents (single request — avoids N+1) */
router.get('/:id/files/contents', optionalAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const bp = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false });
    if (!bp) {
      res.status(404).json({ error: 'Blueprint not found or access denied' });
      return;
    }

    const isOwner = Boolean(req.user?.userId && bp.userId === req.user.userId);
    const rawFiles = await getBlueprintFiles(id);
    const files = isOwner ? rawFiles : rawFiles.filter(f => isPublicSafeFile(f.path));
    res.json({ success: true, data: { files } });
  } catch (err) {
    next(err);
  }
});

/** Retrieve a single blueprint file's content */
router.get('/:id/files/*', optionalAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  const filePath = req.params[0]; // Capture wildcard path matched by '*'

  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }
  if (!filePath) {
    res.status(400).json({ error: 'File path parameter is required' });
    return;
  }

  try {
    const bp = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false });
    if (!bp) {
      res.status(404).json({ error: 'Blueprint not found or access denied' });
      return;
    }

    const isOwner = Boolean(req.user?.userId && bp.userId === req.user.userId);
    if (!isOwner && !isPublicSafeFile(filePath)) {
      res.status(404).json({ error: `File not found: ${filePath}` });
      return;
    }

    const file = await getBlueprintFile(id, filePath);
    if (!file) {
      res.status(404).json({ error: `File not found: ${filePath}` });
      return;
    }

    res.json({ success: true, data: { file } });
  } catch (err) {
    next(err);
  }
});



// ─── Live Preview API Endpoints ──────────────────────────────

/** Fetch the compiled preview HTML page for the sandbox iframe */
router.get('/:id/preview', optionalAuth, async (req: Request, res: Response): Promise<void> => {
  const { id } = req.params;
  if (!validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  try {
    const ownedOrPublicBlueprint = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false });
    const previewToken = typeof req.query.token === 'string' ? req.query.token : '';
    const blueprint = ownedOrPublicBlueprint || (
      previewToken && isValidPreviewToken(previewToken, id)
        ? await getBlueprintAny(id)
        : null
    );
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found' });
      return;
    }

    const defaultOrigin = process.env.NODE_ENV === 'production'
      ? 'https://my-buildx.vercel.app'
      : 'http://localhost:5173';
    const origin = (process.env.FRONTEND_URL || process.env.ALLOWED_ORIGINS?.split(',')[0] || defaultOrigin).trim().replace(/\/$/, '');
    res.redirect(302, `${origin}/preview/${encodeURIComponent(id)}${previewToken ? '?token=' + encodeURIComponent(previewToken) : ''}`);
  } catch (err: any) {
    console.error('[Preview Route] Error:', err.message);
    res.status(500).send('<html><body><h3>Preview Generation Failed</h3><p>Unable to generate preview.</p></body></html>');
  }
});

/** Read-only frontend snapshot; signed preview access never exposes backend files. */
router.get('/:id/preview/source', optionalAuth, async (req, res, next) => {
  try {
    const id = req.params.id;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const blueprint = await getBlueprintForUser(id, req.user?.userId || '', { incrementViews: false }) ||
      (token && isValidPreviewToken(token, id) ? await getBlueprintAny(id) : null);
    if (!blueprint) { res.status(404).json({ error: 'Preview not found' }); return; }
    const saved = await getBlueprintFiles(id);
    const source = saved.length ? Object.fromEntries(saved.map(file => [file.path, file.content])) : generateMonorepoFiles(blueprint.parsedBlueprint);
    const files = Object.fromEntries(Object.entries(source).filter(([name]) => name.startsWith('frontend/') && !/(^|\/)\.env($|\.)/.test(name)));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ appName: blueprint.parsedBlueprint.appName, files, revision: revision(files), source: saved.length ? 'saved-workspace' : 'initial-scaffold' });
  } catch (error) { next(error); }
});

/** Create a short-lived URL that can be opened in a new tab or shared. */
router.post('/:id/preview/link', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }

    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    res.json({
      success: true,
      data: { path: `/api/blueprint/${id}/preview?token=${encodeURIComponent(generatePreviewToken(id))}` },
    });
  } catch (err) {
    next(err);
  }
});

// ─── Tier 3 Full-Stack Preview Runtime ────────────────────────────────────────

router.get('/:id/runtime', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }
    const blueprint = await getBlueprintForUser(id, req.user!.userId, { incrementViews: false });
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found' });
      return;
    }
    res.json({ success: true, data: getPreviewSession(id) });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/runtime/start', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }
    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    const saved = await getBlueprintFiles(id);
    const parsed = coerceBlueprintInput(
      typeof blueprint.blueprint === 'string' ? JSON.parse(blueprint.blueprint) : blueprint.blueprint,
      { skipScaffoldRegen: true },
    );
    const files = saved.length
      ? Object.fromEntries(saved.map((file) => [file.path, file.content]))
      : generateMonorepoFiles(parsed);
    const session = await startPreviewSession(id, files);
    res.status(session.available ? 200 : 503).json({ success: session.available, data: session });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/runtime/stop', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }
    const blueprint = await getBlueprintOwnedByUser(id, req.user!.userId);
    if (!blueprint) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    const session = await stopPreviewSession(id);
    res.json({ success: true, data: session });
  } catch (err) {
    next(err);
  }
});

// ─── POST /:id/refine ──────────────────────────────────────────────────────
// Fetch blueprint from DB → mutate via LLM → persist → return updated spec.
router.post('/:id/refine', requireAuth, blueprintLimiter, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const { id } = req.params;
  const { prompt, model } = req.body as { prompt?: string; model?: string };
  const userId = req.user!.userId;

  if (!id || !validateBlueprintId(id)) {
    res.status(400).json({ error: 'Invalid blueprint ID' });
    return;
  }

  if (!validateOptionalModel(res, model)) return;
  if (!validateRefinePrompt(res, prompt, 'prompt')) return;

  let reservedDate: string | null = null;
  try {
    const stored = await getBlueprintOwnedByUser(id, userId);
    if (!stored) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    const existingBlueprint = stored.parsedBlueprint as Blueprint;
    if (!existingBlueprint || typeof existingBlueprint !== 'object') {
      res.status(422).json({ error: 'Stored blueprint spec is malformed' });
      return;
    }

    reservedDate = await reservePremiumUsageIfNeeded(userId, model);

    const coerced = coerceBlueprintInput(existingBlueprint, { skipScaffoldRegen: true });
    const refined = await refineBlueprint(coerced, prompt.trim(), model);
    const refinedWithModel = attachModelMeta(refined, model || coerced.modelUsed);

    const saved = await updateBlueprintJson(id, userId, refinedWithModel, {
      expectedRaw: stored.blueprint,
      versionSource: 'refine',
      versionSummary: prompt.trim().slice(0, 160),
    });
    if (!saved) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }

    console.log(`[Refine/:id] Success id=${id} | app=${refined.appName}`);
    res.json({ success: true, data: refinedWithModel, blueprint: refinedWithModel });
  } catch (err) {
    await releaseReservedUsage(userId, model, reservedDate);
    handleRefineError(res, next, err, model, 'Refine/:id');
  }
});

// ─── Version History Endpoints (owner-only) ─────────────────────────────────

router.get('/:id/versions', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }
    const versions = await listBlueprintVersions(id, req.user!.userId);
    if (versions === null) {
      res.status(404).json({ error: 'Blueprint not found or not owned by you' });
      return;
    }
    res.json({ success: true, data: versions });
  } catch (err) {
    next(err);
  }
});

router.get('/:id/versions/:versionId', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id, versionId } = req.params;
    if (!validateBlueprintId(id) || !validateBlueprintId(versionId)) {
      res.status(400).json({ error: 'Invalid blueprint or version ID' });
      return;
    }
    const detail = await getBlueprintVersion(id, versionId, req.user!.userId);
    if (!detail) {
      res.status(404).json({ error: 'Version not found or access denied' });
      return;
    }
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/versions/:versionId/restore', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id, versionId } = req.params;
    if (!validateBlueprintId(id) || !validateBlueprintId(versionId)) {
      res.status(400).json({ error: 'Invalid blueprint or version ID' });
      return;
    }
    const restored = await restoreBlueprintVersion(id, versionId, req.user!.userId);
    if (!restored) {
      res.status(404).json({ error: 'Version not found or access denied' });
      return;
    }
    res.json({ success: true, data: restored });
  } catch (err) {
    next(err);
  }
});

// ─── Fork Public Blueprint ─────────────────────────────────────────────────

router.post('/:id/fork', requireAuth, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    if (!validateBlueprintId(id)) {
      res.status(400).json({ error: 'Invalid blueprint ID' });
      return;
    }

    const userId = req.user!.userId;
    const source = await getBlueprintForUser(id, userId, { incrementViews: false });
    if (!source) {
      res.status(404).json({ error: 'Blueprint not found' });
      return;
    }

    const isOwner = source.userId === userId;
    const parsedSource = source.parsedBlueprint as Blueprint;
    const { githubUrl: _strippedGithubUrl, ...withoutGithub } = parsedSource;
    const forkedBp = coerceBlueprintInput(
      {
        ...withoutGithub,
        appName: isOwner ? `${parsedSource.appName || 'Blueprint'} (Copy)` : parsedSource.appName,
      },
      { skipScaffoldRegen: true },
    );

    const newId = await saveBlueprint(
      source.idea || forkedBp.description || forkedBp.appName,
      forkedBp,
      userId,
      false,
    );

    const rawFiles = await getBlueprintFiles(id);
    const filesToCopy = isOwner ? rawFiles : rawFiles.filter((f) => isPublicSafeFile(f.path));
    if (filesToCopy.length > 0) {
      await saveBlueprintFilesAtomically(
        newId,
        filesToCopy.map((f) => ({ path: f.path, content: f.content, language: f.language })),
      );
    }

    res.status(201).json({ success: true, data: { id: newId, blueprint: forkedBp } });
  } catch (err) {
    next(err);
  }
});

export default router;

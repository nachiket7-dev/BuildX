import { LLMProvider, LLMMessage, CompletionOptions, PipelineStage, PipelineRoute } from './types';
import { GroqProvider } from './groq';
import { NvidiaProvider } from './nvidia';
import { GeminiProvider } from './gemini';
import { OpenRouterProvider } from './openrouter';
import { ZaiProvider } from './zai';
import { MistralProvider } from './mistral';
import { CustomOpenAIProvider } from './customOpenAI';
import { CooldownStore, createDefaultCooldownStore } from './cooldownStore';
import { isTransientProviderFailure, ProviderCapacityError, retryAfterMs } from './providerFailure';
import {
  SPECIALIST_MODELS,
  prototypeModelsEnabled,
  isProviderConfigured,
  hasAnyConfiguredProvider,
} from './specialists';

// ─── Default Model IDs ──────────────────────────────────────────────────────
export const DEFAULT_MODEL_KEY = 'gemini-4-hydrogen';
const DEFAULT_MODEL = DEFAULT_MODEL_KEY;

export const GPT_OSS_FRONTEND_ID = 'gpt-oss-120b';
export const GPT_OSS_MODEL_ID = 'openai/gpt-oss-120b';

/** Supported primary model keys, including backend and prototype routes. */
export const PRIMARY_MODEL_KEYS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemma-4-31b-it',
  'glm-4.7-flash',
  'flint-v1-free',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'kimi-k3',
  'deepseek-v4.1-flash',
  'glm-5.3-flash',
  'glm-5.3',
  'nemotron-3-550b',
  'gpt-oss-120b',
] as const;

/** Legacy keys stored in DB / localStorage → current primary key */
export const LEGACY_MODEL_ALIASES: Record<string, string> = {
  'kimi-k2.6':              'kimi-k3',
  'moonshotai/kimi-k2.6':   'kimi-k3',
  'glm-5.2':                'gemini-4-hydrogen',
  'z-ai/glm-5.2':           'gemini-4-hydrogen',
  'llama-3.1-8b':           'gemini-3.5-flash-lite',
  'llama-3.1-8b-instant':   'gemini-3.5-flash-lite',
  'llama-3.3-70b':          'gemini-3.5-flash-lite',
  'llama-3.3-70b-versatile':'gemini-3.5-flash-lite',
  'llama3-70b-8192':        'gemini-3.5-flash-lite',
  'llama3-8b-8192':         'gemini-3.5-flash-lite',
  'gemini-2.5-flash':       'gemini-3.5-flash',
  'gemini-3.0-flash':       'gemini-3.5-flash',
  'gemini-3-flash-preview': 'gemini-3.5-flash',
  'nemotron-4-340b':        'nemotron-3-super-120b',
};

// ─── Subagent Specialized Model Constants ───────────────────────────────────
export const PLANNER_MODEL = 'gemini-4-hydrogen';
export const PATCH_MODEL = 'gemini-4-hydrogen';
export const INGEST_MODEL = 'gemini-3.5-flash-lite';
export const VERIFIER_MODEL = 'gemini-3.5-flash-lite';

// ─── Model Map ──────────────────────────────────────────────────────────────
/** Maps external model key strings to internal provider configurations. */
export const MODEL_MAP: Record<string, { provider: string; modelId: string }> = {
  ...SPECIALIST_MODELS,
  // Groq (Fast & Compact, 8K TPM guarded)
  'gpt-oss-120b':          { provider: 'groq',       modelId: GPT_OSS_MODEL_ID },

  // Google AI Studio (Gemini 4 / Gemma 4 / High-RPD Flash-Lite + Gemini 3 fallbacks)
  'gemini-4-hydrogen':     { provider: 'gemini',     modelId: 'gemini-4-hydrogen' },
  'gemini-3.5-flash-lite': { provider: 'gemini',     modelId: 'gemini-3.5-flash-lite' },
  'gemma-4-31b-it':        { provider: 'gemini',     modelId: 'gemma-4-31b-it' },
  'gemma-4-26b-a4b-it':    { provider: 'gemini',     modelId: 'gemma-4-26b-a4b-it' },
  'gemini-3.8-flash':      { provider: 'gemini',     modelId: 'gemini-3.8-flash' },
  'gemini-3.5-flash':      { provider: 'gemini',     modelId: 'gemini-3.5-flash' },

  // Z.ai Free Tier (Serialized Concurrency=1 Queue)
  'glm-4.7-flash':         { provider: 'zai',        modelId: 'glm-4.7-flash' },

  // Custom / Fine-tuned OpenAI-compatible Server (Ollama / vLLM / Modal)
  'custom-local':          { provider: 'custom',     modelId: process.env.CUSTOM_LLM_MODEL || 'qwen3.5-27b' },

  // NVIDIA NIM — Prototyping Flagships (gated behind AGENT_ALLOW_PROTOTYPE_MODELS=true)
  'deepseek-v4.1-flash':   { provider: 'nvidia',     modelId: 'deepseek-ai/deepseek-v4.1-flash' },
  'deepseek-v4-flash':     { provider: 'nvidia',     modelId: 'deepseek-ai/deepseek-v4-flash' },
  'kimi-k3':               { provider: 'nvidia',     modelId: 'moonshotai/kimi-k3' },
  'kimi-k3.1-pro':         { provider: 'nvidia',     modelId: 'moonshotai/kimi-k3.1-pro' },
  'glm-5.3-flash':         { provider: 'nvidia',     modelId: 'z-ai/glm-5.3-flash' },
  'glm-5.3':               { provider: 'nvidia',     modelId: 'z-ai/glm-5.3' },
  'minimax-m3.1-flash':    { provider: 'nvidia',     modelId: 'minimaxai/minimax-m3.1-flash' },
  'nemotron-3.5-super-vl': { provider: 'nvidia',     modelId: 'nvidia/nemotron-3.5-super-vl-120b-a12b' },
  'nemotron-3-550b':       { provider: 'nvidia',     modelId: 'nvidia/nemotron-3-ultra-550b-a55b' },
  'nemotron-3-ultra-550b': { provider: 'nvidia',     modelId: 'nvidia/nemotron-3-ultra-550b-a55b' },
  'nemotron-3.5-lightning':{ provider: 'nvidia',     modelId: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  'nemotron-3-super-120b': { provider: 'nvidia',     modelId: 'nvidia/nemotron-3-super-120b-a12b' },
  'qwen-4-35b':            { provider: 'nvidia',     modelId: 'qwen/qwen4-35b-a3b' },
  'qwen-3.5-397b':         { provider: 'nvidia',     modelId: 'qwen/qwen3.5-397b-a17b' },
  'qwen-3.5-122b':         { provider: 'nvidia',     modelId: 'qwen/qwen3.5-122b-a10b' },
  'mistral-large-4':       { provider: 'nvidia',     modelId: 'mistralai/mistral-large-4-1t-a52b' },

  // Mistral La Plateforme Free Mode (gated behind AGENT_ALLOW_PROTOTYPE_MODELS=true)
  'devstral-2512':         { provider: 'mistral',    modelId: 'devstral-2512' },
  'codestral-2508':        { provider: 'mistral',    modelId: 'codestral-2508' },
};

// ─── Circuit Breaker & Cooldown Tracking ────────────────────────────────────
let cooldownStore: CooldownStore = createDefaultCooldownStore();

export function configureCooldownStore(store: CooldownStore): void {
  cooldownStore = store;
}

export async function isModelCoolingDown(modelKey: string): Promise<boolean> {
  return (await cooldownStore.getExpiry(modelKey)) !== undefined;
}

export async function markModelCooldown(modelKey: string, cooldownMs = 180_000): Promise<void> {
  await cooldownStore.setExpiry(modelKey, Date.now() + cooldownMs);
  console.warn(`[LLM Circuit Breaker] Model "${modelKey}" entered ${cooldownMs / 1000}s cooldown.`);
}

export async function resetAllCooldowns(): Promise<void> {
  await cooldownStore.clear();
}

// ─── Pipeline Routes ─────────────────────────────────────────────────────────
export const PIPELINE_ROUTES: Record<PipelineStage, PipelineRoute> = {
  PLANNING: {
    primary: 'gemini-4-hydrogen',
    fallback: 'flint-v1-free',
    alternates: ['gemini-3.5-flash-lite', 'gpt-oss-120b', 'openrouter-free', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  PREVIEW_GENERATION: {
    primary: 'gemini-4-hydrogen',
    fallback: 'gemini-3.5-flash-lite',
    alternates: ['gpt-oss-120b', 'flint-v1-free', 'openrouter-free', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  CODE_GENERATION: {
    primary: 'gemini-4-hydrogen',
    fallback: 'flint-v1-free',
    alternates: ['gemini-3.5-flash-lite', 'gpt-oss-120b', 'openrouter-free', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  DIFF_GENERATION: {
    primary: 'gemini-4-hydrogen',
    fallback: 'gemini-3.5-flash-lite',
    alternates: ['gpt-oss-120b', 'flint-v1-free', 'openrouter-free', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  AUTO_FIX: {
    primary: 'gemini-4-hydrogen',
    fallback: 'gemini-3.5-flash-lite',
    alternates: ['gpt-oss-120b', 'flint-v1-free', 'openrouter-free', 'glm-4.7-flash', 'gemma-4-31b-it'],
    emergency: 'gemini-3.5-flash',
  },
  REFINEMENT: {
    primary: 'gemini-4-hydrogen',
    fallback: 'gemini-3.5-flash-lite',
    alternates: ['gpt-oss-120b', 'flint-v1-free', 'openrouter-free', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  INGESTION: {
    primary: 'gemini-3.5-flash-lite',
    fallback: 'openrouter-free',
    alternates: ['flint-v1-free', 'gpt-oss-120b', 'gemma-4-31b-it', 'glm-4.7-flash'],
    emergency: 'gemini-3.5-flash',
  },
  SCHEMA_VERIFIER: {
    primary: 'gemini-3.5-flash-lite',
    fallback: 'openrouter-free',
    alternates: ['flint-v1-free', 'gpt-oss-120b', 'gemma-4-31b-it'],
    emergency: 'gemini-3.5-flash',
  },
};

const PROTOTYPE_STAGE_BOOST: Partial<Record<PipelineStage, string[]>> = {
  PREVIEW_GENERATION: ['nemotron-3-ultra-550b', 'qwen-4-35b'],
  PLANNING: ['nemotron-3-ultra-550b', 'nemotron-3.5-super-vl'],
  CODE_GENERATION: ['qwen-4-35b', 'nemotron-3.5-super-vl', 'nemotron-3-ultra-550b'],
  DIFF_GENERATION: ['qwen-4-35b', 'nemotron-3.5-lightning', 'nemotron-3.5-super-vl'],
  AUTO_FIX: ['qwen-4-35b', 'nemotron-3.5-lightning', 'nemotron-3.5-super-vl'],
  REFINEMENT: ['nemotron-3.5-super-vl', 'qwen-4-35b', 'nemotron-3-ultra-550b'],
  INGESTION: ['nemotron-3.5-lightning', 'nemotron-3.5-super-vl'],
  SCHEMA_VERIFIER: ['nemotron-3.5-lightning', 'nemotron-3.5-super-vl'],
};

// ─── Subagent Model Tiers ───────────────────────────────────────────────────

export type SubagentRole = 'PLANNER' | 'PATCH_GENERATOR' | 'SCHEMA_VERIFIER' | 'INGESTION';

export type SubagentTierRoute = PipelineRoute;

const SUBAGENT_STAGE: Record<SubagentRole, PipelineStage> = {
  INGESTION: 'INGESTION',
  PLANNER: 'PLANNING',
  PATCH_GENERATOR: 'DIFF_GENERATION',
  SCHEMA_VERIFIER: 'SCHEMA_VERIFIER',
};

/** Compatibility view for callers that still ask for a role-specific route. */
export const SUBAGENT_TIERS: Record<SubagentRole, SubagentTierRoute> = Object.fromEntries(
  Object.entries(SUBAGENT_STAGE).map(([role, stage]) => [role, PIPELINE_ROUTES[stage]])
) as Record<SubagentRole, SubagentTierRoute>;

/** Formats model identifier to a clean human-readable name for telemetry badges */
export function getFriendlyModelName(modelKey?: string): string {
  if (!modelKey) return 'Gemini 4 Hydrogen';
  if (modelKey.startsWith('custom:')) {
    return `Custom (${modelKey.slice('custom:'.length)})`;
  }
  switch (modelKey) {
    case 'gemini-4-hydrogen':       return 'Gemini 4 Hydrogen';
    case 'gemini-3.5-flash-lite':   return 'Gemini 3.5 Flash-Lite';
    case 'gemma-4-31b-it':          return 'Gemma 4 31B';
    case 'gemma-4-26b-a4b-it':      return 'Gemma 4 26B-A4B';
    case 'glm-4.7-flash':           return 'GLM 4.7 Flash';
    case 'flint-v1-free':           return 'Flint v1.0 (free)';
    case 'north-mini-code-free':    return 'North Mini Code (free)';
    case 'gemma-4-31b-free':        return 'Gemma 4 31B (free)';
    case 'ernie-5.5-flash-free':    return 'ERNIE 5.5 Flash (free)';
    case 'qwen3-coder-free':        return 'Qwen3 Coder (free)';
    case 'laguna-s-free':           return 'Laguna S 2.1 (free)';
    case 'laguna-xs-free':          return 'Laguna XS 2.1 (free)';
    case 'openrouter-free':         return 'OpenRouter Free Auto';
    case 'nemotron-super-vl-free':  return 'Nemotron 3.5 Super VL (free prototype)';
    case 'nemotron-super-free':     return 'Nemotron Super (free prototype)';
    case 'nemotron-ultra-free':     return 'Nemotron Ultra (free prototype)';
    case 'custom-local':            return `Custom (${process.env.CUSTOM_LLM_MODEL || 'local'})`;
    case 'gemini-3.8-flash':        return 'Gemini 3.8 Flash';
    case 'gemini-3.5-flash':        return 'Gemini 3.5 Flash';
    case 'deepseek-v4.1-flash':     return 'DeepSeek V4.1 Flash';
    case 'deepseek-v4-flash':       return 'DeepSeek V4 Flash';
    case 'minimax-m3.1-flash':      return 'MiniMax M3.1 Flash';
    case 'nemotron-3.5-super-vl':   return 'Nemotron 3.5 Super VL';
    case 'nemotron-3-550b':
    case 'nemotron-3-ultra-550b':
    case 'nvidia/nemotron-3-ultra-550b-a55b':
      return 'Nemotron 3 Ultra 550B';
    case 'nemotron-3-super-120b':
    case 'nvidia/nemotron-3-super-120b-a12b':
      return 'Nemotron 3 Super 120B';
    case 'kimi-k3':
    case 'moonshotai/kimi-k3':
      return 'Kimi K3';
    case 'kimi-k3.1-pro':
    case 'moonshotai/kimi-k3.1-pro':
      return 'Kimi K3.1 Pro';
    case 'kimi-k2.6':
    case 'moonshotai/kimi-k2.6':
      return 'Kimi K2.6';
    case 'glm-5.3-flash':
    case 'z-ai/glm-5.3-flash':
      return 'GLM 5.3 Flash';
    case 'glm-5.2':
    case 'z-ai/glm-5.2':
      return 'GLM 5.2';
    case 'glm-5.3':
    case 'z-ai/glm-5.3':
      return 'GLM 5.3';
    case 'qwen-3.5-397b':           return 'Qwen 3.5 397B';
    case 'qwen-3.5-122b':           return 'Qwen 3.5 122B';
    case 'mistral-large-4':         return 'Mistral Large 4';
    case 'devstral-2512':           return 'Devstral 2';
    case 'codestral-2508':          return 'Codestral';
    case 'gpt-oss-120b':
    case 'openai/gpt-oss-120b':
      return 'GPT-OSS 120B';
    default:
      return modelKey;
  }
}

// ─── Model Key Resolution ────────────────────────────────────────────────────

const CUSTOM_KEY_PATTERN = /^custom:[a-zA-Z0-9._:/-]+$/;

/** Resolve legacy aliases, custom fine-tuned slugs, and validate model keys. */
export function resolveModelKey(requestedModel?: string): string {
  const raw = (!requestedModel || requestedModel === 'pipeline' ? DEFAULT_MODEL : requestedModel).trim();
  if (/gemini.*pro/i.test(raw)) throw new Error('Paid Gemini Pro models are excluded from BuildX');
  if (/^groq:.*qwen/i.test(raw) || /^qwen-3-32b$/i.test(raw)) {
    throw new Error('This model has been excluded from BuildX');
  }
  if (CUSTOM_KEY_PATTERN.test(raw)) return raw;

  const aliased = LEGACY_MODEL_ALIASES[raw] ?? raw;
  if (MODEL_MAP[aliased]) return aliased;

  throw new Error(`Unsupported model key: ${raw}`);
}

export function resolveProviderKey(requestedModel?: string): string {
  const modelKey = resolveModelKey(requestedModel);
  const config = MODEL_MAP[modelKey];
  if (config) return config.provider;
  if (modelKey.includes(':')) return modelKey.split(':')[0];
  return 'groq';
}

/** Resolve a frontend model key to the provider API model identifier. */
export function resolveModelId(requestedModel?: string): string {
  const modelKey = resolveModelKey(requestedModel);
  const config = MODEL_MAP[modelKey];
  if (config) return config.modelId;

  if (modelKey.includes(':')) {
    return modelKey.split(':').slice(1).join(':');
  }

  return MODEL_MAP[DEFAULT_MODEL_KEY].modelId;
}

export function isPremiumModel(requestedModel?: string): boolean {
  const modelKey = resolveModelKey(requestedModel);
  return modelKey === GPT_OSS_FRONTEND_ID || resolveModelId(modelKey) === GPT_OSS_MODEL_ID;
}

// ─── Provider Factory ────────────────────────────────────────────────────────

const providerCache = new Map<string, LLMProvider>();

function providerEnvCacheKey(provider: string): string {
  switch (provider) {
    case 'groq': return process.env.GROQ_API_KEY || '';
    case 'nvidia': return process.env.NVIDIA_API_KEY || '';
    case 'gemini': return process.env.GEMINI_API_KEY || '';
    case 'zai': return `${process.env.ZAI_API_KEY || ''}:${process.env.ZAI_BASE_URL || ''}`;
    case 'mistral': return process.env.MISTRAL_API_KEY || '';
    case 'openrouter': return process.env.OPENROUTER_API_KEY || process.env.OPEN_ROUTER_API_KEY || '';
    case 'custom': return `${process.env.CUSTOM_LLM_BASE_URL || ''}:${process.env.CUSTOM_LLM_API_KEY || ''}`;
    default: return '';
  }
}

export function getLLMProvider(requestedModel?: string): LLMProvider {
  const modelKey = resolveModelKey(requestedModel);

  let provider = MODEL_MAP[DEFAULT_MODEL_KEY].provider;
  let modelId = MODEL_MAP[DEFAULT_MODEL_KEY].modelId;

  const config = MODEL_MAP[modelKey];
  if (config) {
    provider = config.provider;
    modelId = config.modelId;
  } else if (modelKey.includes(':')) {
    const parts = modelKey.split(':');
    provider = parts[0];
    modelId = parts.slice(1).join(':');
  }

  if (provider === 'nvidia' && !prototypeModelsEnabled()) {
    throw new Error('NVIDIA free endpoints require development prototype opt-in');
  }
  if (provider === 'mistral' && !prototypeModelsEnabled()) {
    throw new Error('Mistral Free Mode endpoints require development prototype opt-in');
  }
  if (provider === 'openrouter' && modelId.startsWith('nvidia/') && !prototypeModelsEnabled()) {
    throw new Error('NVIDIA hosted endpoints require development prototype opt-in');
  }

  const cacheKey = `${provider}:${modelId}:${providerEnvCacheKey(provider)}`;
  const cached = providerCache.get(cacheKey);
  if (cached) return cached;

  console.log(`[LLM Router] Routing request to: provider=${provider}, modelId=${modelId}`);

  let instance: LLMProvider;
  switch (provider) {
    case 'groq':       instance = new GroqProvider(modelId); break;
    case 'nvidia':     instance = new NvidiaProvider(modelId); break;
    case 'gemini':     instance = new GeminiProvider(modelId); break;
    case 'zai':        instance = new ZaiProvider(modelId); break;
    case 'mistral':    instance = new MistralProvider(modelId); break;
    case 'openrouter': instance = new OpenRouterProvider(modelId); break;
    case 'custom':     instance = new CustomOpenAIProvider(modelId); break;
    default:
      throw new Error(
        `Unsupported LLM provider: ${provider}. Use one of: gemini, openrouter, zai, groq, nvidia, mistral, custom.`,
      );
  }
  providerCache.set(cacheKey, instance);
  return instance;
}

// ─── Failover Execution Helpers ──────────────────────────────────────────────

function errorStatus(err: any): number {
  return Number(err?.status ?? err?.statusCode ?? 0);
}

function errorMessage(err: any): string {
  return String(err?.message || '').toLowerCase();
}

function isRateLimitError(err: any): boolean {
  const msg = errorMessage(err);
  return errorStatus(err) === 429 || errorStatus(err) === 413 ||
    msg.includes('rate limit') || msg.includes('too many requests') ||
    msg.includes('resourceexhausted') || msg.includes('tokens per minute') ||
    msg.includes('request too large') || msg.includes('tpm') ||
    err?.code === 'rate_limit_exceeded';
}

function isTimeoutError(err: any): boolean {
  const msg = errorMessage(err);
  return err?.name === 'APIConnectionTimeoutError' || msg.includes('timed out') || msg.includes('timeout');
}

function isFatalProviderError(err: any): boolean {
  return [401, 402, 404].includes(errorStatus(err));
}

function getRetryAfterMs(err: any, defaultMs: number): number {
  const parsed = retryAfterMs(err);
  if (parsed !== null) return parsed;
  const headerValue = err?.headers?.['retry-after'] ?? err?.response?.headers?.['retry-after'];
  const headerSeconds = Number.parseFloat(String(headerValue ?? ''));
  if (Number.isFinite(headerSeconds) && headerSeconds >= 0) {
    return Math.ceil(headerSeconds + 2) * 1000;
  }

  const match = String(err?.message || '').match(/(?:try again in|retry after)\s+(\d+(?:\.\d+)?)\s*s?/i);
  if (match) return Math.ceil(Number(match[1]) + 2) * 1000;
  return defaultMs;
}

async function updateModelCooldown(modelKey: string, err: any): Promise<void> {
  const status = errorStatus(err);
  if (isFatalProviderError(err)) {
    await markModelCooldown(modelKey, 300_000);
  } else if (err instanceof ProviderCapacityError || isRateLimitError(err)) {
    await markModelCooldown(modelKey, Math.min(Math.max(getRetryAfterMs(err, 60_000), 30_000), 300_000));
  } else if (isTimeoutError(err) || status === 500 || status === 502 || status === 503 || status === 504) {
    await markModelCooldown(modelKey, 120_000);
  }
}

function isCandidateConfigured(modelKey: string): boolean {
  const provider = resolveProviderKey(modelKey);
  if (provider === 'openrouter' && resolveModelId(modelKey).startsWith('nvidia/') && !prototypeModelsEnabled()) {
    return false;
  }
  return isProviderConfigured(provider);
}

export function candidateModels(
  stage: PipelineStage,
  preferredModel?: string,
  filterByConfiguredKeys = false,
): string[] {
  const route = PIPELINE_ROUTES[stage];
  const preferred = preferredModel && preferredModel !== 'pipeline'
    ? resolveModelKey(preferredModel)
    : undefined;

  const protoBoost =
    filterByConfiguredKeys && prototypeModelsEnabled() && isProviderConfigured('nvidia')
      ? PROTOTYPE_STAGE_BOOST[stage] || []
      : [];

  const customBoost =
    filterByConfiguredKeys &&
    process.env.CUSTOM_LLM_STAGE === stage &&
    isProviderConfigured('custom')
      ? ['custom-local']
      : [];

  const ordered = Array.from(
    new Set(
      [
        preferred,
        ...customBoost,
        ...protoBoost,
        route.primary,
        route.fallback,
        ...(route.alternates || []),
        route.emergency,
      ].filter(Boolean) as string[],
    ),
  );

  if (!filterByConfiguredKeys || !hasAnyConfiguredProvider()) {
    return ordered;
  }

  const configured = ordered.filter((modelKey, index) =>
    // Preserve an explicit caller-selected preferred model at index 0 so invalid config surfaces cleanly.
    (preferred && index === 0) || isCandidateConfigured(modelKey),
  );
  return configured.length ? configured : ordered;
}

type ProviderFactory = (modelKey: string) => LLMProvider;

export async function completeWithPipelineFallback(
  stage: PipelineStage,
  messages: LLMMessage[],
  options?: CompletionOptions,
  preferredModel?: string,
  providerFactory: ProviderFactory = getLLMProvider
): Promise<{ text: string; usedFallback: boolean; model: string }> {
  const candidates = candidateModels(stage, preferredModel, providerFactory === getLLMProvider);
  const failures: unknown[] = [];
  const cooldowns: number[] = [];

  for (let i = 0; i < candidates.length; i++) {
    options?.signal?.throwIfAborted();
    const modelKey = candidates[i];
    const isPrimary = i === 0;

    const coolingUntil = await cooldownStore.getExpiry(modelKey);
    if (coolingUntil) {
      cooldowns.push(Math.max(0, coolingUntil - Date.now()));
      console.warn(`[Pipeline:${stage}] Model "${modelKey}" is in cooldown. Skipping to next candidate.`);
      continue;
    }

    try {
      console.log(`[Pipeline:${stage}] Attempting ${isPrimary ? 'preferred/primary' : 'fallback'} model: ${modelKey}`);
      const provider = providerFactory(modelKey);
      const text = await provider.complete(messages, options);
      if (!text.trim()) throw new Error('Model returned empty output');
      options?.signal?.throwIfAborted();
      console.log(`[Pipeline:${stage}] ${isPrimary ? 'Primary' : 'Fallback'} (${modelKey}) succeeded.`);
      return { text, usedFallback: !isPrimary, model: modelKey };
    } catch (err: any) {
      failures.push(err);
      options?.signal?.throwIfAborted();
      await updateModelCooldown(modelKey, err);
      const postCoolingUntil = await cooldownStore.getExpiry(modelKey);
      if (postCoolingUntil) cooldowns.push(Math.max(0, postCoolingUntil - Date.now()));
      const errLabel = err?.status ?? err?.statusCode ?? err?.message ?? String(err);
      console.warn(
        `[Pipeline:${stage}] Model (${modelKey}) failed [${isTimeoutError(err) ? 'TIMEOUT' : errLabel}]. ` +
        (i + 1 < candidates.length ? `Triggering next candidate: ${candidates[i + 1]}` : 'All candidates exhausted.')
      );
    }
  }

  if ((failures.length || cooldowns.length) && failures.every(isTransientProviderFailure)) {
    throw new ProviderCapacityError(
      'AI models are temporarily unavailable',
      Math.max(0, ...cooldowns, ...failures.map(error => retryAfterMs(error) ?? 0)) || null,
    );
  }
  throw new Error(`[Pipeline:${stage}] All models exhausted (${candidates.join(' -> ')}).`);
}

// ─── Subagent Failover Execution ─────────────────────────────────────────────

export interface SubagentExecutionResult {
  text: string;
  modelUsed: string;
  executionTimeMs: number;
  wasFallback: boolean;
  errorHistory?: Array<{ model: string; error: string }>;
}

export class PartialPipelineStreamError extends Error {
  readonly stage: PipelineStage;
  readonly model: string;
  readonly emittedChunks: number;
  readonly retryable = true;

  constructor(stage: PipelineStage, model: string, emittedChunks: number, cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`[Pipeline:${stage}] ${model} failed after partial streaming output: ${detail}`);
    this.name = 'PartialPipelineStreamError';
    this.stage = stage;
    this.model = model;
    this.emittedChunks = emittedChunks;
  }
}

export async function completeForSubagent(
  role: SubagentRole,
  messages: LLMMessage[],
  options?: CompletionOptions,
  preferredModel?: string
): Promise<SubagentExecutionResult> {
  const preferred = preferredModel && preferredModel !== 'pipeline' ? resolveModelKey(preferredModel) : undefined;
  const stage = SUBAGENT_STAGE[role];
  const candidates = candidateModels(stage, preferred, true);
  const startTime = Date.now();
  const errorHistory: Array<{ model: string; error: string }> = [];
  const failures: unknown[] = [];
  const cooldowns: number[] = [];

  for (let i = 0; i < candidates.length; i++) {
    options?.signal?.throwIfAborted();
    const modelKey = candidates[i];
    const isPrimary = i === 0;

    const coolingUntil = await cooldownStore.getExpiry(modelKey);
    if (coolingUntil) {
      cooldowns.push(Math.max(0, coolingUntil - Date.now()));
      console.warn(`[Subagent:${role}] Model "${modelKey}" is in cooldown. Skipping to next candidate.`);
      continue;
    }

    try {
      console.log(`[Subagent:${role}] Invoking ${isPrimary ? 'primary' : 'fallback'} model: ${modelKey}`);
      const provider = getLLMProvider(modelKey);
      const text = await provider.complete(messages, options);

      if (!text.trim()) throw new Error('Model returned empty output');
      const executionTimeMs = Date.now() - startTime;
      return {
        text,
        modelUsed: modelKey,
        executionTimeMs,
        wasFallback: !isPrimary,
        errorHistory: errorHistory.length > 0 ? errorHistory : undefined,
      };
    } catch (err: any) {
      failures.push(err);
      const errMsg = err?.message || String(err);
      errorHistory.push({ model: modelKey, error: errMsg });

      options?.signal?.throwIfAborted();
      await updateModelCooldown(modelKey, err);
      const postCoolingUntil = await cooldownStore.getExpiry(modelKey);
      if (postCoolingUntil) cooldowns.push(Math.max(0, postCoolingUntil - Date.now()));

      const nextModel = candidates[i + 1];
      if (nextModel) {
        console.warn(
          `[LLM Router Warning] Model ${modelKey} failed for [${role}] with error: "${errMsg}". ` +
          `Triggering fallback model ${nextModel}.`
        );
      } else {
        console.error(
          `[LLM Router Error] All candidate models exhausted for [${role}]: ${candidates.join(' -> ')}. Last error: "${errMsg}".`
        );
      }
    }
  }

  if ((failures.length || cooldowns.length) && failures.every(isTransientProviderFailure)) {
    throw new ProviderCapacityError(
      'AI models are temporarily unavailable',
      Math.max(0, ...cooldowns, ...failures.map(error => retryAfterMs(error) ?? 0)) || null,
    );
  }
  throw new Error(
    `[Subagent:${role}] All candidate models failed: ${candidates.join(' -> ')}. Errors: ${JSON.stringify(errorHistory)}`
  );
}

/**
 * Streams output through the same candidate list as non-streaming calls.
 */
export async function* streamWithPipelineFallback(
  stage: PipelineStage,
  messages: LLMMessage[],
  options?: CompletionOptions,
  preferredModel?: string,
  providerFactory: ProviderFactory = getLLMProvider
): AsyncIterable<string> {
  const candidates = candidateModels(stage, preferredModel, providerFactory === getLLMProvider);
  const failures: unknown[] = [];
  const cooldowns: number[] = [];
  let lastError: any;

  for (const modelKey of candidates) {
    const coolingUntil = await cooldownStore.getExpiry(modelKey);
    if (coolingUntil) {
      cooldowns.push(Math.max(0, coolingUntil - Date.now()));
      console.warn(`[Pipeline:${stage}] Model "${modelKey}" is in cooldown. Skipping stream candidate.`);
      continue;
    }

    let emittedChunk = false;
    let emittedChunks = 0;
    try {
      console.log(`[Pipeline:${stage}] Attempting stream on ${modelKey}`);
      for await (const chunk of providerFactory(modelKey).stream(messages, options)) {
        emittedChunk = true;
        emittedChunks++;
        yield chunk;
      }
      return;
    } catch (err: any) {
      lastError = err;
      failures.push(err);
      options?.signal?.throwIfAborted();
      await updateModelCooldown(modelKey, err);
      const postExpiry = await cooldownStore.getExpiry(modelKey);
      if (postExpiry) cooldowns.push(Math.max(0, postExpiry - Date.now()));
      if (emittedChunk) {
        throw new PartialPipelineStreamError(stage, modelKey, emittedChunks, err);
      }
      console.warn(`[Pipeline:${stage}] Stream candidate ${modelKey} failed before output; trying the next candidate.`);
    }
  }

  if ((failures.length || cooldowns.length) && failures.every(isTransientProviderFailure)) {
    throw new ProviderCapacityError(
      'AI models are temporarily unavailable',
      Math.max(0, ...cooldowns, ...failures.map((error) => retryAfterMs(error) ?? 0)) || null,
    );
  }
  throw new Error(`[Pipeline:${stage}] All stream models exhausted: ${lastError?.message || 'unknown error'}`);
}

// ─── Token Budgets by Provider ───────────────────────────────────────────────

export function getAgentMaxTokensForModel(requestedModel?: string): number {
  const key = resolveModelKey(requestedModel);
  if (key === 'gemini-4-hydrogen') return 24000;
  const provider = resolveProviderKey(key);
  if (provider === 'gemini') return 16000;
  if (provider === 'zai') return 16000;
  if (provider === 'nvidia') return 16000;
  if (provider === 'mistral') return 16000;
  if (provider === 'custom') return 16000;
  if (provider === 'openrouter') return 12000;
  return 6000; // groq (constrained by 8K TPM budget)
}

export function getPipelineMaxTokens(stage: PipelineStage): number {
  switch (stage) {
    case 'PLANNING':           return 5000;
    case 'INGESTION':          return 5000;
    case 'DIFF_GENERATION':    return 6000;
    case 'AUTO_FIX':           return 5000;
    case 'CODE_GENERATION':    return 6000;
    case 'REFINEMENT':         return 6000;
    case 'PREVIEW_GENERATION': return 8000;
    case 'SCHEMA_VERIFIER':    return 4000;
  }
}

// ─── Provider Health ─────────────────────────────────────────────────────────

export function getProviderHealth(): Record<string, { configured: boolean; label: string }> {
  const proto = prototypeModelsEnabled();
  return {
    gemini: {
      configured: Boolean(process.env.GEMINI_API_KEY),
      label: 'Google AI Studio (Gemini 4 Hydrogen, Gemma 4, Flash-Lite)',
    },
    openrouter: {
      configured: Boolean(process.env.OPENROUTER_API_KEY || process.env.OPEN_ROUTER_API_KEY),
      label: 'OpenRouter (Flint v1, North Mini Code, Gemma 4, Free Auto)',
    },
    zai: {
      configured: Boolean(process.env.ZAI_API_KEY),
      label: 'Z.ai Free Tier (GLM 4.7 Flash · Serialized)',
    },
    groq: {
      configured: Boolean(process.env.GROQ_API_KEY),
      label: 'Groq (GPT-OSS 120B · Compact 8K TPM)',
    },
    nvidia: {
      configured: proto && Boolean(process.env.NVIDIA_API_KEY),
      label: 'NVIDIA NIM — Prototyping (DeepSeek V4.1, Kimi K3, GLM 5.3, Nemotron)',
    },
    mistral: {
      configured: proto && Boolean(process.env.MISTRAL_API_KEY),
      label: 'Mistral Free Mode — Prototyping (Devstral 2, Codestral)',
    },
    custom: {
      configured: Boolean(process.env.CUSTOM_LLM_BASE_URL?.trim()),
      label: `Custom OpenAI Endpoint (${process.env.CUSTOM_LLM_MODEL || 'local'})`,
    },
  };
}

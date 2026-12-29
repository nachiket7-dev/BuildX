/** Free models of OpenRouter, as its list had them in December 2026. The last three are only for trying things out. */
export const SPECIALIST_MODELS: Record<string, { provider: string; modelId: string }> = {
  'flint-v1-free':          { provider: 'openrouter', modelId: 'recursive/flint-v1.1:free' },
  'gemma-4-31b-free':       { provider: 'openrouter', modelId: 'google/gemma-4-31b-it:free' },
  'openrouter-free':        { provider: 'openrouter', modelId: 'openrouter/free' },
  'nemotron-super-vl-free': { provider: 'openrouter', modelId: 'nvidia/nemotron-3.5-super-vl:free' },
  'nemotron-ultra-free':    { provider: 'openrouter', modelId: 'nvidia/nemotron-3-ultra-550b-a55b:free' },
};

/** Who takes over when the author of a run fails, in this order. Each one starts a new conversation. */
export const AGENT_FALLBACKS = [
  'flint-v1-free',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'glm-4.7-flash',
  'gemini-3.5-flash',
  'gpt-oss-120b',
];

export type AgentTaskKind = 'edit' | 'codegen' | 'blueprint';

export interface AgentRouting {
  profile: 'baseline' | 'free-specialists';
  author: string;
  fallback: string;
  reviewer: string;
  reviewerFallback: string;
  architect: string;
  maxSpecialistCalls: number;
}

export function prototypeModelsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV !== 'production' && env.AGENT_ALLOW_PROTOTYPE_MODELS === 'true';
}

export function isProviderConfigured(provider: string, env: NodeJS.ProcessEnv = process.env): boolean {
  switch (provider) {
    case 'gemini':
      return Boolean(env.GEMINI_API_KEY);
    case 'groq':
      return Boolean(env.GROQ_API_KEY);
    case 'zai':
      return Boolean(env.ZAI_API_KEY);
    case 'openrouter':
      return Boolean(env.OPENROUTER_API_KEY || env.OPEN_ROUTER_API_KEY);
    case 'nvidia':
      return prototypeModelsEnabled(env) && Boolean(env.NVIDIA_API_KEY);
    case 'mistral':
      return prototypeModelsEnabled(env) && Boolean(env.MISTRAL_API_KEY);
    case 'custom':
      return Boolean(env.CUSTOM_LLM_BASE_URL?.trim());
    default:
      return false;
  }
}

export function hasAnyConfiguredProvider(env: NodeJS.ProcessEnv = process.env): boolean {
  return ['gemini', 'groq', 'zai', 'openrouter', 'nvidia', 'mistral', 'custom'].some(p =>
    isProviderConfigured(p, env),
  );
}

function selectDefaultAuthor(env: NodeJS.ProcessEnv, freeSpecialists: boolean): string {
  if (!hasAnyConfiguredProvider(env)) {
    return freeSpecialists ? 'flint-v1-free' : 'gemini-4-hydrogen';
  }
  if (freeSpecialists && isProviderConfigured('openrouter', env)) {
    return 'flint-v1-free';
  }
  if (env.GEMINI_API_KEY) return 'gemini-4-hydrogen';
  if (isProviderConfigured('openrouter', env)) return 'flint-v1-free';
  if (env.ZAI_API_KEY) return 'glm-4.7-flash';
  if (env.CUSTOM_LLM_BASE_URL?.trim()) return 'custom-local';
  return 'gpt-oss-120b';
}

/** Task kind comes from the host workflow, never from model-generated text. */
export function agentRouting(
  kind: AgentTaskKind,
  fileCount: number,
  requested?: string,
  env: NodeJS.ProcessEnv = process.env,
): AgentRouting {
  const enabled = env.AGENT_MODEL_PROFILE === 'free-specialists';
  const prototype = prototypeModelsEnabled(env);
  const automatic = !requested || requested === 'pipeline';

  let author: string;
  if (!automatic) {
    author = requested!;
  } else if (enabled) {
    if (kind === 'blueprint') {
      author = prototype
        ? env.NVIDIA_API_KEY ? 'nemotron-3-ultra-550b' : 'nemotron-super-vl-free'
        : 'gemini-4-hydrogen';
    } else if (prototype && env.NVIDIA_API_KEY) {
      author = kind === 'edit' && fileCount <= 3 ? 'qwen-4-35b' : 'nemotron-3.5-super-vl';
    } else {
      author = selectDefaultAuthor(env, true);
    }
  } else if (prototype && env.NVIDIA_API_KEY) {
    author = kind === 'blueprint' ? 'nemotron-3-ultra-550b' : kind === 'edit' && fileCount <= 3 ? 'qwen-4-35b' : 'nemotron-3.5-super-vl';
  } else {
    author = selectDefaultAuthor(env, false);
  }

  const alternate =
    author === 'gemini-4-hydrogen'
      ? 'gemini-3.5-flash-lite'
      : author === 'gemini-3.8-flash'
        ? 'gemini-3.5-flash'
        : 'gemini-4-hydrogen';

  // Prefer cross-family review to avoid single-model blind spots.
  const defaultReviewer =
    author === 'gemini-4-hydrogen' || author === 'gemini-3.8-flash'
      ? 'gemma-4-31b-it'
      : alternate;

  const reviewer =
    enabled && prototype && author !== 'nemotron-super-vl-free' && author !== 'nemotron-3.5-lightning'
      ? env.NVIDIA_API_KEY
        ? 'nemotron-3.5-lightning'
        : 'nemotron-super-vl-free'
      : prototype && env.NVIDIA_API_KEY && author !== 'nemotron-3.5-lightning'
        ? 'nemotron-3.5-lightning'
        : defaultReviewer;

  const architect =
    prototype && env.NVIDIA_API_KEY
      ? 'nemotron-3-ultra-550b'
      : enabled && prototype
        ? 'nemotron-ultra-free'
        : author === 'gemini-4-hydrogen'
          ? 'gemini-4-hydrogen'
          : alternate;

  return {
    profile: enabled ? 'free-specialists' : 'baseline',
    author,
    fallback: alternate,
    reviewer,
    reviewerFallback: alternate,
    architect,
    // Includes failures and reviews; prevents one run consuming daily OpenRouter/NVIDIA allowances.
    maxSpecialistCalls: 6,
  };
}

export function independentReviewModels(
  route: AgentRouting,
  author: string,
  override?: string,
  previousAuthors: string[] = [],
): string[] {
  const authors = new Set([author, ...previousAuthors]);
  if (override) {
    if (authors.has(override)) {
      throw new Error('Independent review must use a different model from the author');
    }
    return [override];
  }
  const candidates = Array.from(
    new Set([
      route.reviewer,
      route.reviewerFallback,
      'gemma-4-31b-it',
      'glm-4.7-flash',
      'flint-v1-free',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-4-hydrogen',
      'gpt-oss-120b',
    ]),
  ).filter(model => !authors.has(model));

  if (!candidates.length) {
    throw new Error('No independent reviewer remains for this run');
  }
  return candidates;
}

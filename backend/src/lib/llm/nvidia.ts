import { ChatProvider } from './chatProvider';
import { prototypeModelsEnabled } from './specialists';
import { CompletionOptions, LLMMessage } from './types';

const NIM_CATALOG_TTL_MS = 120_000;
let nimCatalogCache: { expiresAt: number; ids: Set<string> } | null = null;
let nimCatalogInFlight: Promise<Set<string> | null> | null = null;

function nimSlugVariants(modelId: string): string[] {
  const swappedDotToHyphen = modelId.replace(/(glm-5)\.(\d)/g, '$1-$2');
  const swappedHyphenToDot = modelId.replace(/(glm-5)-(\d)/g, '$1.$2');
  return Array.from(new Set([modelId, swappedDotToHyphen, swappedHyphenToDot]));
}

async function fetchNimModelIds(apiKey: string, signal?: AbortSignal): Promise<Set<string> | null> {
  if (nimCatalogCache && Date.now() < nimCatalogCache.expiresAt) {
    return nimCatalogCache.ids;
  }
  const load = async (): Promise<Set<string> | null> => {
    try {
      const timeoutSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(4000)])
        : AbortSignal.timeout(4000);
      const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: timeoutSignal,
      });
      if (!res.ok) return null;
      const body = await res.json() as { data?: Array<{ id?: string }> };
      const ids = new Set((body.data || []).map(item => item.id).filter(Boolean) as string[]);
      if (ids.size) nimCatalogCache = { expiresAt: Date.now() + NIM_CATALOG_TTL_MS, ids };
      return ids;
    } catch {
      return null;
    }
  };
  nimCatalogInFlight ||= load().finally(() => {
    nimCatalogInFlight = null;
  });
  return nimCatalogInFlight;
}

export class NvidiaProvider extends ChatProvider {
  private resolvedModelId: string | null = null;

  constructor(model: string) {
    super(model, ['NVIDIA_API_KEY'], 'https://integrate.api.nvidia.com/v1', 90000);
  }

  protected async prepare(options?: CompletionOptions): Promise<void> {
    if (!prototypeModelsEnabled()) throw new Error('NVIDIA hosted endpoints require development prototype opt-in');
    const apiKey = this.resolveApiKey();
    if (!apiKey || this.resolvedModelId) return;
    const ids = await fetchNimModelIds(apiKey, options?.signal);
    if (!ids) return;
    const match = nimSlugVariants(this.model).find(candidate => ids.has(candidate));
    if (match) this.resolvedModelId = match;
  }

  protected payload(messages: LLMMessage[], options?: CompletionOptions): any {
    const base = super.payload(messages, options);
    return this.resolvedModelId ? { ...base, model: this.resolvedModelId } : base;
  }
}

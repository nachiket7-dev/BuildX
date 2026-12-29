import { createContext, useContext, useState, type ReactNode, useEffect } from 'react';
import { fetchLlmProviderHealth } from '../lib/api';

/** Supported models — must stay in sync with backend MODEL_MAP primary keys */
export const AVAILABLE_MODELS = [
  { id: 'pipeline',              label: 'Auto',                  badge: 'picks one for each task',        provider: 'auto' as const },
  { id: 'gemini-4-hydrogen',     label: 'Gemini 4 Hydrogen',     badge: 'free, recommended',        provider: 'gemini' as const },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', badge: 'free, for many requests',         provider: 'gemini' as const },
  { id: 'gemma-4-31b-it',        label: 'Gemma 4 31B',           badge: 'free, open weights',       provider: 'gemini' as const },
  { id: 'flint-v1-free',         label: 'Flint v1.1',            badge: 'OpenRouter, free, for code',  provider: 'openrouter' as const },
  { id: 'glm-4.7-flash',         label: 'GLM 4.7 Flash',         badge: 'Z.ai, free',               provider: 'zai' as const },
  { id: 'gpt-oss-120b',          label: 'GPT-OSS 120B',          badge: 'Groq, fast',     provider: 'groq' as const },
] as const;

export type ModelId = typeof AVAILABLE_MODELS[number]['id'];

/** Maps old localStorage / saved blueprint keys to current model IDs */
export const LEGACY_MODEL_ALIASES: Record<string, ModelId> = {
  'kimi-k2.6':             'pipeline',
  'moonshotai/kimi-k2.6':  'pipeline',
  'kimi-k3':               'pipeline',
  'glm-5.2':               'pipeline',
  'glm-5.3':               'pipeline',
  'nemotron-3-550b':       'pipeline',
  'gemini-3.8-flash':      'gemini-4-hydrogen',
  'gemini-3.5-flash':      'gemini-3.5-flash-lite',
  'llama-3.1-8b':          'gemini-3.5-flash-lite',
  'llama-3.1-8b-instant':  'gemini-3.5-flash-lite',
  'llama-3.3-70b':         'gemini-3.5-flash-lite',
  'llama-3.3-70b-versatile':'gemini-3.5-flash-lite',
  'llama3-70b-8192':       'gemini-3.5-flash-lite',
  'llama3-8b-8192':        'gemini-3.5-flash-lite',
  'gemini-2.5-flash':      'gemini-3.5-flash-lite',
  'gemini-2.5-pro':        'pipeline',
  'gemini-3.0-flash':      'gemini-3.5-flash-lite',
  'gemini-3.0-pro':        'pipeline',
  'gemini-3-flash-preview':'gemini-3.5-flash-lite',
};

interface ModelContextType {
  selectedModel: ModelId;
  setSelectedModel: (model: ModelId) => void;
  providerHealth: Record<string, { configured: boolean; label: string }> | null;
  isModelConfigured: (modelId: ModelId) => boolean;
}

const ModelContext = createContext<ModelContextType | undefined>(undefined);

function resolveModelId(saved: string | null): ModelId {
  const resolved = LEGACY_MODEL_ALIASES[saved ?? ''] ?? saved;
  return (AVAILABLE_MODELS.find((m) => m.id === resolved)?.id as ModelId) || 'pipeline';
}

export function ModelProvider({ children }: { children: ReactNode }) {
  const [selectedModel, setSelectedModel] = useState<ModelId>(() =>
    resolveModelId(
      typeof localStorage !== 'undefined' ? localStorage.getItem('buildx_selected_model') : null
    )
  );
  const [providerHealth, setProviderHealth] = useState<Record<string, { configured: boolean; label: string }> | null>(null);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('buildx_selected_model', selectedModel);
    }
  }, [selectedModel]);

  useEffect(() => {
    fetchLlmProviderHealth()
      .then((health) => setProviderHealth(health.providers))
      .catch(() => setProviderHealth(null));
  }, []);

  const isModelConfigured = (modelId: ModelId): boolean => {
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) return false;
    if (model.provider === 'auto') {
      return Boolean(
        providerHealth?.gemini?.configured ||
        providerHealth?.openrouter?.configured ||
        providerHealth?.zai?.configured ||
        providerHealth?.groq?.configured ||
        providerHealth?.nvidia?.configured ||
        providerHealth?.custom?.configured
      );
    }
    if (!providerHealth) return false;
    return providerHealth[model.provider]?.configured ?? false;
  };

  // If selected model's provider is not configured, fall back to first configured model
  useEffect(() => {
    if (!providerHealth || selectedModel === 'pipeline') return;
    const current = AVAILABLE_MODELS.find((m) => m.id === selectedModel);
    if (current && providerHealth[current.provider]?.configured) return;
    const fallback = AVAILABLE_MODELS.find((m) => providerHealth[m.provider]?.configured);
    if (fallback && fallback.id !== selectedModel) {
      setSelectedModel(fallback.id);
    }
  }, [providerHealth, selectedModel]);

  return (
    <ModelContext.Provider value={{ selectedModel, setSelectedModel, providerHealth, isModelConfigured }}>
      {children}
    </ModelContext.Provider>
  );
}

export function useModel() {
  const context = useContext(ModelContext);
  if (!context) {
    throw new Error('useModel must be used within a ModelProvider');
  }
  return context;
}

import { ChatProvider } from './chatProvider';

/** OpenAI-compatible custom endpoint (Ollama, vLLM, LM Studio, or Modal LoRA server). */
export class CustomOpenAIProvider extends ChatProvider {
  protected supportsReasoningEffort = false;

  constructor(model: string) {
    super(model, ['CUSTOM_LLM_API_KEY'], '', Number(process.env.CUSTOM_LLM_TIMEOUT_MS || 120000));
  }

  protected resolveBaseURL(): string {
    const base = process.env.CUSTOM_LLM_BASE_URL?.trim();
    if (!base) throw new Error('Custom endpoint is not configured (CUSTOM_LLM_BASE_URL)');
    return base;
  }

  protected resolveApiKey(): string | undefined {
    const base = process.env.CUSTOM_LLM_BASE_URL?.trim();
    if (!base) return undefined;
    return process.env.CUSTOM_LLM_API_KEY?.trim() || 'local-no-key-required';
  }
}

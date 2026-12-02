import { ChatProvider } from './chatProvider';
import { CompletionOptions, LLMMessage } from './types';
import { ProviderCapacityError } from './providerFailure';
import {
  estimateRequestInputTokens,
  GROQ_SAFE_INPUT_MAX,
  GROQ_SAFE_TOTAL_MAX,
} from './tokenBudget';

/** Enforces Groq free-tier 8K TPM ceiling so oversized prompts fail over before 413/429. */
export class GroqProvider extends ChatProvider {
  constructor(model: string) {
    super(model, ['GROQ_API_KEY'], 'https://api.groq.com/openai/v1', 60000);
  }

  protected validateRequest(messages: LLMMessage[], options?: CompletionOptions): void {
    const estInput = estimateRequestInputTokens(messages, options?.tools);
    if (estInput > GROQ_SAFE_INPUT_MAX) {
      throw new ProviderCapacityError(
        `Groq free-tier 8K TPM budget exceeded (~${estInput} input tokens); failing over to another model`,
      );
    }
  }

  protected payload(messages: LLMMessage[], options?: CompletionOptions): any {
    const estInput = estimateRequestInputTokens(messages, options?.tools);
    const safeMaxTokens = Math.min(
      options?.maxTokens ?? 6000,
      Math.max(512, GROQ_SAFE_TOTAL_MAX - estInput),
    );
    return super.payload(messages, { ...options, maxTokens: safeMaxTokens });
  }
}

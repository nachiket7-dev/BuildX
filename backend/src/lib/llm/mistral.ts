import { ChatProvider } from './chatProvider';
import { prototypeModelsEnabled } from './specialists';
import { CompletionOptions, LLMMessage, ModelTurn } from './types';
import { createSerialGate } from './serialGate';

const MISTRAL_FREE_MIN_INTERVAL_MS = 1050;
const acquireMistralSlot = createSerialGate({ minIntervalMs: MISTRAL_FREE_MIN_INTERVAL_MS });

/** Optional prototype-gated Mistral La Plateforme Free Mode adapter (1 RPS global pacer). */
export class MistralProvider extends ChatProvider {
  protected retryRequests = false;
  protected supportsReasoningEffort = false;

  constructor(model: string) {
    super(model, ['MISTRAL_API_KEY'], 'https://api.mistral.ai/v1', 90000);
  }

  protected async prepare(): Promise<void> {
    if (!prototypeModelsEnabled()) {
      throw new Error('Mistral Free Mode endpoints require development prototype opt-in');
    }
  }

  async turn(messages: LLMMessage[], options?: CompletionOptions): Promise<ModelTurn> {
    const release = await acquireMistralSlot(options?.signal);
    try {
      return await super.turn(messages, options);
    } finally {
      await release();
    }
  }

  async *stream(messages: LLMMessage[], options?: CompletionOptions): AsyncIterable<string> {
    const release = await acquireMistralSlot(options?.signal);
    try {
      for await (const chunk of super.stream(messages, options)) {
        yield chunk;
      }
    } finally {
      await release();
    }
  }
}

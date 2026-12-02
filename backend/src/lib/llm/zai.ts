import { ChatProvider } from './chatProvider';
import { CompletionOptions, LLMMessage, ModelTurn } from './types';
import { createSerialGate } from './serialGate';

/** Z.ai's free GLM-4.7-Flash tier enforces concurrency=1; acquire the FIFO slot safely. */
const acquireZaiSlot = createSerialGate({ releaseDelayMs: 50 });

export class ZaiProvider extends ChatProvider {
  protected retryRequests = false;

  constructor(model: string) {
    super(
      model,
      ['ZAI_API_KEY'],
      process.env.ZAI_BASE_URL || 'https://api.z.ai/api/paas/v4/',
      90000,
    );
  }

  async turn(messages: LLMMessage[], options?: CompletionOptions): Promise<ModelTurn> {
    const release = await acquireZaiSlot(options?.signal);
    try {
      return await super.turn(messages, options);
    } finally {
      await release();
    }
  }

  async *stream(messages: LLMMessage[], options?: CompletionOptions): AsyncIterable<string> {
    const release = await acquireZaiSlot(options?.signal);
    try {
      for await (const chunk of super.stream(messages, options)) {
        yield chunk;
      }
    } finally {
      await release();
    }
  }
}

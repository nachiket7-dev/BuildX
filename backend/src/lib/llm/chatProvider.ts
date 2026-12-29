import OpenAI from 'openai';
import { CompletionOptions, LLMMessage, LLMProvider, ModelTurn } from './types';
import { withProviderRetry } from './providerFailure';

/** Google sends the thoughts of some models as text, in front of the answer. In a stream they are marked, except for the end tag. */
const THOUGHTS = /^\s*<thought>[\s\S]*?(?:<\/thought>\s*|$)/i;
const END_OF_THOUGHTS = /^\s*<\/thought>\s*/i;
type Delta = { content?: string | null; extra_content?: { google?: { thought?: boolean } } };

/** Keep provider protocol state intact; never turn reasoning-only output into code. */
export class ChatProvider implements LLMProvider {
  protected client: OpenAI | null = null;
  protected retryRequests = true;
  protected omitTemperature = false;
  protected supportsReasoningEffort = true;
  protected supportsXHighReasoning = false;
  /** Stands in for the client's own way to send requests. */
  protected send?: typeof fetch;

  constructor(protected model: string, private envKeys: string[], private baseURL: string, private timeout: number) {}

  protected async prepare(_options?: CompletionOptions): Promise<void> {}

  protected validateRequest(_messages: LLMMessage[], _options?: CompletionOptions): void {}

  protected resolveApiKey(): string | undefined {
    return this.envKeys.map(key => process.env[key]).find(Boolean);
  }

  protected resolveBaseURL(): string {
    return this.baseURL;
  }

  protected getClient(): OpenAI {
    const apiKey = this.resolveApiKey();
    if (!apiKey) throw new Error(`Provider is not configured (${this.envKeys[0]})`);
    return this.client ||= new OpenAI({ apiKey, baseURL: this.resolveBaseURL(), timeout: this.timeout, maxRetries: 0, ...(this.send ? { fetch: this.send } : {}) });
  }

  protected normalizeReasoningEffort(effort?: CompletionOptions['reasoningEffort']): string | undefined {
    if (!this.supportsReasoningEffort || !effort) return undefined;
    if (effort === 'xhigh' && !this.supportsXHighReasoning) return 'high';
    return effort;
  }

  protected payload(messages: LLMMessage[], options?: CompletionOptions): any {
    const reasoningEffort = this.normalizeReasoningEffort(options?.reasoningEffort);
    return {
      model: this.model,
      messages,
      ...(this.omitTemperature ? {} : { temperature: options?.temperature ?? 0.2 }),
      max_tokens: options?.maxTokens ?? 6000,
      ...(options?.responseFormat ? { response_format: options.responseFormat } : {}),
      ...(options?.tools?.length ? { tools: options.tools, tool_choice: 'auto' } : {}),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    };
  }

  async turn(messages: LLMMessage[], options?: CompletionOptions): Promise<ModelTurn> {
    options?.signal?.throwIfAborted();
    this.validateRequest(messages, options);
    await this.prepare(options);
    const request = () => this.getClient().chat.completions.create(this.payload(messages, options), { signal: options?.signal, ...(options?.timeoutMs ? { timeout: options.timeoutMs } : {}) });
    const response = await (this.retryRequests ? withProviderRetry(request, options?.signal) : request());
    const choice = response.choices[0];
    if (!choice || choice.finish_reason === 'length' || choice.finish_reason === 'content_filter') {
      throw new Error(`Incomplete model output (${choice?.finish_reason || 'missing choice'})`);
    }
    const answer = choice.message as unknown as LLMMessage;
    const message = answer.content ? { ...answer, content: answer.content.replace(THOUGHTS, '') } : answer;
    const toolCalls = message.tool_calls || [];
    if (!message.content?.trim() && !toolCalls.length) throw new Error('Model returned no final content or tool calls');
    return { message, text: message.content || '', toolCalls, finishReason: choice.finish_reason, usage: response.usage };
  }

  async complete(messages: LLMMessage[], options?: CompletionOptions): Promise<string> {
    const response = await this.turn(messages, options);
    if (response.toolCalls.length) throw new Error('Unexpected tool call in text-only operation');
    return response.text;
  }

  async *stream(messages: LLMMessage[], options?: CompletionOptions): AsyncIterable<string> {
    options?.signal?.throwIfAborted();
    this.validateRequest(messages, options);
    await this.prepare(options);
    const stream = await this.getClient().chat.completions.create({ ...this.payload(messages, options), stream: true }, { signal: options?.signal, ...(options?.timeoutMs ? { timeout: options.timeoutMs } : {}) }) as unknown as AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>;
    let finished = false;
    let isThinking = false;
    for await (const chunk of stream) {
      options?.signal?.throwIfAborted();
      const choice = chunk.choices[0];
      if (choice?.finish_reason === 'length' || choice?.finish_reason === 'content_filter') throw new Error(`Incomplete stream (${choice.finish_reason})`);
      if (choice?.finish_reason === 'stop') finished = true;
      const delta: Delta = choice?.delta ?? {};
      if (!delta.content) continue;
      const isThought = Boolean(delta.extra_content?.google?.thought);
      const text = isThought ? '' : isThinking ? delta.content.replace(END_OF_THOUGHTS, '') : delta.content;
      isThinking = isThought;
      if (text) yield text;
    }
    if (!finished) throw new Error('Stream ended without a completion marker');
  }
}

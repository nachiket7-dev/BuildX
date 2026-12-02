import { ChatProvider } from './chatProvider';

export class GeminiProvider extends ChatProvider {
  constructor(model: string) {
    super(model, ['GEMINI_API_KEY'], 'https://generativelanguage.googleapis.com/v1beta/openai/', 120000);
    // Gemini 4 treats legacy sampling controls as unsupported in OpenAI-compat mode
    // and supports `xhigh` thinking_level via reasoning_effort.
    const isGemini4 = /^gemini-4-/i.test(model);
    const isGemma = /^gemma-/i.test(model);
    this.omitTemperature = isGemini4;
    this.supportsReasoningEffort = !isGemma;
    this.supportsXHighReasoning = isGemini4;
  }
}

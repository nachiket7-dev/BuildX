import { LLMMessage, ToolDefinition } from './types';

export const GROQ_TPM_LIMIT = 8000;
export const GROQ_SAFE_INPUT_MAX = 4500;
export const GROQ_SAFE_TOTAL_MAX = 7500;

/** Conservative token estimate (~3.5 chars/token + per-message framing + tool schemas). */
export function estimateRequestInputTokens(
  messages: LLMMessage[],
  tools?: ToolDefinition[],
): number {
  let chars = 0;
  for (const msg of messages) {
    chars += (msg.content?.length || 0) + 16;
    if (msg.tool_calls?.length) {
      chars += JSON.stringify(msg.tool_calls).length;
    }
  }
  if (tools?.length) {
    chars += JSON.stringify(tools).length;
  }
  return Math.ceil(chars / 3.5) + messages.length * 4;
}

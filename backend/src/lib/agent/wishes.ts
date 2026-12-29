import { z } from 'zod';
import { QUICK_MODEL } from '../codegen/askModel';
import { extractJSON } from '../jsonExtract';
import { getLLMProvider, isModelCoolingDown } from '../llm/router';
import type { LLMMessage } from '../llm/types';

const PATIENCE_MS = 8_000;
/** Shorter requests ask for one thing, and so may very long ones, such as a pasted error. */
const REQUEST_LENGTH = { least: 30, most: 6_000 };
const MOST_WISHES = 12;

const RULES = `Each wish is one thing that a person can do or see in the app afterwards, as a short sentence in the language of the request. Leave nothing out, and add nothing. Return ONLY a JSON array of strings.

Request: Show the price on each card and let people change it when they create or edit a product.
["Each card shows the price", "The price can be entered when a product is created", "The price can be changed when a product is edited"]`;

async function askQuickly(messages: LLMMessage[], signal: AbortSignal): Promise<string> {
  const provider = getLLMProvider(QUICK_MODEL);
  if (!provider.turn || await isModelCoolingDown(QUICK_MODEL)) return '';
  return (await provider.turn(messages, { maxTokens: 1_000, temperature: 0, signal, timeoutMs: PATIENCE_MS })).text;
}

/**
 * The single things that a request asks for, if there are several. Models overlook one more easily in the
 * middle of a sentence than in a list. Without an answer the request just stays as it is.
 */
export async function wishesIn(request: string, signal: AbortSignal, ask = askQuickly): Promise<string[]> {
  const { least, most } = REQUEST_LENGTH;
  if (request.trim().length < least || request.length > most) return [];
  try {
    const answer = await ask([
      { role: 'system', content: 'You split a request to change an app into its single wishes.' },
      { role: 'user', content: `${RULES}\n\nRequest: ${request.trim()}` },
    ], signal);
    const wishes = z.array(z.string().trim().min(1).max(500)).max(MOST_WISHES).parse(JSON.parse(extractJSON(answer)));
    return wishes.length > 1 ? wishes : [];
  } catch {
    signal.throwIfAborted();
    return [];
  }
}

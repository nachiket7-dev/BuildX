import { isTransientProviderFailure, ProviderCapacityError, providerStatus, waitAbortable } from '../llm/providerFailure';
import { candidateModels, getAgentMaxTokensForModel, getLLMProvider, modelRestsFor, resolveProviderKey, updateModelCooldown } from '../llm/router';
import type { LLMMessage, LLMProvider } from '../llm/types';
import { codeBlocks } from './answers';

export interface Answer {
  text: string;
  model: string;
  /** It broke off, but some of its files are complete. */
  cutOff?: boolean;
}

export interface AskOptions {
  signal: AbortSignal;
  /** The model that the person chose, if they did. */
  preferred?: string;
  /** Models whose answers did not work out for this file. */
  avoid?: ReadonlySet<string>;
  /** When an answer is of no more use, in ms since 1970. */
  deadline: number;
  /** Called before waiting for free capacity. */
  onWait?: (ms: number) => void;
  /** For answers with several files: gets what is there whenever another one may be complete. */
  onText?: (text: string, model: string) => void;
}

/** How long a model may take for its first word. Whoever is not the first choice stands in for one that failed. */
const FIRST_WORD_MS = 90_000;
/** Once words come, they keep coming. */
const NEXT_WORD_MS = 45_000;
const WHOLE_ANSWER_MS = 420_000;
/**
 * What an app loses to good models without an answer, all requests together, before a quick one takes
 * over. The first choice may use all that is left of it for its first word: it thinks before that, and
 * free requests queue, so that 150 seconds for two pages are normal.
 */
const PATIENCE_MS = 200_000;
const LEAST_PATIENCE_MS = 45_000;
export const QUICK_MODEL = 'gemini-3.5-flash-lite';
/** Limits that count per minute are over soon. Until then the better model is worth waiting for. */
const WORTH_WAITING_MS = 45_000;
/** Small or slow models, and routes that lead to a different one each time. */
const LAST_RESORT = new Set(['gemini-3.5-flash-lite', 'gemma-4-31b-it', 'gemini-3.5-flash', 'openrouter-free', 'glm-4.7-flash', 'gpt-oss-120b']);
const MAX_ATTEMPTS = 12;
/** All people share the free requests that OpenRouter allows for a day. */
const MAX_OPENROUTER_CALLS = 12;

/** Enough for a few files, and for what a model thinks before it writes them. */
function maxTokensOf(model: string): number {
  if (model.startsWith('gemma')) return 32_000;
  return { gemini: 60_000, openrouter: 32_000, zai: 32_000 }[resolveProviderKey(model)] ?? getAgentMaxTokensForModel(model);
}

/** What the outside world does, replaceable in tests. */
export interface AskEnvironment {
  candidates: (preferred?: string) => string[];
  provider: (model: string) => LLMProvider;
  restsFor: (model: string) => Promise<number>;
  failed: (model: string, error: unknown) => Promise<void>;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  now: () => number;
}

const LIVE: AskEnvironment = {
  candidates: (preferred) => candidateModels('CODE_GENERATION', preferred, true),
  provider: getLLMProvider,
  restsFor: modelRestsFor,
  failed: updateModelCooldown,
  wait: waitAbortable,
  now: Date.now,
};

/** One streamed answer, and why it ended early. Models may take long as long as something is coming. */
async function readAnswer(
  provider: LLMProvider, model: string, messages: LLMMessage[],
  { signal, limit, firstWord, onText }: Pick<AskOptions, 'signal' | 'onText'> & { limit: number; firstWord: number },
): Promise<{ text: string; failure?: unknown }> {
  const stop = new AbortController();
  const giveUp = (reason: string) => stop.abort(new Error(reason));
  const whole = setTimeout(() => giveUp('The model timed out before its answer was complete'), limit);
  let silence = setTimeout(() => giveUp('The model timed out before its first word'), Math.min(firstWord, limit));
  const both = AbortSignal.any([signal, stop.signal]);
  let text = '';
  try {
    for await (const chunk of provider.stream(messages, { signal: both, maxTokens: maxTokensOf(model), reasoningEffort: 'medium', temperature: 0.3, timeoutMs: firstWord })) {
      clearTimeout(silence);
      silence = setTimeout(() => giveUp('The model timed out in the middle of its answer'), NEXT_WORD_MS);
      text += chunk;
      if (/[`~]/.test(chunk)) onText?.(text, model);
    }
    return text.trim() ? { text } : { text, failure: new Error('Model returned empty output') };
  } catch (error) {
    signal.throwIfAborted();
    return { text, failure: stop.signal.aborted ? stop.signal.reason : error };
  } finally {
    clearTimeout(whole);
    clearTimeout(silence);
  }
}

/** A way to ask for one app: it counts what is shared, and passes over models that cannot help. */
export function modelAsker(environment: Partial<AskEnvironment> = {}) {
  const { candidates, provider, restsFor, failed, wait, now } = { ...LIVE, ...environment };
  let openRouterCalls = 0;
  let lostMs = 0;
  const viaOpenRouter = (model: string) => resolveProviderKey(model) === 'openrouter';
  /** A key that is not valid or a model that is gone fails for every file. */
  const broken = new Set<string>();

  return async function ask(messages: LLMMessage[], { signal, deadline, preferred, avoid, onWait, onText }: AskOptions): Promise<Answer> {
    const isWeak = (model: string) => Boolean(avoid?.has(model)) || (LAST_RESORT.has(model) && model !== preferred);
    const isHurried = () => lostMs >= PATIENCE_MS;
    const rank = (model: string) => (isHurried() && model === QUICK_MODEL && !avoid?.has(model) ? 0 : isWeak(model) ? 2 : 1);
    const failedHere = new Set<string>();
    let failure: unknown;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      signal.throwIfAborted();
      const order = candidates(preferred);
      const open = order
        .filter((model) => !broken.has(model) && !failedHere.has(model) && (!viaOpenRouter(model) || openRouterCalls < MAX_OPENROUTER_CALLS))
        .sort((a, b) => rank(a) - rank(b));
      if (!open.length) break;

      // The first one that is free, unless it is weak and a better one is free again soon.
      const left = deadline - now();
      const rests = await Promise.all(open.map(restsFor));
      const free = rests.findIndex((ms) => ms <= 0);
      const soon = isHurried() ? -1 : rests.findIndex((ms, index) => ms > 0 && ms <= Math.min(WORTH_WAITING_MS, left / 3) && !isWeak(open[index]));
      const choice = free < 0 ? rests.indexOf(Math.min(...rests)) : soon >= 0 && isWeak(open[free]) ? soon : free;
      if (rests[choice] >= left) throw new ProviderCapacityError('AI models are temporarily unavailable', rests[choice]);
      const startedAt = now();
      if (rests[choice] > 0) {
        onWait?.(rests[choice]);
        await wait(rests[choice] + 250, signal);
      }

      const model = open[choice];
      if (viaOpenRouter(model)) openRouterCalls++;
      const limit = Math.min(WHOLE_ANSWER_MS, Math.max(1_000, deadline - now()));
      const patience = Math.max(LEAST_PATIENCE_MS, PATIENCE_MS - lostMs);
      const firstWord = isWeak(model) ? FIRST_WORD_MS : model === order[0] ? patience : Math.min(FIRST_WORD_MS, patience);
      const answer = await readAnswer(provider(model), model, messages, { signal, limit, firstWord, onText });
      if (answer.failure === undefined) return { text: answer.text, model };

      failure = answer.failure;
      console.warn(`[Codegen] ${model} gave no complete answer: ${(failure as Error)?.message ?? failure}`);
      await failed(model, failure);
      if (onText && codeBlocks(answer.text).length) return { text: answer.text, model, cutOff: true };
      if (!isWeak(model)) lostMs += now() - startedAt;
      // One that does not have to rest would only fail in the same way again.
      if ([401, 402, 403, 404].includes(providerStatus(failure))) broken.add(model);
      else if ((await restsFor(model)) <= 0) failedHere.add(model);
    }
    if (failure === undefined || isTransientProviderFailure(failure)) throw new ProviderCapacityError('AI models are temporarily unavailable');
    throw failure;
  };
}

export type Ask = ReturnType<typeof modelAsker>;

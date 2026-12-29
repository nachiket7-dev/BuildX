import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENT_FALLBACKS, agentRouting, independentReviewModels, prototypeModelsEnabled } from '../lib/llm/specialists';
import { verifyFreeOpenRouter } from '../lib/llm/freeEligibility';
import { ProviderCapacityError } from '../lib/llm/providerFailure';
import { OpenRouterProvider } from '../lib/llm/openrouter';
import { NvidiaProvider } from '../lib/llm/nvidia';
import { GeminiProvider } from '../lib/llm/gemini';
import { GroqProvider } from '../lib/llm/groq';
import { ZaiProvider } from '../lib/llm/zai';
import { MistralProvider } from '../lib/llm/mistral';
import { CustomOpenAIProvider } from '../lib/llm/customOpenAI';
import { candidateModels, getProviderHealth, LEGACY_MODEL_ALIASES, MODEL_MAP, PIPELINE_ROUTES, resolveModelKey } from '../lib/llm/router';

const model = 'recursive/flint-v1.1:free';
const tools = [{ type: 'function' as const, function: { name: 'read_file', description: 'Read', parameters: { type: 'object' } } }];

function fixture(
  targetModel = model,
  pricing: Record<string, unknown> = { prompt: '0', completion: '0' },
  remaining = 5,
  parameters = ['tools', 'response_format'],
) {
  let calls = 0;
  const request = (async () => new Response(JSON.stringify(++calls === 1
    ? { data: [{ id: targetModel, pricing, supported_parameters: parameters }] }
    : { data: { free_model_daily_requests: { remaining } } }))) as typeof fetch;
  return { request, count: () => calls };
}

test('specialists are opt-in, task-specific, and preserve explicit model selection', () => {
  const env = { AGENT_MODEL_PROFILE: 'free-specialists' };
  assert.equal(agentRouting('edit', 1, undefined, {}).author, 'gemini-4-hydrogen');
  assert.equal(agentRouting('edit', 1, undefined, env).author, 'flint-v1-free');
  assert.equal(agentRouting('codegen', 0, undefined, env).author, 'flint-v1-free');
  assert.equal(agentRouting('blueprint', 0, undefined, env).author, 'gemini-4-hydrogen');
  assert.equal(agentRouting('edit', 1, 'gemini-3.5-flash', env).author, 'gemini-3.5-flash');
  assert.equal(
    agentRouting('blueprint', 0, undefined, { ...env, AGENT_ALLOW_PROTOTYPE_MODELS: 'true' }).author,
    'nemotron-super-vl-free',
  );
  assert.equal(
    agentRouting('blueprint', 0, undefined, { ...env, AGENT_ALLOW_PROTOTYPE_MODELS: 'true', NVIDIA_API_KEY: 'nvapi-test' }).author,
    'nemotron-3-ultra-550b',
  );
  assert.equal(
    agentRouting('codegen', 0, undefined, { ...env, AGENT_ALLOW_PROTOTYPE_MODELS: 'true', NVIDIA_API_KEY: 'nvapi-test' }).author,
    'nemotron-3.5-super-vl',
  );
});

test('every model that BuildX turns to is on its list, also for runs that name one from before', () => {
  const routes = Object.values(PIPELINE_ROUTES).flatMap(({ primary, fallback, alternates = [] }) => [primary, fallback, ...alternates]);
  for (const name of [...AGENT_FALLBACKS, ...routes, ...Object.values(LEGACY_MODEL_ALIASES)]) assert.ok(MODEL_MAP[name], name);
  assert.equal(resolveModelKey('north-mini-code-free'), 'flint-v1-free');
  assert.equal(resolveModelKey('glm-5.2'), 'gemini-4-hydrogen');
});

test('production cannot opt into prototype models and review excludes the current author', () => {
  const env = { NODE_ENV: 'production', AGENT_MODEL_PROFILE: 'free-specialists', AGENT_ALLOW_PROTOTYPE_MODELS: 'true' };
  assert.equal(prototypeModelsEnabled(env), false);
  const route = agentRouting('edit', 1, undefined, env);
  for (const author of [route.author, route.fallback]) {
    const reviewers = independentReviewModels(route, author);
    assert.ok(reviewers.length);
    assert.ok(!reviewers.includes(author));
    assert.throws(() => independentReviewModels(route, author, author), /different/);
  }
  assert.equal(agentRouting('blueprint', 0, undefined, env).author, 'gemini-4-hydrogen');
  const exhausted = independentReviewModels(
    route,
    'gemini-3.5-flash-lite',
    undefined,
    ['gemini-4-hydrogen', 'gemma-4-31b-it', 'glm-4.7-flash'],
  );
  assert.ok(!exhausted.includes('gemini-4-hydrogen'));
  assert.ok(exhausted.includes('gpt-oss-120b'));
});

test('free eligibility requires current zero prices, capabilities and remaining quota', async () => {
  const valid = fixture();
  await verifyFreeOpenRouter(model, 'synthetic', { tools, responseFormat: { type: 'json_object' } }, valid.request);
  assert.equal(valid.count(), 2);

  // Explicit free auto-router passes when $0/$0 and capable; auto-code stays rejected.
  const freeAuto = fixture('openrouter/free');
  await verifyFreeOpenRouter('openrouter/free', 'synthetic', { tools, responseFormat: { type: 'json_object' } }, freeAuto.request);
  assert.equal(freeAuto.count(), 2);
  await assert.rejects(verifyFreeOpenRouter('openrouter/auto-code', 'synthetic', {}, fixture('openrouter/auto-code').request), /:free/);

  for (const pricing of [{ prompt: '0.001', completion: '0' }, { prompt: '0', completion: '0', request: '0.01' }, { prompt: '0', completion: '' }, { prompt: '0' }]) {
    const invalid = fixture(model, pricing);
    await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', {}, invalid.request), /zero-priced/);
    assert.equal(invalid.count(), 1);
  }
  await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', {}, fixture(model, undefined, 0).request), ProviderCapacityError);
  await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', { tools }, fixture(model, undefined, 5, []).request), /tool support/);
  await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', { responseFormat: { type: 'json_object' } }, fixture(model, undefined, 5, ['tools']).request), /JSON/);
  const paid = fixture();
  await assert.rejects(verifyFreeOpenRouter('recursive/flint-v1.1', 'synthetic', {}, paid.request), /:free/);
  assert.equal(paid.count(), 0);
  await assert.rejects(verifyFreeOpenRouter('unknown/model:free', 'synthetic', {}, fixture().request), /absent/);
});

test('eligibility network failure is recoverable but user cancellation stays cancelled', async () => {
  const request = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', {}, request), ProviderCapacityError);
  const controller = new AbortController();
  controller.abort(new Error('User cancelled'));
  await assert.rejects(verifyFreeOpenRouter(model, 'synthetic', { signal: controller.signal }, request), /User cancelled/);
});

test('OpenRouter payload has zero-price provider constraints, down-maps xhigh, and has no hidden retry', () => {
  class Inspect extends OpenRouterProvider {
    config() {
      return {
        payload: this.payload([{ role: 'user', content: 'Inspect' }], { tools, reasoningEffort: 'xhigh' }),
        retry: this.retryRequests,
      };
    }
  }
  const config = new Inspect(model).config();
  assert.deepEqual(config.payload.provider, { require_parameters: true, max_price: { prompt: 0, completion: 0 } });
  assert.equal(config.payload.reasoning_effort, 'high');
  assert.equal(config.retry, false);
});

test('Gemini 4 omits legacy temperature and forwards xhigh while Gemma omits reasoning_effort', () => {
  class InspectGemini extends GeminiProvider {
    buildPayload(effort?: 'low' | 'medium' | 'high' | 'xhigh') {
      return this.payload([{ role: 'user', content: 'Build' }], { temperature: 0.2, reasoningEffort: effort });
    }
  }
  const g4 = new InspectGemini('gemini-4-hydrogen').buildPayload('xhigh');
  assert.equal('temperature' in g4, false);
  assert.equal(g4.reasoning_effort, 'xhigh');

  const gemma4 = new InspectGemini('gemma-4-31b-it').buildPayload('high');
  assert.equal(gemma4.temperature, 0.2);
  assert.equal('reasoning_effort' in gemma4, false);
});

test('Groq 8K TPM guard skips oversized requests and clamps max_tokens for compact prompts', async () => {
  process.env.GROQ_API_KEY = 'test-groq-key';
  try {
    const groq = new GroqProvider('openai/gpt-oss-120b');
    let called = false;
    (groq as any).client = {
      chat: {
        completions: {
          create: async (body: any) => {
            called = true;
            return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: String(body.max_tokens) } }] };
          },
        },
      },
    };
    const huge = 'x'.repeat(20_000);
    await assert.rejects(groq.complete([{ role: 'user', content: huge }]), ProviderCapacityError);
    assert.equal(called, false);

    const compactText = await groq.complete([{ role: 'user', content: 'x'.repeat(14_000) }], { maxTokens: 6000 });
    assert.equal(called, true);
    assert.ok(Number(compactText) <= 3500 && Number(compactText) >= 512);
  } finally {
    delete process.env.GROQ_API_KEY;
  }
});

test('Z.ai provider strictly serializes concurrent requests to avoid 429', async () => {
  process.env.ZAI_API_KEY = 'test-zai-key';
  try {
    const zai = new ZaiProvider('glm-4.7-flash');
    let active = 0;
    let maxActive = 0;
    const order: string[] = [];
    (zai as any).client = {
      chat: {
        completions: {
          create: async (body: any) => {
            active++;
            maxActive = Math.max(maxActive, active);
            const tag = body.messages[0].content;
            order.push(`start:${tag}`);
            await new Promise(resolve => setTimeout(resolve, 25));
            order.push(`end:${tag}`);
            active--;
            return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: tag } }] };
          },
        },
      },
    };
    const [a, b] = await Promise.all([
      zai.complete([{ role: 'user', content: 'first' }]),
      zai.complete([{ role: 'user', content: 'second' }]),
    ]);
    assert.equal(a, 'first');
    assert.equal(b, 'second');
    assert.equal(maxActive, 1);
    assert.deepEqual(order, ['start:first', 'end:first', 'start:second', 'end:second']);
  } finally {
    delete process.env.ZAI_API_KEY;
  }
});

test('Custom OpenAI endpoint supports local keyless URLs and configured-key candidate filtering', () => {
  const prevBase = process.env.CUSTOM_LLM_BASE_URL;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevOr = process.env.OPENROUTER_API_KEY;
  const prevZai = process.env.ZAI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.ZAI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-gem';
  process.env.CUSTOM_LLM_BASE_URL = 'http://127.0.0.1:11434/v1';
  try {
    assert.equal(resolveModelKey('custom:qwen3.5-27b'), 'custom:qwen3.5-27b');
    const custom = new CustomOpenAIProvider('qwen3.5-27b');
    assert.equal((custom as any).resolveBaseURL(), 'http://127.0.0.1:11434/v1');
    assert.equal((custom as any).resolveApiKey(), 'local-no-key-required');

    const gemOnly = candidateModels('CODE_GENERATION', undefined, true);
    assert.ok(gemOnly.includes('gemini-4-hydrogen'));
    assert.ok(!gemOnly.includes('flint-v1-free'));
    assert.ok(!gemOnly.includes('glm-4.7-flash'));

    const health = getProviderHealth();
    assert.equal(health.gemini.configured, true);
    assert.equal(health.custom.configured, true);
    assert.equal(health.zai.configured, false);
  } finally {
    if (prevBase === undefined) delete process.env.CUSTOM_LLM_BASE_URL; else process.env.CUSTOM_LLM_BASE_URL = prevBase;
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGem;
    if (prevOr === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = prevOr;
    if (prevZai === undefined) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = prevZai;
  }
});

test('production rejects prototype completion and streaming before constructing a client', async () => {
  const oldNode = process.env.NODE_ENV;
  const oldOpt = process.env.AGENT_ALLOW_PROTOTYPE_MODELS;
  process.env.NODE_ENV = 'production';
  process.env.AGENT_ALLOW_PROTOTYPE_MODELS = 'true';
  try {
    for (const provider of [new NvidiaProvider('nvidia/test'), new MistralProvider('devstral-2512'), new OpenRouterProvider('nvidia/test:free')]) {
      await assert.rejects(provider.turn([{ role: 'user', content: 'Synthetic' }]), /prototype opt-in/);
      await assert.rejects(async () => {
        for await (const chunk of provider.stream([{ role: 'user', content: 'Synthetic' }])) assert.fail(chunk);
      }, /prototype opt-in/);
    }
  } finally {
    if (oldNode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldNode;
    if (oldOpt === undefined) delete process.env.AGENT_ALLOW_PROTOTYPE_MODELS; else process.env.AGENT_ALLOW_PROTOTYPE_MODELS = oldOpt;
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { modelAsker, type AskEnvironment } from '../lib/codegen/askModel';
import { ProviderCapacityError } from '../lib/llm/providerFailure';
import { modelRestsFor, resetAllCooldowns, updateModelCooldown } from '../lib/llm/router';
import type { CompletionOptions, LLMMessage, LLMProvider } from '../lib/llm/types';

type Reply = string | Error | ((signal: AbortSignal) => AsyncIterable<string>);

const failure = (status: number, message = `Status ${status}`) => Object.assign(new Error(message), { status });

/** Models that answer from a list, and a clock that only moves when the code waits or a model takes `failingTakes` to fail. */
function scene(replies: Record<string, Reply[]>, rests: Record<string, number> = {}, failingTakes = 0) {
  const until = new Map(Object.entries(rests));
  const asked: string[] = [];
  const waits: number[] = [];
  const firstWordIn: number[] = [];
  let clock = 0;
  const environment: AskEnvironment = {
    candidates: (preferred) => [...new Set([...(preferred ? [preferred] : []), ...Object.keys(replies)])],
    provider: (model) => ({
      async *stream(_messages: LLMMessage[], options: CompletionOptions) {
        asked.push(model);
        firstWordIn.push(options.timeoutMs!);
        const reply = replies[model].shift() ?? new Error('No reply is left');
        if (reply instanceof Error) {
          clock += Math.min(failingTakes, options.timeoutMs!);
          throw reply;
        }
        if (typeof reply === 'string') yield* reply.split(/(?<= )/);
        else yield* reply(options.signal!);
      },
    }) as unknown as LLMProvider,
    restsFor: async (model) => Math.max(0, (until.get(model) ?? 0) - clock),
    failed: async (model, error) => {
      if ((error as { status?: number }).status === 429) until.set(model, clock + 60_000);
    },
    wait: async (ms) => { waits.push(ms); clock += ms; },
    now: () => clock,
  };
  const ask = modelAsker(environment);
  const options = { signal: new AbortController().signal, deadline: 600_000 };
  return { asked, waits, firstWordIn, options, ask: (more = {}) => ask([{ role: 'user', content: 'Write a page' }], { ...options, ...more }) };
}

test('the next model takes over when one fails, and one that is gone is not asked again', async () => {
  const { ask, asked } = scene({ 'gemini-4-hydrogen': [failure(404)], 'flint-v1-free': ['A whole answer', 'Another one'] });
  assert.deepEqual(await ask(), { text: 'A whole answer', model: 'flint-v1-free' });
  assert.equal((await ask()).text, 'Another one');
  assert.deepEqual(asked, ['gemini-4-hydrogen', 'flint-v1-free', 'flint-v1-free']);
});

test('a good model that is free again soon is worth waiting for, a small one is not asked instead', async () => {
  const soon = scene({ 'gemini-4-hydrogen': ['Good'], 'gemini-3.5-flash-lite': ['Small'] }, { 'gemini-4-hydrogen': 20_000 });
  const pauses: number[] = [];
  assert.equal((await soon.ask({ onWait: (ms: number) => pauses.push(ms) })).model, 'gemini-4-hydrogen');
  assert.deepEqual(pauses, [20_000]);

  const later = scene({ 'gemini-4-hydrogen': ['Good'], 'gemini-3.5-flash-lite': ['Small'] }, { 'gemini-4-hydrogen': 300_000 });
  assert.equal((await later.ask()).model, 'gemini-3.5-flash-lite');
  assert.deepEqual(later.waits, []);

  const chosen = scene({ 'gemini-4-hydrogen': ['Good'], 'gemini-3.5-flash-lite': ['Small'] });
  assert.equal((await chosen.ask({ preferred: 'gemini-3.5-flash-lite' })).model, 'gemini-3.5-flash-lite');
});

test('it waits for a limit that ends in time, and gives up at once when none does', async () => {
  const limited = scene({ 'gemini-4-hydrogen': [failure(429), failure(429), 'At last'] });
  assert.equal((await limited.ask()).text, 'At last');
  assert.equal(limited.waits.length, 2);

  const usedUp = scene({ 'gemini-4-hydrogen': ['Too late'] }, { 'gemini-4-hydrogen': 3_600_000 });
  await assert.rejects(usedUp.ask(), ProviderCapacityError);
  assert.deepEqual(usedUp.asked, []);
});

test('an answer with several files is handed over as it comes in, and is kept when it breaks off', async () => {
  const file = (name: string) => `${name}.tsx\n\`\`\`tsx\nexport default function ${name}() {}\n\`\`\`\n`;
  const breaksOff: Reply = async function* () {
    yield file('First');
    yield 'Second.tsx\n```tsx\nexport';
    throw failure(503);
  };
  const several = scene({ 'gemini-4-hydrogen': [breaksOff, breaksOff], 'flint-v1-free': ['Other'] });
  const seen: string[] = [];
  const answer = await several.ask({ onText: (text: string) => seen.push(text) });
  assert.deepEqual([answer.model, answer.cutOff, answer.text], ['gemini-4-hydrogen', true, `${file('First')}Second.tsx\n\`\`\`tsx\nexport`]);
  assert.equal(seen[0], file('First'));
  assert.equal((await several.ask()).text, 'Other', 'for a single file it is of no use');
});

test('a quick model takes over when good ones have kept an app waiting for minutes', async () => {
  const timeout = () => new Error('The model timed out before its first word');
  const slow = scene({ 'gemini-4-hydrogen': [timeout(), 'Late'], 'flint-v1-free': [timeout(), 'Late'], 'gemini-3.5-flash-lite': ['Quick', 'Quick again'] }, {}, 120_000);
  assert.equal((await slow.ask()).text, 'Quick');
  assert.equal((await slow.ask()).text, 'Quick again', 'and it stays with the app');
  assert.deepEqual(slow.asked, ['gemini-4-hydrogen', 'flint-v1-free', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
  assert.deepEqual(slow.firstWordIn, [200_000, 80_000, 90_000, 90_000], 'a second good model gets what is left of the patience');

  const standIn = scene({ 'gemini-4-hydrogen': [failure(404)], 'flint-v1-free': [timeout()], 'gemini-3.8-flash': ['Good'] }, {}, 60_000);
  assert.equal((await standIn.ask()).text, 'Good');
  assert.deepEqual(standIn.firstWordIn, [200_000, 90_000, 80_000], 'only the first choice may use all of it');
});

test('a cut-off or empty answer goes to another model, and a model that did not help is asked last', async () => {
  const cutOff = scene({ 'gemini-4-hydrogen': [new Error('Incomplete stream (length)')], 'flint-v1-free': ['  '], 'gemini-helium': ['Complete'] });
  assert.equal((await cutOff.ask()).text, 'Complete');

  const avoiding = scene({ 'gemini-4-hydrogen': ['Again'], 'gemini-helium': ['Different'] });
  assert.equal((await avoiding.ask({ avoid: new Set(['gemini-4-hydrogen']) })).model, 'gemini-helium');
  const alone = scene({ 'gemini-4-hydrogen': ['Again'] });
  assert.equal((await alone.ask({ avoid: new Set(['gemini-4-hydrogen']) })).model, 'gemini-4-hydrogen');
});

test('an answer that stops coming is given up, and stopping ends it at once', async () => {
  const silent: Reply = async function* (signal) {
    yield 'A first word';
    await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const stuck = scene({ 'gemini-4-hydrogen': [silent], 'flint-v1-free': ['Quick'] });
  assert.equal((await stuck.ask({ deadline: 500 })).model, 'flint-v1-free');

  const stop = new AbortController();
  const stopped = scene({ 'gemini-4-hydrogen': [silent], 'flint-v1-free': ['Never asked'] });
  const answer = stopped.ask({ signal: stop.signal });
  setTimeout(() => stop.abort(new Error('Stopped by the person')), 20);
  await assert.rejects(answer, /Stopped by the person/);
  assert.deepEqual(stopped.asked, ['gemini-4-hydrogen']);
});

test('no more than twelve calls of one app go to OpenRouter, whose free calls all people share', async () => {
  const many = scene({ 'flint-v1-free': Array.from({ length: 20 }, () => 'One of many') });
  for (let call = 0; call < 12; call++) await many.ask();
  await assert.rejects(many.ask(), ProviderCapacityError);
  assert.equal(many.asked.length, 12);
});

test('models rest as long as their failure lasts', async () => {
  await resetAllCooldowns();
  try {
    const restAfter = async (error: unknown) => {
      await resetAllCooldowns();
      await updateModelCooldown('gemini-4-hydrogen', error);
      return Math.round((await modelRestsFor('gemini-4-hydrogen')) / 1000);
    };
    assert.equal(await restAfter(failure(429, 'Quota exceeded. Please retry in 41.2s.')), 41);
    const daily = Object.assign(failure(429, 'You exceeded your current quota. Please retry in 7s.'), {
      error: { details: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
    });
    assert.equal(await restAfter(daily), 3600);
    assert.equal(await restAfter(failure(429, 'Generate content requests per day limit exceeded on Free Tier.\nPlease retry in 13h44m5.64s.')), 49_446);
    assert.equal(await restAfter(new Error('Model is absent from the current zero-priced catalog')), 3600);
    assert.equal(await restAfter(new Error('Request timed out')), 120);
    assert.equal(await restAfter(failure(400)), 0);
  } finally {
    await resetAllCooldowns();
  }
});

test('an overloaded model is asked again soon, and later each time it stays overloaded', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await resetAllCooldowns();
  try {
    const rests: number[] = [];
    for (let outage = 0; outage < 5; outage++) {
      // Requests that fail together count as one outage.
      for (let request = 0; request < 3; request++) await updateModelCooldown('gemini-4-hydrogen', failure(503));
      rests.push(await modelRestsFor('gemini-4-hydrogen') / 1000);
      t.mock.timers.tick(rests[outage] * 1000 + 1);
    }
    assert.deepEqual(rests, [15, 30, 60, 120, 120]);
    t.mock.timers.tick(300_000);
    await updateModelCooldown('gemini-4-hydrogen', failure(503));
    assert.equal(await modelRestsFor('gemini-4-hydrogen'), 15_000);
  } finally {
    await resetAllCooldowns();
  }
});

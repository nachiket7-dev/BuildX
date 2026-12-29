import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Answer } from '../lib/codegen/askModel';
import { buildApp, type BuildEvent, type BuildOptions, type FinishedPart } from '../lib/codegen/builder';
import { ProviderCapacityError } from '../lib/llm/providerFailure';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';
import { answerTo, subjectsOf } from './scriptedAnswers';

const read = (name: string) => coerceBlueprintInput(JSON.parse(readFileSync(path.join(__dirname, `../../test/fixtures/${name}.json`), 'utf8')));
const blueprint = read('plants');

const PAGES = 'frontend/src/pages/';
const TODAY = `${PAGES}TodayPage.tsx`;
const MY_PLANTS = `${PAGES}MyPlantsPage.tsx`;
const DETAILS = `${PAGES}PlantDetailsPage.tsx`;
const ADD = `${PAGES}AddPlantPage.tsx`;
const PLANTS = 'backend/src/services/plants.ts';
const SCHEDULE = 'backend/src/services/schedule.ts';

type Reply = string | Error | ((signal: AbortSignal, request: string) => Promise<string>);

/** Builds the app with code from a list for some files, and correct code for all others. */
async function build(special: Record<string, Reply[]> = {}, options: Partial<BuildOptions> = {}) {
  const requests: { subjects: string[]; last: string; avoid: string[] }[] = [];
  const events: BuildEvent[] = [];
  const saved: Record<string, string>[] = [];
  const finished: Record<string, FinishedPart> = { ...options.finished };
  const outcome = await buildApp({
    blueprint, signal: new AbortController().signal, deadline: Date.now() + 600_000,
    onEvent: (event) => events.push(event),
    onFinished: (id, part) => { if (part) finished[id] = part; else delete finished[id]; },
    onFiles: async (files) => { saved.push(files); },
    ask: async (messages, { signal, avoid }): Promise<Answer> => {
      requests.push({ subjects: subjectsOf(messages), last: String(messages[messages.length - 1].content), avoid: [...(avoid ?? [])] });
      const text = await answerTo(messages, async (subject) => {
        const reply = special[subject]?.shift();
        if (reply instanceof Error) throw reply;
        return typeof reply === 'function' ? reply(signal, String(messages[1].content)) : reply;
      });
      return { text, model: 'scripted' };
    },
    ...options,
  }).then((result) => ({ result, error: undefined }), (error: Error) => ({ result: undefined, error }));
  const asked = (subject: string) => requests.filter((request) => request.subjects.includes(subject));
  return { ...outcome, requests, events, saved, finished, asked };
}

const states = (events: BuildEvent[], id: string) => events.flatMap((event) => (event.type === 'part' && event.id === id ? [event.state] : []));
const page = (body: string, before = '', name = 'TodayPage') => `\`\`\`tsx\nimport { Page } from '../components/ui';\n${before}\nexport default function ${name}() {\n  return <Page title="Today">${body}</Page>;\n}\n\`\`\``;

test('every part of an app is written, checked and handed over as soon as it is finished', async () => {
  const { result, events, saved, finished, requests } = await build();
  assert.ok(result);
  assert.deepEqual(result.parts.map(({ id, state }) => [id, state]), [
    ['data', 'done'], ['look', 'done'], ['page:Today', 'done'], ['page:MyPlants', 'done'], ['page:PlantDetails', 'done'], ['page:AddPlant', 'done'],
    ['server:plants', 'done'], ['server:schedule', 'done'],
  ]);
  assert.deepEqual([result.compiled, result.problems, result.incomplete], [true, [], undefined]);
  assert.deepEqual(requests.map((request) => request.subjects).sort(), [
    ['data'], ['look'], [TODAY, MY_PLANTS], [DETAILS, ADD], [PLANTS, SCHEDULE],
  ].sort(), 'related files share a request');

  // The simple app comes first. Every version after it is complete, too.
  assert.equal(saved.length, 9);
  assert.doesNotMatch(saved[0][TODAY], /Written by the AI/);
  assert.match(result.files[TODAY], /Written by the AI/);
  for (const files of saved) assert.deepEqual(Object.keys(files).sort(), Object.keys(result.files).sort());
  assert.equal(events[0].type, 'parts');
  assert.deepEqual(states(events, 'page:Today'), ['writing', 'checking', 'done']);
  assert.match(result.files['frontend/src/index.css'], /--accent: 120 60 20/);
  assert.equal(Object.keys(finished).length, 8);
});

test('pages are asked for with what their app has: a cart, and a way to sign in for visitors', async () => {
  const { asked, result } = await build({}, { blueprint: read('shop') });
  assert.equal(result!.incomplete, undefined);
  const request = asked(`${PAGES}ShopPage.tsx`)[0].last;
  assert.match(request, /useCart\(\).*\n.*items: \{ product: Product; quantity: number \}\[\]/);
  assert.match(request, /useSignedIn\(\)[^]*<SignInLink>/);
  assert.match(request, /createOrder\(.*\/\/ signed in/);
  // Every page of the other app is for people with an account, and nothing is sold there.
  const plain = (await build()).asked(TODAY)[0].last;
  assert.doesNotMatch(plain, /useCart|SignInLink|\/\/ signed in/);
});

test('wrong answers are corrected in the same conversation', async () => {
  const { result, events, asked } = await build({
    [TODAY]: [page('<p>{count.length}</p>', 'const count: number = 3;\n'), page('<a href="/nowhere">Go</a>')],
    // Icons that do not exist are replaced without another request.
    [MY_PLANTS]: [page('<HouseIcon /><CircleAlertIcon />', "import { HouseIcon, CircleAlertIcon } from 'lucide-react';\n", 'MyPlantsPage')],
    // Several files with problems are corrected together.
    [DETAILS]: [page('<p>{missing}</p>', '', 'PlantDetailsPage')],
    // A block without an end was cut off.
    [ADD]: ['```tsx\nexport default function AddPlantPage() {\n  return <main>'],
  });
  assert.ok(result);
  const [, second, third] = asked(TODAY);
  assert.match(second.last, /line \d+: Property 'length' does not exist on type 'number'/);
  assert.match(third.last, /\/nowhere/);
  assert.deepEqual(states(events, 'page:Today'), ['writing', 'checking', 'fixing', 'checking', 'fixing', 'checking', 'done']);
  assert.equal(asked(MY_PLANTS).length, 1);
  assert.match(result.files[MY_PLANTS], / as HouseIcon/);
  assert.equal(asked(DETAILS).length, 2);
  assert.deepEqual(asked(DETAILS)[1].subjects, [DETAILS, ADD]);
  assert.match(asked(DETAILS)[1].last, /Cannot find name 'missing'[\s\S]*AddPlantPage\.tsx is still missing/);
  assert.ok(result.parts.every((part) => part.state === 'done'));
  assert.deepEqual(result.problems, []);
});

test('the data brings example rows for the preview, and a correction of it does not lose them', async () => {
  const rows = { plants: [{ id: 'plant-1', user_id: 'me', name: 'Basil', room: 'Kitchen', light: 'bright', water_every_days: 2 }] };
  const types = (field: string) => `\`\`\`ts\nexport interface ScheduleToday { ${field} }\n\`\`\``;
  const { result, asked, finished } = await build({ data: [`${types('plants: Plant[]; total: Missing')}\n\`\`\`json\n${JSON.stringify(rows)}\n\`\`\``, types('plants: Plant[]; total: number')] });
  assert.equal(asked('data').length, 2);
  assert.deepEqual(JSON.parse(result!.files['backend/examples.json']), rows);
  // They are part of what a later build starts from.
  assert.match(finished.data.text, /"name": "Basil"/);
  const again = await build({}, { finished: { data: finished.data } });
  assert.deepEqual(JSON.parse(again.result!.files['backend/examples.json']), rows);
});

test('a part that never works keeps its simple version, and another model gets the last try', async () => {
  const broken = page('<p>{missing}</p>');
  const { result, asked, finished } = await build({ [TODAY]: [broken, broken, broken] });
  assert.ok(result);
  assert.deepEqual(asked(TODAY).map((request) => request.avoid), [[], [], ['scripted']]);
  assert.deepEqual(result.parts.filter((part) => part.state !== 'done').map(({ id, state }) => [id, state]), [['page:Today', 'simple']]);
  assert.doesNotMatch(result.files[TODAY], /missing/);
  assert.equal('page:Today' in finished, false);
  assert.deepEqual([result.compiled, result.problems], [true, []]);
});

test('code that is only bad style is improved once and then used', async () => {
  const gradient = page('<p className="bg-gradient-to-r from-pink-500 to-orange-400">Hello</p>');
  const { result, asked } = await build({ [TODAY]: [gradient, gradient] });
  assert.equal(asked(TODAY).length, 2);
  assert.match(result!.files[TODAY], /bg-gradient-to-r/);
});

test('a server function that should do more than it did goes back once', async () => {
  const unchanged = (messages: string) => /```ts\n[\s\S]*?```/.exec(messages.slice(messages.indexOf(`File: ${PLANTS}`)))![0];
  let simple = '';
  const first = await build({ [PLANTS]: [(_signal, request) => Promise.resolve(simple = unchanged(request))] });
  assert.equal(first.asked(PLANTS).length, 2);
  assert.match(first.asked(PLANTS)[0].last, /- These functions only find and store rows so far\.[^\n]+\n {2}- createPlantEvent: Record that a plant was watered/);
  assert.match(first.asked(PLANTS)[1].last, /createPlantEvent still only finds and stores rows\. It should: Record that .* watering updates last_watered_on/);
  assert.doesNotMatch(first.asked(PLANTS)[1].last, /listPlants still/);
  assert.match(first.result!.files[PLANTS], /what else it does/);
  // The AI may be right that nothing is missing. So it is not asked a third time.
  const second = await build({ [PLANTS]: [simple, simple] });
  assert.equal(second.asked(PLANTS).length, 2);
  assert.equal(second.result!.parts.find((part) => part.path === PLANTS)!.state, 'done');
});

test('each file is saved as soon as it is complete, while the others are still being written', async () => {
  const saves = new Map<string, () => void>();
  const isSaved = (path: string) => new Promise<void>((resolve) => saves.set(path, resolve));
  const events: BuildEvent[] = [];
  const { result, error } = await build({}, {
    onEvent: (event) => events.push(event),
    onFiles: async (files) => { for (const [path, resolve] of saves) if (/Written by the AI/.test(files[path])) resolve(); },
    ask: async (messages, { onText }): Promise<Answer> => {
      const text = await answerTo(messages);
      if (!subjectsOf(messages).includes(TODAY)) return { text, model: 'scripted' };
      const saved = isSaved(TODAY);
      const [first] = text.split(MY_PLANTS);
      // Neither the start of a file nor one without a name counts.
      onText!(first.slice(0, -10), 'scripted');
      assert.deepEqual(states(events, 'page:Today'), ['writing']);
      onText!(`${first}${MY_PLANTS}\n\`\`\`tsx\nimport`, 'scripted');
      await saved;
      assert.deepEqual([states(events, 'page:Today'), states(events, 'page:MyPlants')], [['writing', 'checking', 'done'], ['writing']]);
      return { text, model: 'scripted' };
    },
  });
  assert.ifError(error);
  assert.ok(result!.parts.every((part) => part.state === 'done'));
});

test('an answer that broke off keeps its complete files, and the next model writes the rest', async () => {
  const requests: string[][] = [];
  let broken = 0;
  const { result, events } = await build({}, {
    ask: async (messages): Promise<Answer> => {
      const subjects = subjectsOf(messages);
      requests.push(subjects);
      const text = await answerTo(messages);
      // The second page breaks off more often than a file may be tried.
      return subjects.includes(MY_PLANTS) && broken++ < 4
        ? { text: text.slice(0, text.indexOf('function MyPlantsPage')), model: 'scripted', cutOff: true }
        : { text, model: 'other' };
    },
  });
  assert.deepEqual(requests.filter((subjects) => subjects.includes(MY_PLANTS)), [[TODAY, MY_PLANTS], [MY_PLANTS], [MY_PLANTS], [MY_PLANTS], [MY_PLANTS]]);
  assert.deepEqual(states(events, 'page:MyPlants'), ['writing', 'checking', 'done'], 'that was not its fault');
  assert.ok(result!.parts.every((part) => part.state === 'done'));
});

test('a file that an answer leaves out has not been tried yet', async () => {
  const requests: string[][] = [];
  const { result } = await build({}, {
    ask: async (messages): Promise<Answer> => {
      const text = await answerTo(messages);
      if (!subjectsOf(messages).includes(MY_PLANTS)) return { text, model: 'scripted' };
      const turn = requests.push(subjectsOf(messages));
      // At first only the other page, then nothing of use twice, and at last what was asked for.
      return { text: turn === 1 ? text.slice(0, text.indexOf('function MyPlantsPage')).replace(/```tsx\n[^`]*$/, '') : turn < 4 ? 'Here it is.' : text, model: 'scripted' };
    },
  });
  assert.deepEqual(requests, [[TODAY, MY_PLANTS], [MY_PLANTS], [MY_PLANTS], [MY_PLANTS]]);
  assert.equal(result!.parts.find((part) => part.id === 'page:MyPlants')?.state, 'done');
});

test('when all models are busy, the next build goes on with what is missing', async () => {
  const whole = await build();
  const busy = () => new ProviderCapacityError('AI models are temporarily unavailable');
  const first = await build({ [ADD]: [busy()], [SCHEDULE]: [busy()] });
  assert.ok(first.result);
  assert.equal(first.result.incomplete, 'capacity');
  const missing = first.result.parts.filter((part) => part.state === 'waiting').map((part) => part.path);
  assert.deepEqual(missing, [DETAILS, ADD, PLANTS, SCHEDULE]);
  assert.deepEqual([first.result.compiled, first.result.problems], [true, []], 'what is there works');

  const second = await build({}, { finished: first.finished });
  assert.ok(second.result);
  assert.deepEqual(second.requests.map((request) => request.subjects), [[DETAILS, ADD], [PLANTS, SCHEDULE]]);
  assert.match(second.saved[0][TODAY], /Written by the AI/, 'finished parts are there from the start');
  assert.deepEqual(second.result.files, whole.result!.files);
  assert.equal(second.result.incomplete, undefined);
});

test('no part is started when the time is almost over', async () => {
  const { result, requests, saved } = await build({}, { deadline: Date.now() + 30_000 });
  assert.equal(result!.incomplete, 'time');
  assert.equal(requests.length, 0);
  assert.equal(saved.length, 1, 'the simple app is there all the same');
});

test('stopping ends everything at once', async () => {
  const controller = new AbortController();
  const hang = (signal: AbortSignal) => new Promise<string>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    setTimeout(() => controller.abort(new Error('Stopped by the test')), 20);
  });
  const { error, requests, events } = await build({ [TODAY]: [hang] }, { signal: controller.signal });
  assert.equal(error?.message, 'Stopped by the test');
  const [asked, seen] = [requests.length, events.length];
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([requests.length, events.length], [asked, seen]);
});

test('an error that affects every part ends the build, and what was finished is kept', async () => {
  const { error, finished } = await build({ [TODAY]: [Object.assign(new Error('Invalid API key'), { status: 401 })] });
  assert.equal(error?.message, 'Invalid API key');
  assert.ok(finished.data);
});

test('a part that does not fit the others in the end gives way to its simple version', async () => {
  const { result, finished } = await build({}, {
    check: async (files, only) => ({ partly: [], problems: !only && /Written by the AI/.test(files[TODAY]) ? [{ path: TODAY, line: 1, message: 'Does not fit' }] : [] }),
  });
  assert.equal(result!.parts.find((part) => part.id === 'page:Today')!.state, 'simple');
  assert.doesNotMatch(result!.files[TODAY], /Written by the AI/);
  assert.equal('page:Today' in finished, false);
  assert.deepEqual(result!.problems, []);
});

test('without the compiler, at least the syntax has to be right', async () => {
  const { result, asked } = await build({ [TODAY]: [page('<p>Not closed')] }, { check: async () => null });
  assert.equal(asked(TODAY).length, 2);
  assert.match(result!.files[TODAY], /Written by the AI/);
  assert.equal(result!.compiled, false);
});

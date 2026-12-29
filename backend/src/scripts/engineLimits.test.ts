import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CALLS, runEngineeringAgent, whyEngineGaveUp, withNewBudget, type AgentOptions, type AgentState } from '../lib/agent/engine';
import { revision } from '../lib/agent/validation';
import type { CompileReport } from '../lib/codegen/compileCheck';
import type { LLMMessage, ModelTurn } from '../lib/llm/types';

/** What stops a run of the chat engine too early, and what it hands over in the end. */

let ids = 0;
const turn = (calls: [string, unknown][], tokens = 0): ModelTurn => {
  const toolCalls = calls.map(([name, args]) => ({ id: `call-${++ids}`, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }));
  return { message: { role: 'assistant', content: null, tool_calls: toolCalls }, text: '', toolCalls, finishReason: 'tool_calls', usage: { total_tokens: tokens } };
};
const says = (text: string): ModelTurn => ({ message: { role: 'assistant', content: text }, text, toolCalls: [], finishReason: 'stop' });
const NO_FINDINGS = '{"findings":[],"limitations":[]}';
const isReview = (messages: LLMMessage[]) => String(messages[0].content).startsWith('Independently review');

const MAIN = 'export const count = 1;\n';
const criteria = (kind = 'typecheck'): [string, unknown] => ['define_acceptance', { criteria: [{ id: 'works', description: 'The changed count is exported', project: '.', kind }] }];
const read = (path = 'main.ts', more = {}): [string, unknown] => ['read_file', { path, ...more }];
const patch: [string, unknown] = ['apply_patch', { path: 'main.ts', before: 'count = 1', after: 'count = 2' }];
const finish: [string, unknown] = ['finish', { summary: 'Changed the count' }];

/** Runs the engine with one answer after the other from its author. The reviewer has no complaints. */
async function run(answers: (ModelTurn | Error)[], options: Partial<AgentOptions> = {}, files: Record<string, string> = { 'main.ts': MAIN }) {
  const asked: { model: string; messages: LLMMessage[]; tools: boolean }[] = [];
  const results: { tool: string; result: any }[] = [];
  const steps: string[] = [];
  const queue = [...answers];
  let saved: AgentState | undefined;
  const outcome = await runEngineeringAgent('Change the count to 2', Object.entries(files).map(([path, content]) => ({ path, content })), {
    signal: new AbortController().signal,
    compile: async () => ({ problems: [], partly: [] }),
    checkpoint: async (state) => { saved = structuredClone(state); },
    call: async (model, messages, tools) => {
      asked.push({ model, messages: structuredClone(messages), tools: Boolean(tools) });
      if (isReview(messages)) return says(NO_FINDINGS);
      const answer = queue.shift();
      if (!answer) throw new Error('No answer is left');
      if (answer instanceof Error) throw answer;
      return answer;
    },
    ...options,
  }, (event, data) => {
    if (event === 'tool_result') results.push(data);
    if (event === 'thinking') steps.push(data.step);
  }).then((result) => ({ result, error: undefined }), (error: Error) => ({ result: undefined, error }));
  return { ...outcome, asked, results, steps, saved: saved!, authors: asked.filter(({ messages }) => !isReview(messages)).map(({ model }) => model) };
}

test('a conversation that is sent again with every call does not use up the run', async () => {
  const { result, error } = await run([
    turn([criteria()], 40_000), turn([read()], 40_000), turn([patch], 40_000), turn([['update_plan', { steps: ['Check'] }]], 40_000), turn([finish], 40_000),
  ]);
  assert.equal(error, undefined);
  assert.equal(result!.stagedDiffs['main.ts'].modified, 'export const count = 2;\n');
  assert.equal(result!.checksPassed, true);
  assert.match(result!.message, /The code compiles\. It was not run/);
});

test('a file can be read again once its first reading was shortened, or another model took over', async () => {
  const long = Array.from({ length: 300 }, (_, line) => `export const value${line} = 'row ${line}';`).join('\n');
  const files = { 'main.ts': MAIN, ...Object.fromEntries(Array.from({ length: 14 }, (_, n) => [`part${n}.ts`, long])) };
  const parts = Array.from({ length: 14 }, (_, n) => turn([read(`part${n}.ts`)]));
  const { results } = await run([...parts, turn([read('part0.ts')]), turn([read('part0.ts')]), new Error('Request timed out'), turn([read('part0.ts')])], {}, files);
  const again = results.filter(({ result }) => result.path === 'part0.ts').map(({ result }) => (result.unchanged ? 'unchanged' : 'content'));
  assert.deepEqual(again, ['content', 'content', 'unchanged', 'content']);
});

test('long files come in pages that say where the next one starts', async () => {
  const quotes = Array.from({ length: 400 }, () => '"'.repeat(99)).join('\n');
  const { results, asked } = await run([
    turn([read('quotes.txt')]), turn([read('quotes.txt', { startLine: 1, endLine: 340 })]), turn([read('quotes.txt', { offset: 5000, lineNumbers: true })]), turn([finish]),
  ], {}, { 'quotes.txt': quotes });
  const [page, lines, numbered] = results.map(({ result }) => result);
  assert.deepEqual([page.content, page.nextOffset], [quotes.slice(0, 20_000), 20_000]);
  assert.deepEqual([lines.endLine, lines.nextStartLine, lines.content.split('\n').length], [170, 171, 170]);
  assert.match(numbered.content, /^51: /);
  const answer = String(asked[1].messages.at(-1)!.content);
  assert.equal(answer.slice(answer.indexOf('\n') + 1), page.content, 'the model sees the code as it is, not as a text in JSON');
  assert.equal(JSON.parse(answer.slice(0, answer.indexOf('\n'))).fileRevision, page.fileRevision);
});

test('all files and all edits of a change fit into one call each', async () => {
  const files = { 'main.ts': MAIN, 'names.ts': '/** The "names". */\nexport const names = ["a", "b"];\n', 'other.ts': 'export const other = 1;\n' };
  const edits: [string, unknown] = ['apply_patches', { patches: [
    { path: 'names.ts', before: '"b"]', after: '"b", "c"' }, // does not parse until the next one is applied
    { path: 'main.ts', before: 'count = 1', after: 'count = 2' },
    { path: 'names.ts', before: '"c"', after: '"c"]' },
    { path: 'main.ts', before: 'const amount = 7;', after: '' },
    { path: 'other.ts', before: 'other = 1', after: 'other = ' },
    { path: 'unread.ts', before: 'a', after: 'b' },
  ] }];
  const all: [string, unknown] = ['read_files', { paths: ['main.ts', 'names.ts', 'other.ts', 'main.ts', 'gone.ts'] }];
  const { result, results, asked, steps } = await run([turn([criteria()]), turn([all]), turn([edits]), turn([finish]), turn([finish])], {}, files);
  assert.deepEqual(results[1].result.map((page: any) => page.content ?? page.error), [...Object.values(files), 'File not found']);
  assert.match(String(asked[2].messages.at(-1)!.content), /\n\/\*\* The "names"\. \*\/\nexport const names = \["a", "b"\];\n/);
  assert.deepEqual(results[2].result.map(({ path, applied, error }: any) => [path, applied ?? /^[^.;,]+/.exec(error)![0]]), [
    ['names.ts', true], ['main.ts', true], ['main.ts', 'Patch before matched 0 occurrences'], ['other.ts', false], ['unread.ts', 'New file requires an empty before value'],
  ]);
  assert.match(results[3].result.error, /still wait for an edit that did not fit:\nmain\.ts: Patch before matched 0[^\n]*\nother\.ts: It does not parse[^\n]*\nunread\.ts: New file/, 'nothing gets lost among the edits that worked');
  assert.deepEqual(Object.entries(result!.stagedDiffs).map(([path, { modified }]) => [path, modified]).sort(), [
    ['main.ts', 'export const count = 2;\n'], ['names.ts', '/** The "names". */\nexport const names = ["a", "b", "c"];\n'],
  ]);
  assert.deepEqual(steps, ['Planning the change', 'Reading main.ts, names.ts and 2 more files', 'Changing names.ts, main.ts and 2 more files', 'Checking and reviewing the changes']);
});

test('a turn with too many tools does not end the run', async () => {
  const { result, asked } = await run([turn([criteria(), read(), ...Array.from({ length: 12 }, (): [string, unknown] => ['list_files', {}])]), turn([patch]), turn([finish])]);
  const answers = asked[1].messages.filter(({ role }) => role === 'tool');
  assert.equal(new Set(answers.map((answer) => answer.tool_call_id)).size, 14, 'every tool has its answer');
  assert.equal(answers.filter(({ content }) => /Not run/.test(String(content))).length, 2);
  assert.ok(result);
});

test('a question gets an answer, and nothing changes', async () => {
  const answer: [string, unknown] = ['finish', { summary: 'It counts to **1**.' }];
  const { result, results, asked } = await run([turn([read()]), turn([answer]), turn([answer])], { answers: true });
  assert.match(results[1].result.error, /Nothing was changed\. If the task only asks something/);
  assert.deepEqual([result!.message, result!.modifiedFiles, result!.stagedDiffs, result!.checks], ['It counts to **1**.\n\nNo files were changed.', [], {}, []]);
  assert.equal(asked.some(({ messages }) => isReview(messages)), false, 'there is nothing to review');

  const changed = await run([turn([criteria(), read()]), turn([finish]), turn([patch]), turn([finish])], { answers: true });
  assert.deepEqual(Object.keys(changed.result!.stagedDiffs), ['main.ts'], 'a change that was forgotten is still made');
});

const APP = { 'main.ts': MAIN, 'backend/src/contract.ts': 'export {};', 'frontend/src/lib/types.ts': 'export {};', 'frontend/src/components/ui.tsx': 'export {};' };

test('mistakes that compile go back to the author once', async () => {
  const path = 'frontend/src/pages/Task.tsx';
  const page = 'export const Task = ({ due_at }: { due_at: string }) => <p onClick={() => alert(due_at)}>{due_at}</p>;\n';
  const add: [string, unknown] = ['apply_patch', { path, before: '>{due_at}<', after: ' className="bg-blue-600">{due_at.slice(0, 16)}<' }];
  const right: [string, unknown] = ['apply_patch', { path, before: 'due_at.slice(0, 16)', after: 'toDateTimeInput(due_at)' }];
  const files = { ...APP, [path]: page };
  const { result, results } = await run([turn([criteria(), read(path)]), turn([add]), turn([finish]), turn([right]), turn([finish])], {}, files);
  const [told] = results.filter(({ tool }) => tool === 'finish').map(({ result: { error } }) => error);
  assert.match(told, /Task\.tsx: It cuts a date and time[^\n]*$/, 'the alert was there before, and a colour is a matter of taste');
  assert.match(result!.stagedDiffs[path].modified, /toDateTimeInput\(due_at\)/);
  const insisting = await run([turn([criteria(), read(path)]), turn([add]), turn([finish]), turn([finish])], {}, files);
  assert.match(insisting.result!.stagedDiffs[path].modified, /slice\(0, 16\)/, 'the task may ask for exactly that');
});

test('the model knows how an app of BuildX is put together', async () => {
  const answers = () => [turn([criteria(), read()]), turn([patch]), turn([finish])];
  assert.match(String((await run(answers(), {}, APP)).asked[0].messages[0].content), /BuildX wrote this app[\s\S]*`backend\/src\/contract\.ts`/);
  assert.doesNotMatch(String((await run(answers())).asked[0].messages[0].content), /BuildX wrote this app/);
});

test('several models can take over, also when one no longer exists', async () => {
  const failures = [
    Object.assign(new Error('High demand'), { status: 503 }), Object.assign(new Error('No endpoints found'), { status: 404 }),
    new Error('Model is absent from the current zero-priced catalog'), Object.assign(new Error('Too many requests'), { status: 429 }),
  ];
  const fallbackModel = ['flint-v1-free', 'glm-4.7-flash', 'gemini-3.5-flash', 'gpt-oss-120b', 'gemini-3.5-flash-lite'];
  const { result, authors } = await run([...failures, turn([criteria()]), turn([read()]), turn([patch]), turn([finish])], { fallbackModel });
  assert.deepEqual([...new Set(authors)], ['gemini-4-hydrogen', ...fallbackModel.slice(0, 4)]);
  assert.ok(result);
  const { error, authors: tried } = await run([...failures, failures[0], failures[0]], { fallbackModel });
  assert.match(error!.message, /High demand/);
  assert.equal(tried.length, 5, 'and then it is enough');
});

test('an interrupted run can go on, with new calls to spend', async () => {
  const controller = new AbortController();
  const answers = [turn([criteria(), read()]), turn([patch]), turn([finish])];
  const first = await run([], {
    signal: controller.signal,
    call: async (_model, messages) => {
      if (!isReview(messages)) return answers.shift()!;
      controller.abort(new Error('Server shutting down'));
      throw new Error('Request was aborted');
    },
  });
  const [last] = first.saved.messages.slice(-1);
  assert.ok(last.tool_calls?.length, 'the last call has no result');
  const used = { ...first.saved, calls: MAX_CALLS, tokens: 2_000_000 };
  assert.match((await run([turn([finish])], { resume: structuredClone(used) })).error!.message, /budget exhausted/);

  const { result, asked } = await run([turn([finish])], { resume: withNewBudget(structuredClone(used)) });
  const [closed, news] = asked[0].messages.slice(-2);
  assert.match(String(closed.content), /Interrupted/);
  assert.equal(closed.tool_call_id, last.tool_calls![0].id);
  assert.ok(String(news.content).includes(`${MAX_CALLS} new model calls`));
  assert.deepEqual(Object.keys(result!.stagedDiffs), ['main.ts'], 'what was prepared before is still there');
});

test('new compiler errors go back to the model, older ones do not', async () => {
  const old = { path: 'main.ts', line: 9, message: 'Old problem' };
  const fresh = { path: 'main.ts', line: 1, message: 'New problem' };
  const compile = (stillWrong: (files: Record<string, string>) => boolean): AgentOptions['compile'] => async (files, only): Promise<CompileReport> => {
    assert.deepEqual(only, ['main.ts'], 'only what changed is compiled');
    return { problems: files['main.ts'] === MAIN ? [old] : [{ ...old, line: 12 }, ...(stillWrong(files) ? [fresh] : [])], partly: [] };
  };
  const repair: [string, unknown] = ['apply_patch', { path: 'main.ts', before: 'count = 2', after: 'count = 3' }];
  const repaired = await run([turn([criteria()]), turn([read()]), turn([patch]), turn([finish]), turn([repair]), turn([finish])], { compile: compile((files) => files['main.ts'].includes('2')) });
  assert.match(repaired.results.find(({ tool, result }) => tool === 'finish' && result.error)!.result.error, /main\.ts:1: New problem$/);
  assert.equal(repaired.result!.checksPassed, true);

  // One that the model does not get rid of does not cost the person everything else.
  const stuck = await run([turn([criteria()]), turn([read()]), turn([patch]), turn([finish]), turn([finish]), turn([finish])], { compile: compile(() => true) });
  assert.equal(stuck.result!.checksPassed, false);
  assert.match(stuck.result!.message, /do not compile yet[\s\S]*New problem/);
  assert.ok(stuck.asked.every(({ messages }) => !isReview(messages)));
});

test('a type check before any change shows all problems of the project', async () => {
  const { results } = await run([turn([['run_check', { kind: 'typecheck', project: '.' }]])], {
    compile: async () => ({ problems: [{ path: 'main.ts', line: 3, message: 'Was here before' }], partly: [] }),
  });
  assert.deepEqual([results[0].result.status, results[0].result.output], ['failed', 'main.ts:3: Was here before']);
  assert.equal((await run([turn([['run_check', { kind: 'typecheck', project: '.' }]])], { compile: async () => null })).results[0].result.status, 'unavailable');
});

test('a reviewer that only reads has to answer on its last turn', async () => {
  const answers = [turn([criteria()]), turn([read()]), turn([patch]), turn([finish])];
  const reviewTurns: boolean[] = [];
  const { result } = await run([], {
    call: async (_model, messages, tools) => {
      if (!isReview(messages)) return answers.shift()!;
      reviewTurns.push(Boolean(tools));
      return tools ? turn([read()]) : says(NO_FINDINGS);
    },
  });
  assert.deepEqual(reviewTurns, [true, true, true, false]);
  assert.ok(result);
});

test('a reviewer gets the changes as a diff', async () => {
  const { asked } = await run([turn([criteria()]), turn([read()]), turn([patch, ['apply_patch', { path: 'new.ts', before: '', after: 'export const text = "new";\n' }]]), turn([finish])]);
  const request = String(asked.find(({ messages }) => isReview(messages))!.messages[1].content);
  assert.ok(request.endsWith('=== main.ts\n@@ line 1 @@\n-export const count = 1;\n+export const count = 2;\n \n\n=== new.ts (new)\n@@ line 1 @@\n+export const text = "new";\n+'), request.slice(-300));
});

test('a review counts although small things are missing in it', async () => {
  const other: [string, unknown] = ['apply_patch', { path: 'main.ts', before: 'count = 2', after: 'count = 3' }];
  const answers = [turn([criteria()]), turn([read()]), turn([patch]), turn([finish]), turn([other]), turn([finish])];
  const reviews = ['{"findings":[{"severity":"critical","problem":"Not done on the other page"}]}', '{"findings":[{"severity":"minor","path":"main.ts","line":"3","problem":"Spelling"}],"limitations":null}'];
  const { result, results } = await run([], { call: async (_model, messages) => (isReview(messages) ? says(reviews.shift()!) : answers.shift()!) });
  assert.deepEqual(results.find(({ result: { review } }) => review)!.result.review.findings, [{ severity: 'high', path: '', line: 1, problem: 'Not done on the other page', evidence: '' }]);
  assert.deepEqual(result!.review, { findings: [{ severity: 'low', path: 'main.ts', line: 3, problem: 'Spelling', evidence: '' }], limitations: [] });
});

test('every single wish in a request is worked on and reviewed', async () => {
  const other: [string, unknown] = ['apply_patch', { path: 'main.ts', before: 'count = 2', after: 'count = 3' }];
  const answers = [turn([read()]), turn([patch]), turn([criteria()]), turn([finish]), turn([other]), turn([finish])];
  const incomplete = { parts: [{ asked: '1. The count can be entered', path: 'main.ts', code: 'export const count = 2;' }, { asked: '2. The count can be changed', path: '', code: null }], findings: [] };
  const verdicts = [
    incomplete, incomplete,
    { parts: [{ asked: '1. The count can be entered', path: 'main.ts', code: 'removed' }], findings: [] },
  ];
  const requests: LLMMessage[][] = [];
  let times = 0;
  const { result, results } = await run([], {
    wishes: async () => { times++; return ['The count can be entered', 'The count can be changed']; },
    call: async (_model, messages) => {
      requests.push(structuredClone(messages));
      return isReview(messages) ? says(JSON.stringify(verdicts.shift())) : answers.shift()!;
    },
  });
  const list = 'The task asks for these things, and each has to be done:\n1. The count can be entered\n2. The count can be changed\n';
  const looked = requests.filter(isReview).find((messages) => messages.length > 2)!;
  assert.match(String(looked.at(-1)!.content), /You gave no code for this:\n- 2\. The count can be changed\nIt may have been there before the changes/, 'it has to look for it first');
  assert.deepEqual(requests.map((messages) => messages.length > 1 && String(messages[1].content).split(list).length - 1), requests.map(() => 1), 'the author and the reviewer have the list, once');
  assert.equal(times, 1);
  const sentBack = results.find(({ result: { review } }) => review)!.result.review.findings;
  assert.deepEqual(sentBack, [{ severity: 'high', path: '', line: 1, problem: 'Not done yet: 2. The count can be changed', evidence: 'There is no code for it.' }]);
  assert.match(result!.stagedDiffs['main.ts'].modified, /count = 3/);
  assert.match(result!.message, /Another AI model has reviewed them\. The code compiles/);
});

test('finished work reaches the person also when nobody can review it', async () => {
  const answers = [turn([criteria()]), turn([read()]), turn([patch]), turn([finish])];
  const reviewers: string[] = [];
  const { result } = await run([], {
    call: async (model, messages) => {
      if (!isReview(messages)) return answers.shift()!;
      reviewers.push(model);
      throw Object.assign(new Error('Too many requests'), { status: 429 });
    },
  });
  assert.equal(new Set(reviewers).size, 4, 'three others, and then the author itself');
  assert.deepEqual(Object.keys(result!.stagedDiffs), ['main.ts']);
  assert.match(result!.message, /No AI model was available to review them, so look through them yourself\. The code compiles/);
  assert.match(result!.review.limitations[0], /Not reviewed/);
});

test('without a reviewer, the author looks at its own work with fresh eyes', async () => {
  const other = { patches: [{ path: 'main.ts', before: 'count = 2', after: 'count = 3' }] };
  const answers = [turn([criteria()]), turn([read()]), turn([patch]), turn([finish]), turn([['apply_patches', other]]), turn([finish])];
  const verdicts = ['{"findings":[{"severity":"high","path":"main.ts","line":1,"problem":"The edit form is missing"}]}', '{"findings":[]}'];
  const reviewers: string[] = [];
  const author = { model: '' };
  const { result } = await run([], {
    call: async (model, messages) => {
      if (!isReview(messages)) {
        author.model = model;
        return answers.shift()!;
      }
      reviewers.push(model);
      assert.equal(messages.length, 2, 'it does not see what it said before');
      if (model !== author.model) throw Object.assign(new Error('Too many requests'), { status: 429 });
      return says(verdicts.shift()!);
    },
  });
  assert.deepEqual(reviewers.map((model) => model === author.model), [false, false, false, true, false, false, false, true]);
  assert.match(result!.stagedDiffs['main.ts'].modified, /count = 3/, 'what it found was corrected');
  assert.match(result!.message, /The AI has checked them itself, but no other model has reviewed them/);
  assert.match(result!.review.limitations[0], /the model that made the changes/);
  assert.deepEqual([...new Set(result!.modelAttempts.filter(({ modelUsed }) => modelUsed === author.model).map(({ stage }) => stage))], ['IMPLEMENTATION', 'SELF_CHECK']);
});

test('the small model finds what it left out before anyone waits for another model', async () => {
  const wishes = ['The count can be entered', 'The count can be changed', 'The count is shown'];
  const parts = (...codes: (string | null)[]) => JSON.stringify({ parts: wishes.map((wish, index) => ({ asked: `${index + 1}. ${wish}`, code: codes[index] })), findings: [] });
  const change = (before: string, after: string) => turn([['apply_patches', { patches: [{ path: 'main.ts', before, after }] }]]);
  const answers = [
    turn([criteria(), read()]), change('count = 1', 'count = 2'), turn([finish]),
    turn([finish]), // It believes that all is done.
    change('count = 2;', 'count = 3;\nexport const changed = true;'), turn([finish]),
  ];
  // The second look overlooks the last wish, whose code from the first look is still there.
  const incomplete = parts('export const count = 2;', null, 'export const count');
  const own = [incomplete, incomplete, parts('export const count = 3;', 'export const changed = true;', null)];
  const reviewers: string[] = [];
  const { result, results } = await run([], {
    model: 'gemini-3.5-flash-lite',
    wishes: async () => wishes,
    call: async (model, messages) => {
      if (!isReview(messages)) return answers.shift()!;
      reviewers.push(model);
      return says(model === 'gemini-3.5-flash-lite' ? own.shift()! : NO_FINDINGS);
    },
  });
  const [first, second] = results.filter(({ result: { review } }) => review).map(({ result }) => result);
  assert.deepEqual([first, second].map(({ review }) => review.findings.map(({ problem }: any) => problem)), [['Not done yet: 2. The count can be changed'], ['Not done yet: 2. The count can be changed']]);
  assert.match(second.action, /The code is still the same/);
  assert.deepEqual(reviewers.map((model) => model === 'gemini-3.5-flash-lite'), [true, true, true, false], 'the same code is not looked at twice, and another model has the last word');
  assert.match(result!.message, /Another AI model has reviewed them\. The code compiles[^\n]*$/);
});

test('finished work does not wait long for a slow reviewer', async () => {
  const answers = [turn([criteria()]), turn([read()]), turn([patch]), turn([finish])];
  const started = Date.now();
  let asked = 0;
  const { result } = await run([], {
    reviewLimitMs: 200,
    call: (_model, messages, _tools, signal) => {
      if (!isReview(messages)) return Promise.resolve(answers.shift()!);
      asked++;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('Request was aborted.'))));
    },
  });
  assert.equal(asked, 2, 'one of the others, and the author');
  assert.ok(Date.now() - started < 10_000);
  assert.deepEqual(Object.keys(result!.stagedDiffs), ['main.ts']);
  assert.match(result!.message, /^Prepared changes to 1 file\. No AI model was available to review them/);
});

test('people get a reason that they can do something about', () => {
  const unchanged = 'Your files were not changed.';
  assert.match(whyEngineGaveUp(new Error('Agent call budget exhausted'), unchanged)!, /used all its steps/);
  assert.match(whyEngineGaveUp(new Error('Workspace changed since checkpoint; start a new run.'), unchanged)!, /Send your request again/);
  assert.equal(whyEngineGaveUp(new Error('503 status code (no body)'), unchanged), undefined);
  assert.equal(revision({ a: '1' }) === revision({ a: '2' }), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { diffText } from '../lib/agent/diff';
import { patchText } from '../lib/agent/patch';
import { describeTools, toolAnswer } from '../lib/agent/toolTexts';
import { wishesIn } from '../lib/agent/wishes';

const CODE = `/** A row of "tasks". */
export interface Task {
  id: string;
  status: string; // open or done
}

export const Row = () => (
  <div className="row">
    <b>Task</b>
  </div>
);
`;
const patched = (before: string, after: string, code = CODE) => {
  const result = patchText(code, before, after);
  assert.ok('next' in result, JSON.stringify(result));
  return result.next;
};
const misfit = (before: string, after = 'x', code = CODE) => {
  const result = patchText(code, before, after);
  assert.ok('error' in result, JSON.stringify(result));
  return result;
};

test('an edit finds its place although the model copied it a little differently', () => {
  assert.equal(patched('  id: string;', '  id: number;'), CODE.replace('id: string', 'id: number'));
  const withPriority = CODE.replace('  status: string; // open or done\n', '$&  priority: string;\n');
  assert.equal(patched('status: string; // open or done\n}', 'status: string; // open or done\n  priority: string;\n}'), withPriority, 'the first line without its indentation');
  assert.equal(patched('\n    status: string; // open or done  \n', '    status: string; // open or done\n    priority: string;\n'), withPriority, 'other spaces');
  assert.equal(patched('/** A row of \\"tasks\\". */', '/** A row of \\"jobs\\". */'), CODE.replace('tasks', 'jobs'), 'quotes as in JSON');
  assert.equal(patched('<div className=\\"row\\">', '<div className=\\"line\\">'), CODE.replace('"row"', '"line"'), 'also in a part of a line');
  assert.equal(patched('<div className="row">\n  <b>Task</b>\n</div>', '<div className="row">\n  <b>Task</b>\n  <i>Due</i>\n</div>'), CODE.replace('</b>\n', '</b>\n    <i>Due</i>\n'));
  const windows = CODE.replace(/\n/g, '\r\n');
  assert.equal(patched('  id: string;\n  status: string; // open or done\n', '  id: string;\n', windows), windows.replace('  status: string; // open or done\r\n', ''));
  assert.equal(patched('a $1 b', "it's $& and $1", 'a $1 b'), "it's $& and $1", 'nothing in it has a special meaning');
});

test('an edit whose place is not certain changes nothing and says what to do', () => {
  assert.match(misfit('string;').error, /matched 2 occurrences/);
  assert.match(misfit('  id: string;\n', 'x', `${CODE}\n${CODE}`).error, /matched 2 occurrences/);
  assert.match(misfit('id: string;\n   status: string; // open or done', 'x', `${CODE}\n${CODE}`).error, /matched 0 occurrences/);
  const near = misfit('export interface Task {\n  id: string;\n  state: string;\n}');
  assert.equal(near.startLine, 2);
  assert.match(near.content!, /^export interface Task \{\n  id: string;\n  status: string; \/\/ open or done\n\}/);
  assert.equal(misfit('nothing like it').content, undefined);
  assert.match(misfit('').error, /exists already/);
  assert.match(misfit('id', 'id').error, /nothing would change/);
});

test('a reviewer sees what changed, and a few lines around it', () => {
  const before = Array.from({ length: 40 }, (_, index) => `row ${index + 1}`);
  const after = [...before.slice(0, 20), 'new', ...before.slice(20, 38), 'ROW 39', 'row 40'];
  assert.equal(diffText(before.join('\n'), after.join('\n')), [
    '@@ line 16 @@', ...before.slice(15, 20).map((row) => ` ${row}`), '+new', ...before.slice(20, 25).map((row) => ` ${row}`),
    '@@ line 35 @@', ...before.slice(33, 38).map((row) => ` ${row}`), '-row 39', '+ROW 39', ' row 40',
  ].join('\n'));
  assert.deepEqual([diffText('a\nb', 'a\nb'), diffText('', 'a\nb'), diffText('a', '')], ['', '@@ line 1 @@\n+a\n+b', '@@ line 1 @@\n-a']);
});

test('models get code as it is', () => {
  const page = { path: 'a.ts', content: 'const a = "1";\nconst b = `\\n`;' };
  assert.equal(toolAnswer(page), `{"path":"a.ts"}\n${page.content}`);
  assert.equal(toolAnswer([page, { path: 'b.ts', error: 'File not found' }]), `{"path":"a.ts"}\n${page.content}\n\n{"path":"b.ts","error":"File not found"}`);
  assert.equal(toolAnswer([{ path: 'a.ts', line: 3, text: 'say("hi")' }]), 'a.ts:3: say("hi")');
  assert.equal(toolAnswer({ saved: true }), '{"saved":true}');
  assert.equal(toolAnswer([]), '[]');
  assert.equal(toolAnswer(undefined), 'null');
});

test('people are told what the AI is doing', () => {
  const say = (...calls: [string, unknown][]) => describeTools(calls.map(([name, args], index) => ({ id: `${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })));
  assert.equal(say(['read_file', { path: 'src/lib/api.ts' }]), 'Reading api.ts');
  assert.equal(say(['read_files', { paths: ['src/app/tasks/page.tsx', 'src/app/page.tsx'] }]), 'Reading tasks/page.tsx and app/page.tsx');
  assert.equal(say(['search_code', { query: 'x' }], ['read_file', { path: 'a.ts' }], ['read_file', { path: 'b.ts' }], ['read_file', { path: 'c.ts' }]), 'Reading a.ts, b.ts and c.ts');
  assert.equal(say(['apply_patches', { patches: [{ path: 'a.ts' }, { path: 'a.ts' }, { path: 'b.ts' }] }], ['run_check', { kind: 'typecheck' }]), 'Changing a.ts and b.ts');
  assert.equal(say(['run_check', { kind: 'test' }]), 'Running the tests');
  assert.equal(say(['finish', { summary: 'x' }]), 'Checking and reviewing the changes');
  assert.equal(say(['list_files', {}]), 'Searching the project');
  assert.equal(say(['define_acceptance', {}]), null);
  assert.equal(say(['read_files', { paths: 7 }], ['apply_patches', { patches: 'x' }]), null, 'arguments can be anything');
  assert.equal(describeTools([{ id: '1', type: 'function', function: { name: 'read_file', arguments: '{"path' } }]), null);
});

test('a request is split into its wishes, and stays as it is when that fails', async () => {
  const signal = new AbortController().signal;
  const request = 'Show the priority in the list, and let me set it when I add or edit a task.';
  const split = (answer: string) => wishesIn(request, signal, async ([, question]) => {
    assert.ok(String(question.content).endsWith(`Request: ${request}`));
    return answer;
  });
  assert.deepEqual(await split('```json\n["The list shows it", " It can be set when a task is added ", "It can be changed later"]\n```'), ['The list shows it', 'It can be set when a task is added', 'It can be changed later']);
  for (const useless of ['["Only one"]', '[]', '', 'Sure! Here you go', '{"wishes":["a","b"]}', '["a", 5]', JSON.stringify(Array.from({ length: 30 }, (_, index) => `Wish ${index}`))]) {
    assert.deepEqual(await split(useless), [], useless);
  }
  assert.deepEqual(await wishesIn(request, signal, async () => { throw new Error('429 Too many requests'); }), []);

  let asked = 0;
  const count = async () => { asked++; return '["a", "b"]'; };
  assert.deepEqual([await wishesIn('make it blue', signal, count), await wishesIn('x'.repeat(10_000), signal, count), asked], [[], [], 0], 'short requests and pasted logs');

  const stopped = new AbortController();
  await assert.rejects(wishesIn(request, stopped.signal, async () => { stopped.abort(new Error('Cancelled')); throw new Error('aborted'); }), /Cancelled/);
});

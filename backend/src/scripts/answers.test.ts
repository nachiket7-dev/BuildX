import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { codeBlocks, codeOf, filesIn, pageHabits, serviceHabits, unfinished, withAppImports, withForgottenImports, withPlainClasses, withReadableChoices } from '../lib/codegen/answers';
import { planApp } from '../lib/codegen/appPlan';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';

const fence = '```';
const block = (code: string, language = 'tsx') => `${fence}${language}\n${code}\n${fence}`;
const page = (name: string) => `export default function ${name}() {\n  return null;\n}`;
const [HOME, LIST] = ['frontend/src/pages/HomePage.tsx', 'frontend/src/pages/ListPage.tsx'];
const found = (answer: string, paths = [HOME, LIST], isWhole = true) =>
  Object.fromEntries([...filesIn(answer, paths, isWhole)].map(([path, text]) => [path, codeOf(text, 'tsx', 'ts')]));

test('code blocks are read in all the ways that models write them', () => {
  assert.deepEqual(codeBlocks(`Here it is:\n${block('const a = 1;', 'ts')}\nDone.`), [{ language: 'ts', code: 'const a = 1;', intro: 'Here it is:' }]);
  // Without fences, with other fences, with thoughts, and with characters that databases refuse.
  assert.equal(codeOf("import a from 'a';\nexport default a;", 'ts'), "import a from 'a';\nexport default a;");
  assert.equal(codeOf('~~~ts\nconst text = "```";\n~~~', 'ts'), 'const text = "```";');
  assert.equal(codeOf(`<think>${block('wrong')}</think>\n${block('right')}`, 'tsx'), 'right');
  assert.equal(codeOf(`<think>Maybe ${block('wrong')} or`, 'tsx'), null, 'it is still thinking');
  assert.equal(codeOf(block('const a = "\0\ud83d";'), 'tsx'), 'const a = "";');
  assert.deepEqual(codeBlocks(`- Now the page.${fence}tsx\nconst a = 1;${fence}\nDone.`), [{ language: 'tsx', code: 'const a = 1;', intro: '- Now the page.' }], 'on the same line as other text');
  // Without its end, it was cut off.
  assert.deepEqual(codeBlocks(`${fence}tsx\nexport default function`), []);
});

test('each file of an answer is found, however the model says which one it is', () => {
  const both = { [HOME]: page('HomePage'), [LIST]: page('ListPage') };
  assert.deepEqual(found(`${HOME}\n${block(page('HomePage'))}\n\n${LIST}\n${block(page('ListPage'))}`), both);
  assert.deepEqual(found(`${block(page('ListPage'))}\n${block(page('HomePage'))}`), both, 'by the names of the components');
  const lines = { [HOME]: 'const a = 1;', [LIST]: 'const b = 2;' };
  assert.deepEqual(found(`**\`src/pages/ListPage.tsx\`** uses lib/api.ts\n\n${block('const b = 2;')}\n### ./HomePage.tsx:\n${block('const a = 1;')}`), lines);
  assert.deepEqual(found(`${fence}tsx title="${LIST}"\nconst b = 2;\n${fence}\n${block('const a = 1;')}`), lines, 'the last one by what is left');
  assert.deepEqual(found(block(`// ${HOME}\nconst a = 1;`)), { [HOME]: `// ${HOME}\nconst a = 1;` });
  assert.deepEqual(found(`${fence}tsx\n${LIST}\n${block('const b = 2;')}\n\n${block(`${HOME}\nconst a = 1;`)}`), lines, 'inside the block');
});

test('files that nobody asked for, or that may not be what they seem, are left out', () => {
  assert.deepEqual(found(`frontend/src/components/Card.tsx\n${block('const card = 1;')}`, [HOME]), {});
  assert.deepEqual(found(`${block('const a = 1;')}`), {}, 'one file for two names');
  assert.deepEqual(found(`${block('const a = 1;')}\n${block('const b = 2;')}`, [HOME, LIST], false), {}, 'more may follow');
  const services = ['backend/src/services/plants.ts'];
  assert.deepEqual(found(`backend/src/routes/plants.ts\n${block('const route = 1;', 'ts')}\nbackend/src/services/plants.ts\n${block('const service = 1;', 'ts')}`, services), { [services[0]]: 'const service = 1;' });
});

test('imports lead to the files that the app has', () => {
  const files = Object.fromEntries(['frontend/src/pages/HomePage.tsx', 'frontend/src/pages/ListPage.tsx', 'frontend/src/components/ui.tsx', 'frontend/src/lib/api.ts', 'frontend/src/lib/hooks.ts', 'frontend/src/lib/types.ts', 'backend/src/contract.ts', 'backend/src/runtime/tables.ts'].map((path) => [path, '']));
  const corrected = (code: string, path = HOME) => withAppImports(code, path, files);
  for (const [before, after] of [
    ["import Page from '../ui/Page';", "import { Page } from '../components/ui';"],
    ['import { Card } from "../components/ui/Card";', 'import { Card } from "../components/ui";'],
    ["import {\n  Button,\n  type ButtonProps,\n} from '@/components/ui/button';", "import {\n  Button,\n  type ButtonProps,\n} from '../components/ui';"],
    ["import { listPlants } from '../api';", "import { listPlants } from '../lib/api';"],
    ["import type { Plant } from '../../lib/types.ts';", "import type { Plant } from '../lib/types';"],
    ["import { useLoad } from '../../lib/hooks/useLoad';", "import { useLoad } from '../lib/hooks';"],
    ["import ListPage from './List/ListPage';", "import ListPage from './ListPage';"],
  ]) assert.equal(corrected(before), after);
  assert.equal(corrected("import { tables } from '../tables';", 'backend/src/services/plants.ts'), "import { tables } from '../runtime/tables';");
  // What is right already, and what nobody can guess.
  for (const code of ["import { Page } from '../components/ui';", "import { cache } from '../lib/cache';", "import { Dialog } from '@radix-ui/ui';", "import '../styles.css';", "import { contract } from '../contract';"]) assert.equal(corrected(code), code);
});

test('forgotten imports are added when the app has something with that name', () => {
  const files = { [HOME]: '', 'frontend/src/components/ui.tsx': 'export function Stat() {}', 'frontend/src/lib/types.ts': 'export interface Plant {}', 'backend/src/contract.ts': 'export interface Order {}' };
  const missing = (...names: string[]) => names.map((name) => ({ path: HOME, line: 1, message: `Cannot find name '${name}'.` }));
  const code = "'use client';\n\nexport default Stat;";
  assert.equal(withForgottenImports(code, HOME, missing('Stat', 'Stat', 'Plant', 'Order', 'nothing'), files),
    "'use client';\n\nimport { Stat } from '../components/ui';\nimport type { Plant } from '../lib/types';\nexport default Stat;");
  assert.equal(withForgottenImports(code, HOME, missing('Order'), files), code, 'the server has it, but not this half');
  const link = { ...files, 'frontend/src/components/SignInLink.tsx': 'export default function SignInLink() {}' };
  assert.equal(withForgottenImports('export default null;', HOME, missing('SignInLink'), link), "import SignInLink from '../components/SignInLink';\nexport default null;");
});

test('a comment in place of code is noticed, and an address with dots is none', () => {
  for (const code of ['return (\n  // ... the rest of the form\n);', '{/* TODO: add the list */}', '// existing code']) assert.equal(unfinished(code).length, 1, code);
  for (const code of ['<Input placeholder="https://..." />', '// Plants that need water come first.', "const title = 'Todo';"]) assert.deepEqual(unfinished(code), [], code);
});

test('effects that the design does without get their plain form', () => {
  const changed: [string, string][] = [
    ['<p className="text-xs uppercase tracking-wider text-muted">', '<p className="text-xs text-muted">'],
    ["cn('uppercase text-xs', open && 'transition-all duration-200')", "cn('text-xs', open && 'transition duration-200')"],
    ['<StarIcon className="fill-amber-400 text-amber-400" />', '<StarIcon className="fill-warning text-warning" />'],
    ['className="top-0 bg-surface/90 supports-[backdrop-filter]:backdrop-blur-md md:bg-canvas/80"', 'className="top-0 bg-surface md:bg-canvas"'],
  ];
  for (const [before, after] of changed) assert.equal(withPlainClasses(before), after);
  // Sentences and everything else stay as they are.
  for (const code of ["<p>Don't write uppercase text, it's loud.</p>", 'hint="At least one uppercase letter"', 'className="bg-surface/90 tracking-heading"', "mode === 'uppercase'"]) assert.equal(withPlainClasses(code), code);
});

test('stored choices become words where a page shows them as they are', () => {
  const readable = (code: string) => withReadableChoices(code, ['light', 'kind']);
  assert.equal(readable('<Badge>{plant.light}</Badge> <p>Light:\n  {details.plant?.light}</p>'), '<Badge>{formatChoice(plant.light)}</Badge> <p>Light:\n  {formatChoice(details.plant?.light)}</p>');
  assert.equal(readable("<b>{goal.metric.replace('_', ' ')} {plan?.type?.replace(/_/g, \" \")}</b>"), '<b>{formatChoice(goal.metric)} {formatChoice(plan?.type)}</b>');
  for (const code of ['<Plant light={plant.light} />', '`Light: ${plant.light}`', '<b>{plant.room}</b>', "{plant.light === 'low' && <Low />}", 'const {light} = plant;']) assert.equal(readable(code), code);
});

test('the current day is the one of the person, not the one of the server', () => {
  const plan = planApp(coerceBlueprintInput({}));
  for (const day of ['new Date().toISOString().slice(0, 10)', "new Date().toISOString().split('T')[0]", 'new Date(Date.now()).toISOString().substring(0,10)']) {
    assert.match(pageHabits(`const today = ${day};`, plan).join(), /today\(\) of lib\/format/, day);
    assert.match(serviceHabits(`const today = ${day};`, '', []).join(), /`today` of the request/, day);
  }
  const fine = 'const next = new Date(due).toISOString().slice(0, 10); const made = new Date().toISOString();';
  assert.deepEqual([...pageHabits(fine, plan), ...serviceHabits(fine, '', [])], []);
  for (const time of ['new Date(task.due_at).toISOString().slice(0, 16)', 'task.due_at.slice(0, 16)', 'row.startTime?.substring(0,16)']) {
    assert.match(pageHabits(`setDueAt(task.due_at ? ${time} : '');`, plan).join(), /toDateTimeInput\(\) of lib\/format/, time);
  }
  assert.deepEqual(pageHabits('tasks.slice(0, 16)', plan), []);
});

test('people are not called by their email address', () => {
  const plan = planApp(coerceBlueprintInput(JSON.parse(readFileSync(path.join(__dirname, '../../test/fixtures/shop.json'), 'utf8'))));
  const people = plan.tables.find((table) => table.name === 'users');
  const said = (code: string) => serviceHabits(`const users = await tables.users.list();\n${code}`, '', [], people).join();
  for (const code of ['new Map(users.map((user) => [user.id, user.email]))', 'users.map(({ id, email }) => ({ id, label: email }))', "users.find((user) => user.id === row.maker_id)?.email ?? ''"]) assert.match(said(code), /email of people[^]*use their name/, code);
  for (const code of ['users.find((user) => user.email === input.email)', 'users.some((user) => user.email.toLowerCase() === input.email.toLowerCase())', 'new Map(users.map((user) => [user.id, user.name]))', "const input = z.object({ email: z.string() });"]) assert.equal(said(code), '', code);
  assert.deepEqual(serviceHabits('(await tables.clients.list()).map((client) => client.email)', '', [], people), [], 'the clients of a person are their own');
});

test('nobody has to type the id of something', () => {
  const plan = planApp(coerceBlueprintInput({ schema: [{ table: 'gear_items', columns: [{ name: 'name', type: 'TEXT' }] }] }));
  for (const label of ['Gear item ID', 'Gear id', 'Gear identifier']) assert.match(pageHabits(`<Input name="gear" label="${label}" />`, plan).join(), new RegExp(`"${label}"\\. Offer a Select`));
  for (const code of ['<Input label="Tax ID" />', '<Stat label="Gear ID" value={gear.id} />', '<Input label="Gear" />']) assert.deepEqual(pageHabits(code, plan), [], code);
});

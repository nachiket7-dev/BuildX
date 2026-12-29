import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { isWorkspacePath, validateFile, validateWorkspaceSemantics } from '../lib/agent/validation';
import { appGuide } from '../lib/codegen/appGuide';
import { ICONS, planApp } from '../lib/codegen/appPlan';
import { compileCheck } from '../lib/codegen/compileCheck';
import { compileWorkspace } from '../lib/codegen/compileProject';
import { buildContract, contractFile } from '../lib/codegen/contract';
import { foundation } from '../lib/codegen/foundation';
import { FORMAT_FILE, FORMAT_SIGNATURES, hookSignatures, KIT_SIGNATURES, NEUTRAL_THEME } from '../lib/codegen/kit';
import { choiceLabel } from '../lib/codegen/pages/parts';
import typeLibrary from '../lib/codegen/typeLibrary.json';
import versions from '../lib/generatedDependencyVersions.json';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';
import { serverOf } from './appServer';

const read = (name: string) => JSON.parse(readFileSync(path.join(__dirname, `../../test/fixtures/${name}.json`), 'utf8'));
const fixture = (name: string, architecture: Record<string, string> = {}) => {
  const blueprint = read(name);
  return coerceBlueprintInput({ ...blueprint, stack: undefined, architecture: { ...blueprint.architecture, ...architecture } });
};

/** The app as it is before the AI writes anything. */
function appOf(name: string, architecture?: Record<string, string>, extras = '') {
  const blueprint = fixture(name, architecture);
  const plan = planApp(blueprint);
  return foundation(blueprint, plan, buildContract(plan, extras), NEUTRAL_THEME);
}

const said = (files: Record<string, string>) => compileWorkspace(files).problems.map(({ path: file, line, message }) => `${file}:${line} ${message}`);

test('the data that the AI adds to the tables becomes part of the contract', () => {
  const plan = planApp(fixture('plants'));
  const contract = buildContract(plan, `
    export interface PlantDetails extends Plant { days_left: number; name: number; neighbours: Plant[] }
    export interface DuePlant extends Plant, Unknown { overdue_days: number; since: Date; state: 'late' | 'today' }
    export interface ScheduleToday { due: DuePlant[] }
    export interface Unused { a: string }`);
  const code = contractFile(contract, 'the other file').replace(/\s+/g, ' ');
  assert.match(code, /export interface PlantDetails extends Plant \{ care_events\?: CareEvent\[\]; days_left\?: number; neighbours\?: Plant\[\]; \}/, 'no column gets another type');
  assert.match(code, /export interface ScheduleToday \{ due\?: DuePlant\[\]; \}/);
  assert.match(code, /export interface DuePlant extends Plant \{ overdue_days: number; since: string; state: string; \/\/ 'late' \| 'today' \}/);
  assert.doesNotMatch(code, /Unused/);
  assert.deepEqual([...contract.extras.keys()].sort(), ['PlantDetails', 'ScheduleToday'], 'what the server has to work out');
});

test('the app compiles before the AI has written anything, with every technology and for untidy blueprints', () => {
  const stacks: Record<string, string>[] = [
    { frontend: 'React + Vite' }, { backend: 'Fastify' }, { database: 'MongoDB' }, { database: 'Supabase' }, { auth: 'Clerk' },
    { frontend: 'Next.js' }, { frontend: 'Next.js', auth: 'NextAuth.js' }, { frontend: 'Next.js', auth: 'Clerk' },
  ];
  for (const name of ['plants', 'untidy', 'blueprint']) {
    for (const stack of stacks) {
      const files = appOf(name, stack);
      const about = `${name} with ${Object.values(stack).join(' and ')}`;
      assert.deepEqual(said(files), [], about);
      // The chat that changes the app later has checks of its own.
      assert.deepEqual(Object.entries(files).flatMap(([file, code]) => validateFile(file, code)), [], about);
      assert.deepEqual(validateWorkspaceSemantics(files), [], about);
      assert.deepEqual(Object.keys(files).filter((file) => !isWorkspacePath(file)), [], about);
    }
  }
});

test('the guide to an app names files that the app has', () => {
  const stacks: Record<string, string>[] = [{}, { frontend: 'Next.js' }, { frontend: 'Next.js', auth: 'Clerk' }, { database: 'MongoDB' }];
  for (const name of ['plants', 'untidy', 'blueprint']) {
    for (const stack of stacks) {
      const files = appOf(name, stack);
      const guide = appGuide(files)!;
      assert.ok(files['AGENTS.md'].includes(`## Repository Structure & Conventions\n${guide}\n\n## `));
      const there = (named: string) => named in files || (named.endsWith('/') && Object.keys(files).some((file) => file.startsWith(named)));
      const named = [...guide.matchAll(/`((?:frontend|backend)\/[^`]*)`/g)].map(([, file]) => file);
      assert.ok(named.length > 10);
      assert.deepEqual(named.filter((file) => !there(file)), []);
    }
  }
  assert.equal(appGuide({ 'frontend/src/App.tsx': '', 'backend/src/app.ts': '' }), null);
});

test('a new column does not compile until it is stored as well', () => {
  const files = appOf('plants');
  for (const file of ['backend/src/contract.ts', 'frontend/src/lib/types.ts']) {
    files[file] = files[file].replace('export interface Plant {\n', '$&  priority: string;\n  score?: number;\n');
  }
  const problems = said(files);
  assert.deepEqual(problems.map((problem) => problem.split(':')[0]), ['backend/src/runtime/tables.ts', 'backend/src/services/plants.ts']);
  problems.forEach((problem) => assert.match(problem, /'priority' is missing/));
  assert.doesNotMatch(problems.join(), /score/, 'which is only worked out for an answer');
});

test('components, hooks and icons are there as the AI is told', () => {
  const page = `
import { Leaf, ${ICONS.map(({ icon }, index) => `${icon} as Icon${index}`).join(', ')} } from 'lucide-react';
import { useState } from 'react';
import {
  Badge, Button, buttonClass, Card, Checkbox, Chip, ConfirmDialog, Dialog, EmptyState, ErrorNotice, Fact, Facts, Input, Loading, Notice, Page, Picture, Row, Rows, Select, Stars, Stat,
  Table, Textarea, Tile, Tiles,
} from '../components/ui';
import { useAction, useLoad, useShared } from '../lib/hooks';
import { formatChoice, formatDate, formatDateTime, formatMonth, formatNumber, formatPeriod, toDateTimeInput, today, toSlug } from '../lib/format';

export const icons = [Leaf, ${ICONS.map((_, index) => `Icon${index}`).join(', ')}];

export default function EverythingPage() {
  const [open, setOpen] = useState(false);
  const [cart, setCart] = useShared('cart', []);
  const [chosen, setChosen] = useShared('chosen', null);
  const [last] = useShared<string | null>('chosen', null);
  const plants = useLoad(async () => [{ id: 'a', due: '2026-05-03' as string | null, price: 2 }], [open]);
  const save = useAction(async (name: string) => setCart([...cart, name]));
  if (plants.loading) return <Loading label="Loading plants" className="mt-4" />;
  if (plants.error) return <ErrorNotice message={plants.error} onRetry={plants.reload} className="mt-4" />;
  return (
    <Page title="Everything" description="All of it" actions={<Button size="sm" onClick={() => setOpen(true)}>Open</Button>} className="pb-4">
      <Card title="Plants" actions={<a className={buttonClass({ variant: 'quiet', size: 'sm', className: 'ml-2' })} href="/plants">All</a>} className="p-4">
        <Table className="w-full"><thead><tr><th>Due</th></tr></thead><tbody>{plants.data?.map((plant) => <tr key={plant.id}><td>{formatDate(plant.due)} {formatDateTime(plant.due)} {formatMonth(plant.due)} {formatNumber(plant.price, 2)} {formatChoice('in_shade')}</td></tr>)}</tbody></Table>
      </Card>
      <form onSubmit={async (event) => { event.preventDefault(); if (await save.run('one')) await plants.reload(); }}>
        <Input label="Name" hint="Short" error={save.error} required className="mt-2" />
        <Input type="search" placeholder="Search plants" /><Select aria-label="Light"><option>Low</option></Select>
        <Select label="Room" defaultValue="a"><option value="a">A</option></Select>
        <Textarea label="Text" rows={3} />
        <Input label="When" type="datetime-local" defaultValue={toDateTimeInput(today())} />
        <Checkbox label="Sure" defaultChecked /><Checkbox aria-label="All" checked={chosen === last} onChange={() => setChosen(chosen ? null : 'a')} />
        <Chip selected={open} onClick={() => setOpen(!open)}>Open</Chip>
        <Button type="submit" variant="danger" loading={save.pending} aria-label="Save">Save</Button>
      </form>
      <Badge tone="good">Fine</Badge><Stat label="Plants" value={3} hint="All" /><Notice tone="warning">Careful</Notice>
      <EmptyState title="Nothing yet" description="Add one." action={<Button variant="secondary">Add</Button>} />
      <Dialog open={open} title="Sure?" onClose={() => setOpen(false)}>Yes</Dialog>
      {open && <ConfirmDialog title="Delete it?" action="Delete" onConfirm={() => save.run('two')} onClose={() => setOpen(false)}>It is gone then.</ConfirmDialog>}
      <Facts><Fact label="Water">{null}</Fact><Fact label="When">{formatPeriod('2026-05-03T10:00:00Z', null)}</Fact></Facts>
      <Rows><Row title={<a href="/a">Basil</a>} facts={['Kitchen', open && 'Open', null]} badge={<Badge>New</Badge>} value="2.00" picture={<Picture src={null} name="Basil" className="h-9 w-9" />} actions={<Button>Water</Button>}>{toSlug('Long text')}</Row></Rows>
      <Tiles><Tile title="Aloe" picture={<Picture src="🌵" name="Aloe" />}><Stars value={4} /></Tile></Tiles>
    </Page>
  );
}
`;
  const names = [...`${KIT_SIGNATURES}\n${hookSignatures(true)}\n${FORMAT_SIGNATURES}`.matchAll(/^(\w+)\(/gm)].map(([, name]) => name);
  assert.ok(names.length > 20);
  assert.deepEqual(names.filter((name) => !new RegExp(`\\b${name}\\b`).test(page)), [], 'this page uses all of them');
  const file = 'frontend/src/pages/EverythingPage.tsx';
  const app = appOf('plants', {}, 'export interface SharedState { cart: string[]; chosen?: string }');
  assert.deepEqual(said({ ...app, [file]: page }), []);
  assert.equal(said({ ...app, [file]: page.replace(' placeholder="Search plants"', '') }).length, 1, 'a field without any name');
});

test('stored choices read the same in forms and everywhere else', () => {
  const app = { exports: {} as { formatChoice: (value: string | null) => string } };
  new Function('exports', ts.transpileModule(FORMAT_FILE, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(app.exports);
  const labels = { in_progress: 'In progress', IN_PROGRESS: 'In progress', low: 'Low', HIGH: 'High', USD: 'USD', iOS: 'iOS', 'New York': 'New York', '3d_print': '3d print', '': '' };
  for (const [value, label] of Object.entries(labels)) assert.deepEqual([app.exports.formatChoice(value), choiceLabel(value)], [label, label]);
  assert.equal(app.exports.formatChoice(null), '');
});

test('the compiler knows the versions of the libraries that apps get', () => {
  const known = typeLibrary.packages as Record<string, string>;
  const shared = Object.entries(versions).filter(([name]) => known[name]);
  assert.ok(shared.length > 20);
  for (const [name, version] of shared) assert.equal(known[name], version, `${name}: run "node backend/sandbox/type-library.cjs" after changing versions`);
});

test('the compile check runs next to the server, and says what is wrong with the files in question', async () => {
  const files = appOf('plants');
  const page = 'frontend/src/pages/MyPlantsPage.tsx';
  const service = 'backend/src/services/plants.ts';
  files[page] = files[page].replace(/^export default function/m, "import { nowhere } from '../lib/nowhere';\nconst count: number = 'three';\n$&");
  files[service] = `${files[service]}\nexport const wrong = tables.plant;\n`;
  const [all, one, stopped] = await Promise.all([compileCheck(files), compileCheck(files, [page]), compileCheck(files, [page], AbortSignal.abort())]);
  const problems = (report: typeof all) => report?.problems.map(({ path: file, message }) => `${file}: ${message}`) ?? [];
  assert.equal(problems(all).filter((problem) => problem.startsWith(service)).length, 1);
  assert.match(problems(all).find((problem) => problem.startsWith(service)) ?? '', /'plant' does not exist/);
  assert.deepEqual(problems(one), problems(all).filter((problem) => problem.startsWith(page)));
  assert.match(problems(one).join('\n'), /nowhere[^]*'string' is not assignable to type 'number'/);
  assert.equal(stopped, null);
});

test('the server of an app checks who asks, what they send, and whose rows they want', async () => {
  const { ask, respond } = serverOf(appOf('plants'));
  const plant = { name: ' Monstera ', room: 'Kitchen', light: 'bright', water_every_days: 7, user_id: 'ada', id: 'chosen' };
  assert.deepEqual(await ask('GET /api/plants', null), { status: 401, body: { error: 'Please sign in to continue.' } });
  const { status, body: made } = await ask('POST /api/plants', 'me', { body: plant });
  assert.equal(status, 201);
  assert.deepEqual([made.name, made.user_id, made.species, made.id === 'chosen'], ['Monstera', 'me', null, false], 'nobody writes rows for others');
  assert.deepEqual((await ask('POST /api/plants', 'me', { body: { ...plant, light: 'pink' } })).status, 400);
  assert.deepEqual(await ask('POST /api/plants', 'me', { body: { ...plant, name: undefined } }), { status: 400, body: { error: 'Name is missing.' } });

  await ask('POST /api/plants', 'me', { body: { ...plant, name: 'Basil', room: 'Balcony' } });
  await ask('POST /api/plants', 'ada', { body: plant });
  const names = async (query: Record<string, string>) => (await ask('GET /api/plants', 'me', { query })).body.map((row: { name: string }) => row.name);
  assert.deepEqual(await names({ sort: 'name' }), ['Basil', 'Monstera']);
  assert.deepEqual(await names({ sort: '-name', limit: '1' }), ['Monstera']);
  assert.deepEqual([await names({ room: 'Balcony' }), await names({ search: 'MONS' })], [['Basil'], ['Monstera']]);

  const params = { id: made.id };
  for (const address of ['GET /api/plants/:id', 'PATCH /api/plants/:id', 'DELETE /api/plants/:id']) {
    assert.deepEqual(await ask(address, 'ada', { params, body: {} }), { status: 404, body: { error: 'This plant does not exist any more.' } }, address);
  }
  assert.equal((await ask('PATCH /api/plants/:id', 'me', { params, body: { room: 'Hall' } })).body.name, 'Monstera', 'the rest stays');
  assert.equal((await ask('DELETE /api/plants/:id', 'me', { params })).status, 204);
  assert.deepEqual(await names({}), ['Basil']);

  // It is another day where some people are, but never by more than one.
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const today = (said: unknown) => respond({ method: 'GET', auth: false, run: async (request: { today: string }) => request.today }, { params: {}, query: {}, body: undefined, today: said });
  assert.equal((await today(day(1))).body, day(1));
  assert.equal((await today(day(-1))).body, day(-1));
  for (const wrong of [day(3), '2001-01-01', 'today', undefined, [day(1)]]) assert.equal((await today(wrong)).body, day(0));
});

test('a list is sorted the way people expect it', async () => {
  const { ask } = serverOf(appOf('plants'));
  const rows: [name: string, light: string, species: string | null, days: number][] = [
    ['oak', 'medium', null, 10], ['Basil', 'bright', 'Ocimum', 2], ['aloe 10', 'low', null, 9], ['Aloe 9', 'bright', 'aloe', 30],
  ];
  const ids: string[] = [];
  for (const [name, light, species, water_every_days] of rows) {
    const { status, body } = await ask('POST /api/plants', 'me', { body: { name, room: 'Hall', light, species, water_every_days } });
    assert.equal(status, 201);
    ids.push(body.id);
  }
  const names = async (sort: string) => (await ask('GET /api/plants', 'me', { query: { sort } })).body.map((row: { name: string }) => row.name).join(', ');
  assert.equal(await names('name'), 'Aloe 9, aloe 10, Basil, oak', 'capitals do not matter, and 9 is less than 10');
  assert.equal(await names('light'), 'aloe 10, oak, Basil, Aloe 9', 'low, medium, bright');
  assert.equal(await names('-light'), 'Basil, Aloe 9, oak, aloe 10');
  assert.equal(await names('species'), 'Aloe 9, Basil, oak, aloe 10', 'without a value at the end');
  assert.equal(await names('-species'), 'Basil, Aloe 9, oak, aloe 10', 'also in the other direction');
  assert.equal(await names('-water_every_days'), 'Aloe 9, oak, aloe 10, Basil');
  // Where a table has no date for it, the ids tell which rows are the newest.
  assert.deepEqual([...ids].sort(), ids);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.match(appOf('plants', { database: 'PostgreSQL' })['backend/src/runtime/repository.ts'], /DESC NULLS LAST, id DESC LIMIT/);
  assert.match(appOf('plants', { database: 'MongoDB' })['backend/src/runtime/repository.ts'], /'data\.createdAt': -1, id: -1 \}/);
});

test('no request makes the server of an untidy app fail', async () => {
  for (const database of ['PostgreSQL', 'MongoDB']) {
    const { routes, ask } = serverOf(appOf('untidy', { database }));
    assert.ok(routes.length > 15);
    for (const { method, path: address, auth } of routes) {
      for (const person of ['me', null]) {
        for (const body of [{}, null, 'text', { name: 5 }, { email: 'ada@example.com', password: 'twelve letters' }]) {
          const { status } = await ask(`${method} ${address}`, person, { params: { id: 'x', cardId: 'y' }, body });
          assert.ok(auth && !person ? status === 401 : status < 500 || status === 501, `${method} ${address} answers ${status}`);
        }
      }
    }
  }
});

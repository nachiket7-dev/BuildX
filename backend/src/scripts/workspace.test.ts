import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { StagedChange } from '../lib/agent/changes';
import { root, withServer } from './testServer';

/** What a workspace and its previews get from the server. */

type Files = Record<string, string>;

const CONTRACT = 'backend/src/contract.ts';

test('previews show a project to those who may see it, and keep the code of its server private', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const { starterFiles } = load('lib/codegen/foundation.js');
  const owner = await person('Owner');
  const visitor = await person('Visitor');
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/recipes.json'), 'utf8'));
  const app: Files = starterFiles(blueprint);
  const save = (id: string, files: Files) => db.saveBlueprintFilesAtomically(id, Object.entries(files).map(([file, content]) => ({ path: file, content, language: 'typescript' })));
  const at = (id: string, part: string, as?: string) => ask(`/api/blueprint/${id}/preview${part}`, { as });

  const hidden = await db.saveBlueprint('Recipes', blueprint, owner.id, false);
  for (const part of ['', '/source', '/screens', '/server']) for (const as of [undefined, visitor.token]) assert.equal((await at(hidden, part, as)).status, 404, part);

  // Without saved files, the app is the one that its blueprint makes.
  const first = (await at(hidden, '/source', owner.token)).body;
  assert.equal(first.source, 'initial-scaffold');
  assert.equal(first.appName, blueprint.appName);
  assert.equal(first.files['frontend/src/App.tsx'], app['frontend/src/App.tsx']);
  assert.ok(Object.keys(first.files).every((file) => file.startsWith('frontend/')));
  assert.equal(first.server[CONTRACT], app[CONTRACT]);
  assert.ok(Object.keys(first.server).every((file) => /^backend\/(?:src\/|examples\.json$)/.test(file)), 'no settings, migrations or packages');

  // Whoever has the link sees it, too, but only this project.
  const link = (await ask(`/api/blueprint/${hidden}/preview/link`, { method: 'POST', as: owner.token })).body.data.path as string;
  const token = link.slice(link.indexOf('?'));
  assert.equal((await at(hidden, `/source${token}`)).status, 200);
  assert.match((await ask(link)).location ?? '', new RegExp(`/preview/${hidden}\\?token=`));
  const other = await db.saveBlueprint('Other recipes', blueprint, owner.id, false);
  assert.equal((await at(other, `/source${token}`)).status, 404);
  assert.equal((await ask(`/api/blueprint/${hidden}/preview/link`, { method: 'POST', as: visitor.token })).status, 404);

  // A public project whose server is as BuildX wrote it: everybody runs the same one.
  const shown = await db.saveBlueprint('Public recipes', blueprint, owner.id, true);
  await save(shown, { ...app, 'backend/.env': 'SECRET=1', 'frontend/.env.local': 'SECRET=2' });
  const route = 'backend/src/routes/recipes.ts';
  assert.ok(route in app);
  const seen = (await at(shown, '/source')).body;
  assert.equal(seen.source, 'saved-workspace');
  assert.equal(seen.server[route], app[route]);
  assert.doesNotMatch(JSON.stringify(seen), /SECRET=/);

  // As soon as a person wrote some of it, others get one that is made from the blueprint.
  await save(shown, { [route]: `${app[route]}\n// my own way to do it\n`, 'frontend/src/App.tsx': '// my page' });
  for (const as of [undefined, visitor.token]) {
    const { files, server } = (await at(shown, '/source', as)).body;
    assert.equal(files['frontend/src/App.tsx'], '// my page');
    assert.equal(server[route], app[route]);
    assert.equal((await at(shown, '/server', as)).body.files[route], app[route]);
    assert.doesNotMatch(JSON.stringify((await at(shown, '/screens', as)).body), /my own way/);
  }
  for (const part of ['/source', '/server', '/screens']) assert.match(JSON.stringify((await at(shown, part, owner.token)).body), /my own way/, part);

  // Only who opens the project itself is a visitor.
  assert.equal((await db.getBlueprintForUser(shown, owner.id)).views ?? 0, 0);
}));

test('only the owner sees where a project is kept at GitHub', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const [owner, visitor] = [await person('Owner'), await person('Visitor')];
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/recipes.json'), 'utf8'));
  const id = await db.saveBlueprint('Recipes', blueprint, owner.id, true);
  const address = 'https://github.com/name-of-the-owner/recipes';
  await db.updateBlueprintGithubUrl(id, owner.id, address);
  assert.equal((await ask(`/api/blueprint/${id}`, { as: owner.token })).body.data.githubUrl, address);
  for (const as of [undefined, visitor.token]) {
    const seen = await ask(`/api/blueprint/${id}`, { as });
    assert.equal(seen.status, 200);
    assert.doesNotMatch(JSON.stringify(seen.body), /name-of-the-owner/);
  }
  for (const list of ['list', 'covers']) assert.doesNotMatch(JSON.stringify((await ask(`/api/blueprint/${list}`)).body), /name-of-the-owner/, list);
}));

test('the screens of a blueprint lead to pages of its app, also in projects from before', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const { starterFiles } = load('lib/codegen/foundation.js');
  const { planApp } = load('lib/codegen/appPlan.js');
  const { coerceBlueprintInput } = load('lib/normalizeBlueprint.js');
  const { id: userId, token } = await person('Owner');
  const blueprint = coerceBlueprintInput(JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/shop.json'), 'utf8')));
  const app: Files = starterFiles(blueprint);
  const { screens } = planApp(blueprint);
  const id = await db.saveBlueprint('Shop', blueprint, userId, false);
  const read = async () => (await ask(`/api/blueprint/${id}/preview/screens`, { as: token })).body;

  const made = await read();
  assert.equal(made.isSaved, false);
  assert.deepEqual(Object.keys(made.screens).sort(), blueprint.screens.map(({ name }: { name: string }) => name).sort());
  for (const [name, address] of Object.entries(made.screens)) assert.doesNotMatch(String(address), /:/, `${name} has an address that can be opened`);
  const about = screens.find((screen: { route: string }) => screen.route.includes(':'));
  assert.ok(about, 'a page about one product');
  const examples = JSON.parse(app['backend/examples.json']);
  assert.equal(made.screens[about.name], about.route.replace(/:\w+/, examples[about.page.table.name][0].id), 'shows an example');

  // Pages of an older project have no addresses, so the drawer shows what is made from the blueprint now.
  await db.saveBlueprintFile(id, about.file, 'export default () => null;', 'typescript');
  const older = await read();
  assert.equal(older.isSaved, false);
  assert.equal(older.files[about.file], app[about.file]);

  // Of a current one, only pages that are still there.
  const { [about.file]: _removed, ...rest } = app;
  await db.saveBlueprintFilesAtomically(id, Object.entries(rest).map(([file, content]) => ({ path: file, content, language: 'typescript' })), { remove: [about.file] });
  const current = await read();
  assert.equal(current.isSaved, true);
  assert.ok(!(about.name in current.screens));
  assert.equal(Object.keys(current.screens).length, screens.length - 1);
  await db.saveBlueprintFile(id, 'backend/examples.json', 'not JSON', 'json');
  assert.equal(Object.keys((await read()).screens).length, screens.length - 1, 'examples that somebody broke');
}));

test('accepting many changes saves all of them or none', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const owner = await person('Owner');
  const visitor = await person('Visitor');
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
  const id = await db.saveBlueprint('Project', blueprint, owner.id, true);
  const files = async (): Promise<Files> => Object.fromEntries((await db.getBlueprintFiles(id)).map((file: { path: string; content: string }) => [file.path, file.content]));
  const accept = async (changes: unknown, as: string | undefined = owner.token) => (await ask(`/api/blueprints/${id}/vfs/changes`, { method: 'POST', body: { changes }, as })).status;
  await db.saveBlueprintFile(id, 'a.ts', 'a1', 'typescript');
  await db.saveBlueprintFile(id, 'b.ts', 'b1', 'typescript');

  const changes: Record<string, StagedChange> = {
    'a.ts': { original: 'a1', modified: 'a2' },
    'b.ts': { original: 'b1', modified: '', deleted: true },
    'c.ts': { original: '', modified: 'c1' },
  };
  assert.equal(await accept({ ...changes, 'a.ts': { original: 'a0', modified: 'a2' } }), 409, 'somebody edited one of them');
  assert.deepEqual(await files(), { 'a.ts': 'a1', 'b.ts': 'b1' });
  assert.equal(await accept(changes, visitor.token), 404);
  assert.equal((await ask(`/api/blueprints/${id}/vfs/changes`, { method: 'POST', body: { changes } })).status, 401);
  assert.equal(await accept(changes), 200);
  assert.deepEqual(await files(), { 'a.ts': 'a2', 'c.ts': 'c1' });
  assert.equal((await db.getBlueprintFiles(id)).find((file: { path: string }) => file.path === 'c.ts').language, 'typescript');

  for (const wrong of [
    undefined, {}, [], 'text', { 'd.ts': null }, { 'd.ts': { original: '' } }, { 'd.ts': { modified: 'd1' } }, { '../d.ts': { original: '', modified: 'd1' } },
    Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`f${index}.ts`, { original: '', modified: 'x' }])),
  ]) assert.equal(await accept(wrong), 400, JSON.stringify(wrong)?.slice(0, 60));
  assert.deepEqual(Object.keys(await files()), ['a.ts', 'c.ts']);
}));

test('generated code replaces an older app as a whole, but only once that is accepted', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const { starterFiles } = load('lib/codegen/foundation.js');
  const { openProject } = load('lib/codegen/project.js');
  const { id: userId, token } = await person('Owner');
  const source = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
  const blueprintId = await db.saveBlueprint('Older project', source, userId);
  const { parsedBlueprint: blueprint } = await db.getBlueprintOwnedByUser(blueprintId, userId);
  const app: Files = starterFiles(blueprint);
  const files = async (): Promise<Files> => Object.fromEntries((await db.getBlueprintFiles(blueprintId)).map((file: { path: string; content: string }) => [file.path, file.content]));
  const older: Files = { 'frontend/package.json': '{}', 'frontend/src/App.tsx': '// old', 'backend/src/routes/auth.ts': '// made for the old app', 'backend/.env': 'KEY=mine' };
  for (const [file, content] of Object.entries(older)) await db.saveBlueprintFile(blueprintId, file, content, 'typescript');

  const generate = async () => {
    const project = await openProject({ userId, blueprintId, blueprint, app, written: {}, remember: async () => {} });
    const saved: string[] = await project.save(app);
    const { review } = await project.finish(app);
    return { direct: project.direct as boolean, saved, review: review as Record<string, StagedChange> };
  };
  const { direct, saved, review } = await generate();
  assert.deepEqual([direct, saved, await files()], [false, [], older]);
  assert.equal(review['frontend/src/App.tsx'].original, '// old');
  assert.deepEqual(Object.keys(review).filter((file) => review[file].deleted), ['backend/src/routes/auth.ts']);
  assert.equal((await ask(`/api/blueprints/${blueprintId}/vfs/changes`, { method: 'POST', body: { changes: review }, as: token })).status, 200);
  assert.deepEqual(await files(), { ...app, 'backend/.env': 'KEY=mine' });

  // From then on, what a person adds is theirs.
  await db.saveBlueprintFile(blueprintId, 'frontend/src/mine.ts', '// mine', 'typescript');
  assert.deepEqual(await generate(), { direct: true, saved: [], review: {} });
  assert.equal((await files())['frontend/src/mine.ts'], '// mine');
}));

test('an older project can see what its app would be now, and nothing changes until it is accepted', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const { starterFiles } = load('lib/codegen/foundation.js');
  const owner = await person('Owner');
  const visitor = await person('Visitor');
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/plants.json'), 'utf8'));
  const id = await db.saveBlueprint('Plants', blueprint, owner.id, true);
  const app: Files = starterFiles((await db.getBlueprintOwnedByUser(id, owner.id)).parsedBlueprint);
  const files = async (): Promise<Files> => Object.fromEntries((await db.getBlueprintFiles(id)).map((file: { path: string; content: string }) => [file.path, file.content]));
  const before: Files = { 'frontend/src/App.tsx': '// pages that are not connected', 'frontend/src/Old.tsx': '// not needed any more', 'backend/.env': 'KEY=mine', 'README.md': app['README.md'] };
  for (const [file, content] of Object.entries(before)) await db.saveBlueprintFile(id, file, content, 'typescript');

  const ofStarter = (as?: string) => ask(`/api/blueprints/${id}/vfs/starter`, { method: 'POST', body: {}, as });
  assert.deepEqual([(await ofStarter()).status, (await ofStarter(visitor.token)).status], [401, 404]);
  const { stagedDiffs } = (await ofStarter(owner.token)).body.data as { stagedDiffs: Record<string, StagedChange> };
  assert.deepEqual(await files(), before);
  assert.deepEqual(stagedDiffs['frontend/src/App.tsx'], { original: before['frontend/src/App.tsx'], modified: app['frontend/src/App.tsx'] });
  assert.equal(stagedDiffs['frontend/src/Old.tsx'].deleted, true);
  assert.ok(!('backend/.env' in stagedDiffs), 'settings of a person stay');
  assert.ok(!('README.md' in stagedDiffs), 'the same as before');

  assert.equal((await ask(`/api/blueprints/${id}/vfs/changes`, { method: 'POST', body: { changes: stagedDiffs }, as: owner.token })).status, 200);
  assert.deepEqual(await files(), { ...app, 'backend/.env': 'KEY=mine' });
  assert.deepEqual((await ofStarter(owner.token)).body.data.stagedDiffs, {}, 'nothing is left to do');
}));

test('requests are small, except for the files of a project that its owner saves', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const blueprint = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/recipes.json'), 'utf8'));
  const owner = await person('Owner');
  const visitor = await person('Visitor');
  const id = await db.saveBlueprint('Recipes', blueprint, owner.id, true);
  const large = 'x'.repeat(1_500_000);

  // No sign-in is needed for these two, so everybody can send them.
  for (const [address, body] of [['/api/blueprint/generate', { idea: large }], ['/api/auth/login', { email: large, password: 'x' }]] as const) {
    const refused = await ask(address, { method: 'POST', body });
    assert.deepEqual([refused.status, refused.body.error], [413, 'This is more than the server can take at once.'], address);
  }
  // Little text can hold very many values. In a file, the same text is only one.
  const crowd = Array.from({ length: 60_000 }, () => ({}));
  assert.equal((await ask('/api/auth/login', { method: 'POST', body: { email: 'a@example.test', password: crowd } })).status, 413);
  assert.equal((await ask(`/api/blueprints/${id}/vfs/changes`, { method: 'POST', as: owner.token, body: { changes: crowd } })).status, 413);
  const unreadable = await ask('/api/auth/login', { method: 'POST', body: 'only text' });
  assert.deepEqual([unreadable.status, unreadable.body.error], [400, 'The server could not read this request.']);

  const file = { path: 'frontend/src/data.ts', content: large };
  const save = (as?: string, body: unknown = file) => ask(`/api/blueprints/${id}/vfs/file`, { method: 'PUT', as, body });
  assert.deepEqual([(await save()).status, (await save(visitor.token)).status, (await save(owner.token)).status], [401, 404, 200]);
  const list = { path: 'frontend/src/list.json', content: JSON.stringify({ '"': crowd }) };
  assert.equal((await save(owner.token, list)).status, 200);
  const change = { [file.path]: { original: large, modified: `${large}!`, deleted: false } };
  assert.equal((await ask(`/api/blueprints/${id}/vfs/changes`, { method: 'POST', as: owner.token, body: { changes: change } })).status, 200);
  const saved = Object.fromEntries((await db.getBlueprintFiles(id)).map((row: { path: string; content: string }) => [row.path, row.content]));
  assert.deepEqual(saved, { [file.path]: `${large}!`, [list.path]: list.content });
  assert.equal((await save(owner.token, { ...file, content: 'x'.repeat(11_000_000) })).status, 413);
}));

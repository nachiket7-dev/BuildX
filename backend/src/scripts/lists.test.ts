import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isNewVisit } from '../lib/visits';
import { root, withServer } from './testServer';

/** The lists of projects, and how often a project was opened. */

interface Listed { id: string }

const blueprint = JSON.parse(readFileSync(path.join(root, 'backend/test/fixtures/recipes.json'), 'utf8'));

test('a list has every project once, however many there are', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const owner = await person('Owner');
  const other = await person('Other');
  const made: string[] = [];
  for (let number = 0; number < 65; number++) made.push(await db.saveBlueprint(`Idea ${number}`, blueprint, owner.id, number % 2 === 0));
  const everyones = made.filter((_, number) => number % 2 === 0);
  const theirs = await db.saveBlueprint('Private', blueprint, other.id, false);

  const mine = '/api/auth/my-blueprints';
  const read = async (address: string, as?: string) => {
    const { status, body } = await ask(address, { as });
    assert.equal(status, 200, address);
    return { ids: body.data.map(({ id }: Listed) => id) as string[], more: body.more as boolean };
  };
  const all = async (address: string, as?: string) => {
    const pages = [];
    do pages.push(await read(`${address}?page=${pages.length}`, as)); while (pages.at(-1)!.more);
    return pages.map(({ ids }) => ids);
  };

  const pages = await all(mine, owner.token);
  assert.deepEqual(pages.map(({ length }) => length), [30, 30, 5]);
  assert.deepEqual(pages.flat().sort(), [...made].sort());
  assert.deepEqual((await all('/api/blueprint/list')).flat().sort(), [...everyones].sort());
  assert.deepEqual(await all(mine, other.token), [[theirs]]);

  // Websites from before do not ask for a page. What makes no sense is the first one, too.
  for (const query of ['', '?page=', '?page=-1', '?page=first', '?page=0.7', '?page[a]=2']) assert.deepEqual((await read(mine + query, owner.token)).ids, pages[0], query);
  assert.deepEqual(await read(`${mine}?page=1e99`, owner.token), { ids: [], more: false });

  // The pictures of a page belong to the same projects.
  for (const [page, ids] of pages.entries()) {
    const { body } = await ask(`/api/blueprint/covers?scope=mine&page=${page}`, { as: owner.token });
    assert.deepEqual(Object.keys(body.data).sort(), [...ids].sort(), `page ${page}`);
  }
  assert.deepEqual(Object.keys((await ask('/api/blueprint/covers?scope=public&page=1')).body.data).length, everyones.length - 30);
}));

test('the newest projects come first', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const { token, id: userId } = await person('Owner');
  const made: string[] = [];
  for (let number = 0; number < 4; number++) {
    made.unshift(await db.saveBlueprint(`Idea ${number}`, blueprint, userId, false));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual((await ask('/api/auth/my-blueprints', { as: token })).body.data.map(({ id }: Listed) => id), made);
}));

test('a project counts the people who open it, and not its owner', () => withServer(async ({ load, ask, person }) => {
  const db = load('lib/db.js');
  const owner = await person('Owner');
  const visitor = await person('Visitor');
  const id = await db.saveBlueprint('Recipes', blueprint, owner.id, true);
  const open = (as?: string) => ask(`/api/blueprint/${id}`, { as });
  /** Counting happens on the side. */
  const counted = async (views: number) => {
    for (let tries = 0; tries < 40; tries++) {
      if ((await open(owner.token)).body.data.views === views) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal((await open(owner.token)).body.data.views, views);
  };

  await open(owner.token);
  await counted(0);
  // A page asks more than once, and somebody may load it again.
  await Promise.all([open(), open(), open()]);
  await open();
  await counted(1);
  await open(visitor.token);
  await open(visitor.token);
  await counted(2);
  // Nobody else gets to see it now, so there is nothing to count.
  await ask(`/api/blueprint/${id}/visibility`, { method: 'PATCH', body: { is_public: false }, as: owner.token });
  const third = await person('Third');
  assert.equal((await open(third.token)).status, 404);
  await counted(2);
}));

test('a visit lasts half an hour, and is forgotten then', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const minutes = (count: number) => t.mock.timers.tick(count * 60_000);
  assert.equal(isNewVisit('p1', 'ada'), true);
  assert.equal(isNewVisit('p1', 'ada'), false);
  assert.equal(isNewVisit('p2', 'ada'), true);
  assert.equal(isNewVisit('p1', 'bob'), true);
  minutes(29);
  assert.equal(isNewVisit('p1', 'ada'), false);
  minutes(1);
  assert.equal(isNewVisit('p1', 'ada'), true);
});

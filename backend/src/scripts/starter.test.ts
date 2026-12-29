import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { planApp } from '../lib/codegen/appPlan';
import { compileWorkspace } from '../lib/codegen/compileProject';
import { starterFiles } from '../lib/codegen/foundation';
import { contrast, FORMAT_FILE, NEUTRAL_THEME } from '../lib/codegen/kit';
import { schemaSql } from '../lib/codegen/schemaSql';
import { planTables, rulesOf } from '../lib/codegen/tables';
import { LOOKS, themeFor } from '../lib/codegen/themes';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';
import { serverOf } from './appServer';

const read = (name: string) => JSON.parse(readFileSync(path.join(__dirname, `../../test/fixtures/${name}.json`), 'utf8'));
const blueprint = (name: string, architecture: Record<string, string> = {}) => {
  const saved = read(name);
  return coerceBlueprintInput({ ...saved, stack: undefined, architecture: { ...saved.architecture, ...architecture } });
};
const id = { name: 'id', type: 'UUID' };
const said = (files: Record<string, string>) => compileWorkspace(files).problems.map(({ path: file, line, message }) => `${file}:${line} ${message}`);

/** The rows of the example data, with every reference to another table checked. */
function examplesOf(files: Record<string, string>): Record<string, Record<string, any>[]> {
  const tables = JSON.parse(files['backend/examples.json']);
  for (const [table, rows] of Object.entries<Record<string, unknown>[]>(tables)) {
    assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, `${table}: every id once`);
    for (const row of rows) {
      for (const [column, value] of Object.entries(row)) {
        const [, one] = /^(?!client_)(\w+)_id$/.exec(column) ?? [];
        const target = one && tables[Object.keys(tables).find((name) => name.replace(/s$/, '') === (one === 'maker' || one === 'owner' ? 'user' : one)) ?? ''];
        if (target && value !== null) assert.ok(target.some((other: Record<string, unknown>) => other.id === value), `${table}.${column} is one of the rows`);
      }
    }
  }
  return tables;
}

test('each page of a new app shows what its name says', () => {
  const pages = (name: string) => planApp(blueprint(name)).screens.map((screen) => `${screen.route} ${screen.label}: ${screen.page.kind}${screen.page.table ? ` of ${screen.page.table.name}` : ''}${screen.auth ? ', signed in' : ''}`);
  assert.deepEqual(pages('shop'), [
    '/ Shop: list of products',
    '/products/:id Product Details: details of products',
    '/cart Cart: cart of orders',
    '/checkout Checkout: checkout of orders, signed in',
    '/orders Order History: list of orders, signed in',
    '/sign-in Sign In: entrance',
  ]);
  assert.deepEqual(pages('recipes'), [
    '/login Login: entrance',
    '/ Recipes: list of recipes',
    '/recipes/:id Recipe Details: details of recipes',
    '/recipes/new New Recipe: create of recipes, signed in',
    '/recipes/:id/edit Edit Recipe: edit of recipes, signed in',
    '/meal-plan Meal Plans: list of meal_plans, signed in',
    '/favorites Favorites: list of favorites, signed in',
  ]);
  assert.ok(!planApp(blueprint('shop')).endpoints.some(({ fn }) => fn === 'createProduct'), 'whoever can put a product into the cart cannot add one to the shop');
  const game = coerceBlueprintInput({ appName: 'Snake', schema: [{ table: 'scores', columns: [id, { name: 'player_name', type: 'TEXT' }, { name: 'score', type: 'INTEGER' }] }], screens: [{ name: 'Game Board', icon: '', components: 'Snake, food pellets' }, { name: 'High Scores', icon: '', components: 'Table' }] });
  assert.deepEqual(planApp(game).screens.map((screen) => screen.page.kind), ['planned', 'list']);
  assert.match(starterFiles(game)['frontend/src/pages/GameBoardPage.tsx'], /This page is still to be built[^]*Snake[^]*Food pellets/, 'it does not show something else instead');
});

test('a new app compiles with every technology, also when the plan is almost empty', () => {
  const stacks: Record<string, string>[] = [{ frontend: 'React + Vite' }, { frontend: 'Next.js', auth: 'Clerk' }, { frontend: 'Next.js', auth: 'NextAuth.js' }, { backend: 'Fastify', database: 'MongoDB' }];
  for (const stack of stacks) {
    for (const name of ['shop', 'recipes']) assert.deepEqual(said(starterFiles(blueprint(name, stack))), [], `${name} with ${Object.values(stack).join(' and ')}`);
  }
  const without = coerceBlueprintInput({ appName: 'Notes', schema: [{ table: 'notes', columns: [id, { name: 'title', type: 'TEXT' }] }, { table: 'users', columns: [id, { name: 'email', type: 'TEXT' }] }] });
  assert.deepEqual(planApp(without).screens.map(({ route, label }) => [route, label]), [['/notes', 'Notes']], 'a page for each table');
  assert.deepEqual(said(starterFiles(without)), []);
  assert.deepEqual(said(starterFiles(coerceBlueprintInput({ appName: 'Blank' }))), []);
});

test('example data fits the app and belongs together', () => {
  const { products, orders, order_items: items, reviews, users } = examplesOf(starterFiles(blueprint('shop')));
  assert.ok(products.length >= 6);
  assert.equal(new Set(products.map((product) => product.name)).size, products.length, 'no product twice');
  assert.ok(products.every((product) => product.price > 0 && ['kitchen', 'garden', 'paper'].includes(product.category)));
  assert.ok(reviews.every((review) => review.rating >= 1 && review.rating <= 5));
  assert.ok(orders.some((order) => order.user_id === 'me'), 'the person who tries the app has something to look at');
  for (const order of orders) {
    const total = items.filter((item) => item.order_id === order.id).reduce((sum, item) => sum + item.quantity * item.unit_price, 0);
    assert.equal(order.total_amount.toFixed(2), total.toFixed(2), 'an order costs what is in it');
  }
  assert.ok(users.every((user) => /@example\.com$/.test(user.email)), 'these addresses belong to nobody');
  assert.ok(users.every((user) => !('password_hash' in user)));

  const recipes = examplesOf(starterFiles(blueprint('recipes')));
  assert.ok(recipes.recipes.every((recipe) => ['easy', 'medium', 'hard'].includes(recipe.difficulty)));
  assert.ok(recipes.meal_plans.every((plan) => /^today([+-]\d+)?$/.test(plan.planned_for)), 'a plan is always about these days');
  assert.doesNotMatch(JSON.stringify(recipes), /_value_|sample|lorem|undefined|null,"id"/i);
});

test('people see public rows and their own, and choose from what they can see', async () => {
  const { ask } = serverOf(starterFiles(blueprint('recipes')));
  const recipe = { title: 'Soup', prep_minutes: 20, servings: 2, difficulty: 'easy' };
  const make = async (person: string, title: string, is_public: boolean) => (await ask('POST /api/recipes', person, { body: { ...recipe, title, is_public } })).body.id as string;
  const [open, hidden] = [await make('ada', 'Open soup', true), await make('ada', 'Secret soup', false)];
  const titles = async (person: string | null) => (await ask('GET /api/recipes', person)).body.map((row: { title: string }) => row.title).sort();
  assert.deepEqual([await titles(null), await titles('me'), await titles('ada')], [['Open soup'], ['Open soup'], ['Open soup', 'Secret soup']], 'what somebody just added does not vanish');
  assert.equal((await ask('GET /api/recipes/:id', 'me', { params: { id: hidden } })).status, 404);
  assert.equal((await ask('GET /api/recipes/:id', null, { params: { id: open } })).status, 200);

  const plan = (recipe_id: string) => ask('POST /api/meal-plans', 'me', { body: { recipe_id, planned_for: '2026-05-03', meal: 'dinner' } });
  assert.equal((await plan(open)).status, 201, 'a public recipe of somebody else can be planned');
  assert.equal((await plan(hidden)).status, 404);
  assert.equal((await plan('nothing')).status, 404);
});

test('an order gets its prices from the shop, not from the browser', async () => {
  const files = starterFiles(blueprint('shop'));
  const { ask, add } = serverOf(files);
  add('products', { id: 'cup', name: 'Cup', price: 12.5, stock_quantity: 3, category: 'kitchen', description: null, maker_id: 'ada', created_at: '2026-05-03T10:00:00.000Z' });
  const order = (body: unknown, person: string | null = 'me') => ask('POST /api/orders', person, { body });
  const { status, body } = await order({ items: [{ id: 'cup', quantity: 2, unit_price: 0.01 }], total_amount: 0.02, status: 'delivered' });
  assert.deepEqual([status, body.total_amount, body.status, body.user_id], [201, 25, 'pending', 'me']);
  for (const wrong of [{ items: [] }, { items: [{ id: 'cup', quantity: -1 }] }, {}]) assert.equal((await order(wrong)).status, 400, JSON.stringify(wrong));
  assert.equal((await order({ items: [{ id: 'none', quantity: 1 }] })).status, 404);
  assert.equal((await order({ items: [{ id: 'cup', quantity: 1 }] }, null)).status, 401);
  assert.deepEqual([(await ask('GET /api/orders', 'me')).body.length, (await ask('GET /api/orders', 'ada')).body.length], [1, 0]);
});

test('the page of a product shows what others say about it, but not who bought it', async () => {
  const { ask, add } = serverOf(starterFiles(blueprint('shop')));
  const created_at = '2026-05-03T10:00:00.000Z';
  add('products', { id: 'cup', name: 'Cup', price: 12.5, stock_quantity: 3, category: 'kitchen', description: null, maker_id: 'ada', created_at });
  add('orders', { id: 'order', user_id: 'ada', total_amount: 25, status: 'pending', created_at });
  add('order_items', { id: 'item', order_id: 'order', product_id: 'cup', quantity: 2, unit_price: 12.5 });
  add('reviews', { id: 'review', product_id: 'cup', user_id: 'ada', rating: 5, comment: 'Good', created_at });
  const { body: product } = await ask('GET /api/products/:id', 'me', { params: { id: 'cup' } });
  assert.deepEqual(product.reviews.map((review: { id: string }) => review.id), ['review']);
  assert.ok(!('order_items' in product));
});

test('whoever a task is assigned to does not own it', async () => {
  const text = { name: 'title', type: 'TEXT NOT NULL' };
  const people = 'UUID NOT NULL REFERENCES users(id)';
  const board = coerceBlueprintInput({
    appName: 'Board',
    schema: [
      { table: 'users', columns: [id, { name: 'email', type: 'TEXT' }] },
      { table: 'projects', columns: [id, { name: 'owner_id', type: people }, text] },
      { table: 'tasks', columns: [id, { name: 'project_id', type: 'UUID NOT NULL REFERENCES projects(id)' }, { name: 'assignee_id', type: 'UUID REFERENCES users(id)' }, text] },
      { table: 'tickets', columns: [id, { name: 'reviewer_id', type: 'UUID REFERENCES users(id)' }, { name: 'opened_by', type: people }, text] },
      { table: 'chores', columns: [id, { name: 'assignee_id', type: people }, text] },
    ],
    endpoints: ['projects', 'tasks', 'tickets', 'chores'].flatMap((name) => ['GET', 'POST'].map((method) => ({ method, path: `/api/${name}`, description: name, auth: true }))),
  });
  assert.deepEqual(Object.fromEntries(planTables(board).map(({ name, owner }) => [name, owner])), {
    users: 'id', projects: 'owner_id', tasks: undefined, tickets: 'opened_by', chores: 'assignee_id',
  }, 'a task belongs to whoever owns its project, and to the assignee only if nothing else says whose it is');

  const files = starterFiles(board);
  assert.deepEqual(said(files), []);
  const { ask, add } = serverOf(files);
  add('projects', { id: 'mine', owner_id: 'me', title: 'Move house' });
  add('projects', { id: 'hers', owner_id: 'ada', title: 'Surprise party' });
  add('tasks', { id: 'box', project_id: 'mine', assignee_id: 'ada', title: 'Buy boxes' });
  add('tasks', { id: 'cake', project_id: 'hers', assignee_id: null, title: 'Order the cake' });
  assert.deepEqual((await ask('GET /api/tasks', 'me')).body.map((task: { id: string }) => task.id), ['box']);
  assert.equal((await ask('POST /api/tasks', 'me', { body: { project_id: 'hers', title: 'Peek' } })).status, 404);
});

test('the first comment or category needs nothing above it', async () => {
  const text = { name: 'title', type: 'TEXT NOT NULL' };
  const endpoint = (method: string, path: string) => ({ method, path, description: path, auth: method !== 'GET' });
  const talk = coerceBlueprintInput({
    appName: 'Talk',
    schema: [
      { table: 'users', columns: [id, { name: 'email', type: 'TEXT' }] },
      { table: 'categories', columns: [id, { name: 'parent_category_id', type: 'UUID' }, text] },
      { table: 'topics', columns: [id, { name: 'user_id', type: 'UUID REFERENCES users(id)' }, text] },
      { table: 'comments', columns: [id, { name: 'topic_id', type: 'UUID REFERENCES topics(id)' }, { name: 'user_id', type: 'UUID REFERENCES users(id)' }, { name: 'parent_id', type: 'UUID REFERENCES comments(id)' }, text] },
    ],
    endpoints: [endpoint('GET', '/api/topics'), endpoint('GET', '/api/topics/:id/comments'), endpoint('POST', '/api/topics/:id/comments'),
      { ...endpoint('GET', '/api/categories'), auth: true }, endpoint('POST', '/api/categories'), endpoint('PUT', '/api/categories/:id')],
    screens: [{ name: 'Categories', components: 'All categories, add a category, edit a category' }],
  });
  const files = starterFiles(talk);
  assert.deepEqual(said(files), []);
  // A category is put under another one, but not under itself.
  assert.match(files['frontend/src/pages/CategoriesPage.tsx'], /label="Parent category"[^]*filter\(\(\{ id \}\) => id !== row\?\.id\)/);

  const { ask, add } = serverOf(files);
  assert.equal((await ask('POST /api/categories', 'me', { body: { title: 'Garden' } })).status, 201);
  add('topics', { id: 'topic', user_id: 'ada', title: 'Pruning' });
  add('comments', { id: 'hers', topic_id: 'topic', user_id: 'ada', parent_id: null, title: 'In spring' });
  const say = (body: object) => ask('POST /api/topics/:id/comments', 'me', { params: { id: 'topic' }, body });
  assert.equal((await say({ title: 'Thank you' })).status, 201);
  assert.equal((await say({ title: 'Not in autumn?', parent_id: 'hers' })).body.parent_id, 'hers');
  assert.equal((await say({ title: 'To nobody', parent_id: 'gone' })).status, 404);
});

test('people who see each other have a name, and an app for oneself does not ask for it', () => {
  const text = { name: 'title', type: 'TEXT NOT NULL' };
  const people = { table: 'users', columns: [id, { name: 'email', type: 'TEXT NOT NULL' }] };
  const mine = { name: 'user_id', type: 'UUID NOT NULL REFERENCES users(id)' };
  const get = (path: string, auth: boolean) => ({ method: 'GET', path, description: path, auth });
  const app = (schema: object[], endpoints: object[]) => coerceBlueprintInput({ appName: 'Club', schema, endpoints: [...endpoints, { method: 'POST', path: '/api/notes', description: 'Write a note', auth: true }] });
  const isNamed = (bp: ReturnType<typeof app>) => {
    const [columns] = planApp(bp).tables.map((table) => table.columns.map((column) => column.name));
    const files = starterFiles(bp);
    assert.deepEqual(said(files), []);
    const signUp = files['frontend/src/components/SignInForm.tsx'];
    assert.equal(/label="Name"/.test(signUp), columns.includes('name'), 'signing up asks for it');
    assert.equal(/^  name TEXT NOT NULL,?$/m.test(files['backend/schema.sql']), columns.includes('name'));
    return columns.includes('name');
  };
  const notes = { table: 'notes', columns: [id, mine, text] };
  assert.equal(isNamed(app([people, notes], [get('/api/notes', true), get('/api/users/me', true)])), false);
  assert.equal(isNamed(app([people, notes], [get('/api/notes', false)])), true, 'everyone sees who wrote a note');
  assert.equal(isNamed(app([people, notes], [get('/api/notes', true), get('/api/users', true)])), true);
  const tasks = { table: 'tasks', columns: [id, mine, { name: 'assignee_id', type: 'UUID REFERENCES users(id)' }, text] };
  assert.equal(isNamed(app([people, tasks], [get('/api/tasks', true)])), true, 'somebody else does it');
  const reviews = [{ table: 'films', columns: [id, text] }, { table: 'reviews', columns: [id, mine, { name: 'film_id', type: 'UUID NOT NULL REFERENCES films(id)' }, text] }];
  assert.equal(isNamed(app([people, ...reviews], [get('/api/films/:id', false)])), true, 'a film shows its reviews');
  const staff = { table: 'staff', columns: [id, mine, { name: 'full_name', type: 'TEXT NOT NULL' }] };
  assert.equal(isNamed(app([people, staff], [get('/api/staff', false)])), false, 'staff have names of their own');
  const secret = coerceBlueprintInput({ appName: 'Hush', description: 'Share stories anonymously.', schema: [people, notes], endpoints: [get('/api/notes', false)] });
  assert.equal(isNamed(secret), false, 'an app that promises to keep names out');
  assert.equal(isNamed(coerceBlueprintInput({ appName: 'Club', description: 'Anonymous users can read.', schema: [people, notes], endpoints: [get('/api/notes', false), { method: 'POST', path: '/api/notes', auth: true }] })), true);
  // Not a second one where they have one already.
  const known = { ...people, columns: [...people.columns, { name: 'nickname', type: 'TEXT' }] };
  assert.ok(!planApp(app([known, notes], [get('/api/notes', false)])).tables[0].columns.some((column) => column.name === 'name'));
});

test('rows that others see say who they are from', () => {
  const text = (name: string) => ({ name, type: 'TEXT NOT NULL' });
  const by = (name: string) => ({ name, type: 'UUID NOT NULL REFERENCES users(id)' });
  const files = starterFiles(coerceBlueprintInput({
    appName: 'Table', stack: { framework: 'express', db: 'postgres', auth: 'jwt' },
    schema: [
      { table: 'users', columns: [id, text('email'), text('first_name'), { name: 'last_name', type: 'TEXT' }] },
      { table: 'recipes', columns: [id, by('user_id'), text('title')] },
      { table: 'dinners', columns: [id, by('host_id'), text('name')] },
      { table: 'comments', columns: [id, by('author_id'), { name: 'recipe_id', type: 'UUID NOT NULL REFERENCES recipes(id)' }, text('body')] },
      { table: 'notes', columns: [id, by('user_id'), text('body')] },
    ],
    endpoints: [
      { method: 'GET', path: '/api/recipes', auth: false }, { method: 'GET', path: '/api/recipes/:id', auth: false }, { method: 'POST', path: '/api/recipes', auth: true },
      { method: 'GET', path: '/api/dinners', auth: false }, { method: 'POST', path: '/api/recipes/:id/comments', auth: true },
      { method: 'GET', path: '/api/notes', auth: true }, { method: 'POST', path: '/api/notes', auth: true },
    ],
    screens: [{ name: 'Recipes', path: '/recipes' }, { name: 'Recipe details', path: '/recipes/:id' }, { name: 'Dinners', path: '/dinners' }, { name: 'My notes', path: '/notes' }],
  }));
  assert.deepEqual(said(files), []);
  const page = (name: string) => files[Object.keys(files).find((file) => file.endsWith(`/pages/${name}Page.tsx`))!];
  assert.match(files['frontend/src/lib/types.ts'], /interface Comment\w* \{[^}]*author_name\?: string/);
  assert.match(files['backend/src/services/recipes.ts'], /\[people\[index\]\?\.first_name, people\[index\]\?\.last_name\]\.filter\(Boolean\)\.join\(' '\)/);
  assert.match(files['backend/src/services/recipes.ts'], /comments: await named\w+\(await tables\.comments\.list\(/);
  assert.match(page('Recipes'), /`By \$\{recipe\.user_name\}`/);
  assert.match(page('RecipeDetails'), /title=\{comment\.author_name \?\? 'Comment'\}[^]*?\{comment\.body\}/, 'a comment is known by who wrote it');
  assert.match(page('Dinners'), /`Host: \$\{dinner\.host_name\}`/);
  // Everyone knows whose their own notes are.
  assert.doesNotMatch(files['backend/src/services/notes.ts'] + page('MyNotes'), /user_name|named/);
  assert.doesNotMatch(files['backend/src/services/recipes.ts'], /email/);
});

test('people write down visits, and the app counts views', () => {
  const clinic = coerceBlueprintInput({
    appName: 'Clinic',
    schema: [
      { table: 'visits', columns: [id, { name: 'patient_name', type: 'TEXT NOT NULL' }, { name: 'visited_at', type: 'TIMESTAMPTZ NOT NULL' }] },
      { table: 'page_views', columns: [id, { name: 'page', type: 'TEXT NOT NULL' }, { name: 'viewed_at', type: 'TIMESTAMPTZ NOT NULL' }] },
    ],
    endpoints: ['visits', 'page-views'].flatMap((name) => ['GET', 'POST', 'PUT'].map((method) => ({ method, path: `/api/${name}${method === 'PUT' ? '/:id' : ''}`, description: name, auth: false }))),
    screens: ['Visits', 'Page Views'].map((name) => ({ name, components: 'List' })),
  });
  const files = starterFiles(clinic);
  assert.deepEqual(said(files), []);
  assert.match(files['frontend/src/pages/VisitsPage.tsx'], /updateVisit\(row\.id[^]*Add visit/);
  assert.doesNotMatch(files['frontend/src/pages/PageViewsPage.tsx'], /Add page view|updatePageView|createPageView/);
});

test('every field of a form is its own', () => {
  const name = { name: 'name', type: 'TEXT NOT NULL' };
  const visits = coerceBlueprintInput({
    appName: 'Visits',
    schema: [{ table: 'rooms', columns: [id, name] }, { table: 'doctors', columns: [id, name] }, { table: 'visits', columns: [id, { name: 'user_id', type: 'UUID NOT NULL' }, { name: 'room_id', type: 'UUID NOT NULL REFERENCES rooms(id)' }, { name: 'doctor_id', type: 'UUID NOT NULL REFERENCES doctors(id)' }, { name: 'starts_at', type: 'TIMESTAMPTZ NOT NULL' }] }],
    endpoints: ['GET', 'POST', 'PUT'].map((method) => ({ method, path: `/api/visits${method === 'PUT' ? '/:id' : ''}`, description: 'Visits', auth: true })),
    screens: [{ name: 'Visits', icon: '', components: 'List, form' }],
  });
  const files = starterFiles(visits);
  const keys = [...files['frontend/src/pages/VisitsPage.tsx'].matchAll(/<Select [^\n]*key=\{(`[^`]*`)\}/g)].map(([, code]) => code);
  assert.equal(keys.length, 2, 'a list that is loaded later sets its field anew');
  assert.notEqual(keys[0], keys[1]);
  assert.deepEqual(said(files), []);
});

test('rules count wherever the plan writes them', () => {
  assert.deepEqual(rulesOf({ name: 'price', type: 'DECIMAL(10, 2) NOT NULL DEFAULT 0' }), { type: 'DECIMAL(10, 2)', rules: 'NOT NULL DEFAULT 0' });
  assert.deepEqual(rulesOf({ name: 'price', type: 'numeric', note: 'not null' }), { type: 'numeric', rules: 'not null' });
  const [table] = planTables(coerceBlueprintInput({ appName: 'A', schema: [{ table: 'products', columns: [id, { name: 'name', type: 'TEXT NOT NULL' }, { name: 'text', type: 'TEXT' }, { name: 'stock', type: "INTEGER NOT NULL DEFAULT 5" }] }] }));
  assert.deepEqual(table.columns.map(({ name, type, nullable, fallback }) => [name, type, nullable, fallback]), [
    ['id', 'string', false, undefined], ['name', 'string', false, undefined], ['text', 'string', true, undefined], ['stock', 'number', false, '5'],
  ]);
});

test('the SQL of a plan is kept if it has every table, and made anew if it lacks one', () => {
  const schema = [{ table: 'books', columns: [id, { name: 'title', type: 'TEXT NOT NULL' }] }, { table: 'loans', columns: [id, { name: 'returned_at', type: 'DATE' }] }];
  const own = 'CREATE TABLE books (\n  id UUID PRIMARY KEY,\n  -- as printed on it\n  "title" TEXT NOT NULL CHECK (length(title) > 0)\n);\nCREATE TABLE IF NOT EXISTS public.loans (id UUID PRIMARY KEY, returned_at DATE);\nCREATE INDEX by_title ON books(title);';
  const plan = (sql: string) => coerceBlueprintInput({ appName: 'Library', schema, code: { frontend: '', backend: '', sql } });
  const kept = plan(own).code.sql;
  assert.equal(kept.replace(/\n+/g, '\n').trim(), own);
  assert.equal(plan(kept).code.sql, kept, 'the same when it is read again');
  for (const lacks of ['', own.replace(/CREATE TABLE IF[^]*?;\n/, ''), own.replace(', returned_at DATE', '')]) {
    const { sql } = plan(lacks).code;
    assert.match(sql, /CREATE TABLE IF NOT EXISTS books \([^]*title TEXT NOT NULL[^]*CREATE TABLE IF NOT EXISTS loans \([^]*returned_at DATE/, lacks);
    assert.equal(starterFiles(plan(lacks))['backend/schema.sql'], sql);
    assert.equal(plan(sql).code.sql, sql, 'the same when it is read again');
  }
});

test('the database file creates tables before anything points to them', () => {
  const sql = schemaSql(blueprint('shop'));
  assert.equal(starterFiles(blueprint('shop'))['backend/schema.sql'], sql);
  const made: string[] = [];
  for (const [statement, name] of sql.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \([^]*?\n\);/g)) {
    made.push(name);
    for (const [, target] of statement.matchAll(/REFERENCES (\w+)\(/g)) assert.ok(made.includes(target), `${name} points to ${target}`);
  }
  assert.deepEqual([...made].sort(), ['order_items', 'orders', 'products', 'reviews', 'users']);
  assert.match(sql, /\nALTER TABLE products ADD FOREIGN KEY \(maker_id\) REFERENCES users\(id\);\n/, 'users and products point to each other');
  assert.match(sql, /quantity INTEGER NOT NULL DEFAULT 1 CHECK \(quantity > 0\)/);
  assert.match(sql, /status VARCHAR\(20\) NOT NULL DEFAULT 'pending' CHECK \(status IN \('pending','shipped','delivered'\)\)/);
  const odd = schemaSql(coerceBlueprintInput({ appName: 'A', schema: [{ table: 'order', columns: [{ name: 'user', type: 'string' }, { name: 'made_at', type: 'datetime', note: "default now()" }] }] }));
  assert.match(odd, /CREATE TABLE IF NOT EXISTS "order" \(\n  id UUID PRIMARY KEY DEFAULT gen_random_uuid\(\),\n  "user" TEXT,\n  made_at TIMESTAMPTZ DEFAULT now\(\)\n\);/);
});

test('an app gets a look that fits it, and its text can always be read', () => {
  const look = (appName: string, description: string) => themeFor({ appName, description, screens: [], schema: [] }).accent;
  const looks = [look('Slither', 'A snake game'), look('Chairtime', 'Book appointments at a salon'), look('Stylo', 'An online shop for fashion'), look('Pantry', 'Family recipes'), look('Ledger', 'Track your expenses')];
  assert.equal(new Set(looks).size, looks.length);
  assert.equal(look('Plain', 'Something'), NEUTRAL_THEME.accent);
  for (const accent of ['Pantry', 'Spoonful', 'Supper Club', 'Leftovers', 'Lunchbox', 'Table for Two'].map((name) => look(name, 'Family recipes'))) {
    assert.ok(LOOKS.some(({ value }) => value.accents.includes(accent) && value.accents.includes(look('Pantry', 'Family recipes'))));
  }
  assert.ok(new Set(['Pantry', 'Spoonful', 'Supper Club', 'Leftovers', 'Lunchbox', 'Table for Two'].map((name) => look(name, 'Family recipes'))).size > 1, 'two apps on the same subject can differ');
  for (const theme of LOOKS.flatMap(({ value: { accents, ...value } }) => accents.map((accent) => ({ ...NEUTRAL_THEME, ...value, accent })))) {
    for (const [text, ground] of [['ink', 'canvas'], ['ink', 'surface'], ['muted', 'canvas'], ['muted', 'surface'], ['accent', 'canvas'], ['accent', 'surface'], ['on-accent', 'accent']] as const) {
      assert.ok(contrast(theme[text], theme[ground]) >= 4.5, `${theme.accent}: ${text} on ${ground} is ${contrast(theme[text], theme[ground]).toFixed(2)}`);
    }
  }
});

test('a month is not a day, a share has its sign, and only the field says what the number means', () => {
  const files = starterFiles(coerceBlueprintInput({
    appName: 'Plan',
    schema: [{ table: 'goals', columns: [id, { name: 'name', type: 'TEXT' }, { name: 'month', type: 'DATE' }, { name: 'due_date', type: 'DATE' },
      { name: 'progress_percent', type: 'INTEGER' }, { name: 'success_rate', type: 'DECIMAL', note: 'nullable' }, { name: 'hourly_rate', type: 'DECIMAL' }] }],
    endpoints: [{ method: 'GET', path: '/api/goals', description: 'List', auth: false }, { method: 'POST', path: '/api/goals', description: 'Create', auth: false }],
    screens: [{ name: 'Goals', icon: '', components: 'Table of goals with all columns, add goal form' }],
  }));
  assert.deepEqual(said(files), []);
  const page = Object.entries(files).filter(([file]) => /src\/pages\//.test(file)).map(([, code]) => code).join('\n');
  for (const shown of ['formatMonth(goal.month)', 'formatDate(goal.due_date)', '${formatNumber(goal.progress_percent)}%', '${formatNumber(goal.success_rate)}%']) assert.ok(page.includes(shown), shown);
  assert.doesNotMatch(page, /hourly_rate\)\}%|formatDate\(goal\.month/);
  const labels = [...page.matchAll(/<Input label="([^"]+)" name="(\w+)"/g)].map(([, label, name]) => `${name}: ${label}`);
  assert.deepEqual(labels.filter((label) => /percent|rate/.test(label)), ['progress_percent: Progress (%)', 'success_rate: Success rate (%)', 'hourly_rate: Hourly rate']);
  assert.doesNotMatch(page, /<th[^>]*>[^<]*%/, 'the sign stands at the values');
});

test('periods and addresses read well', () => {
  const app = { exports: {} as Record<'formatPeriod' | 'formatDateTime' | 'formatMonth' | 'toSlug', (...values: (string | null)[]) => string> };
  new Function('exports', ts.transpileModule(FORMAT_FILE, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText)(app.exports);
  const { formatPeriod, formatDateTime, formatMonth, toSlug } = app.exports;
  const [start, end] = ['2026-05-03T10:00:00.000Z', '2026-05-03T11:30:00.000Z'];
  assert.ok(formatPeriod(start, end).startsWith(formatDateTime(start)));
  assert.equal((formatPeriod(start, end).match(/2026/g) ?? []).length, 1, 'the same day is not said twice');
  assert.equal(formatPeriod(start, null), formatDateTime(start));
  assert.equal(formatPeriod(null, null), '');
  assert.equal(formatMonth('2026-05-01'), formatMonth('2026-05-31'));
  assert.match(formatMonth('2026-05-01'), /May.*2026|2026.*May|5.*2026/);
  assert.deepEqual(['Crème brûlée, twice!', '  A  B  '].map((text) => toSlug(text)), ['creme-brulee-twice', 'a-b']);
});

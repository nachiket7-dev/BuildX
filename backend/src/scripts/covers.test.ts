import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { coverOf, picturesOf } from '../lib/codegen/cover';
import { starterFiles } from '../lib/codegen/foundation';
import { NEUTRAL_THEME } from '../lib/codegen/kit';
import { themeFor } from '../lib/codegen/themes';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';

const blueprint = (name: string) => coerceBlueprintInput({ ...JSON.parse(readFileSync(path.join(__dirname, `../../test/fixtures/${name}.json`), 'utf8')), stack: undefined });
const id = { name: 'id', type: 'UUID' };

test('the picture of an app shows its real start page', () => {
  const shop = coverOf(blueprint('shop'));
  assert.equal(shop.kind, 'tiles');
  assert.equal(shop.entryAction, 'Add to cart');
  assert.equal(shop.action, undefined, 'whoever buys here cannot add a product');
  assert.equal(shop.lists.length, 1);
  assert.equal(shop.lists[0].entries.length, 6);
  for (const { name, note } of shop.lists[0].entries) {
    assert.ok(name.length > 2);
    assert.match(note ?? '', /^\d+\.\d\d$/, 'a product has its price');
  }

  // The same words as in the code of the app.
  for (const name of ['shop', 'recipes', 'plants']) {
    const bp = blueprint(name);
    const cover = coverOf(bp);
    const code = Object.entries(starterFiles(bp)).filter(([file]) => file.startsWith('frontend/src/')).map(([, text]) => text).join('\n');
    const says = (text: string) => assert.ok(code.includes(text.replace(/&/g, '&amp;')) || code.includes(text), `${name} says "${text}" nowhere`);
    says(cover.title);
    cover.menu.forEach(says);
    if (cover.action) says(cover.action);
    assert.equal(cover.colours.accent, themeFor(bp).accent);
  }
});

test('an overview brings its main lists together', () => {
  const overview = coverOf(coerceBlueprintInput({
    appName: 'Workbench', description: 'Everything about our customers',
    schema: [
      { table: 'clients', columns: [id, { name: 'name', type: 'VARCHAR(120)' }, { name: 'email', type: 'VARCHAR(255)' }] },
      { table: 'visits', columns: [id, { name: 'client_id', type: 'UUID REFERENCES clients(id)' }, { name: 'status', type: 'VARCHAR(20)', note: "'planned', 'done'" }] },
    ],
    endpoints: [
      { method: 'GET', path: '/api/clients', desc: 'All clients', auth: false }, { method: 'POST', path: '/api/clients', desc: 'Add a client', auth: false },
      { method: 'GET', path: '/api/visits', desc: 'All visits', auth: false },
    ],
    screens: [{ name: 'Dashboard', icon: '', components: 'Clients, visits, summary' }, { name: 'Clients', icon: '', components: 'Table of clients' }, { name: 'Visits', icon: '', components: 'Table of visits' }],
  }));
  assert.equal(overview.kind, 'overview');
  assert.deepEqual(overview.figures?.map(({ label }) => label), ['Clients', 'Visits']);
  assert.ok(overview.figures!.every(({ count }) => count > 0));
  assert.deepEqual(overview.lists.map(({ title, entries }) => [title, entries.length]), [['Clients', 3], ['Visits', 3]]);
  const [clients, visits] = overview.lists.map(({ entries }) => entries);
  assert.ok(clients.every(({ note }) => !note?.includes('@')), 'an address says nothing at a glance');
  assert.ok(visits.every(({ name }) => clients.some((client) => client.name === name)), 'a visit goes by the name of its client');
});

test('every screen of a project has its own picture', () => {
  for (const name of ['blueprint', 'plants', 'recipes', 'shop', 'untidy']) {
    const bp = blueprint(name);
    const { start, screens } = picturesOf(bp);
    assert.deepEqual(start, coverOf(bp), 'a project looks the same in the gallery and on its page');
    assert.deepEqual(screens.map((screen) => screen.name), bp.screens.map((screen) => screen.name));
    // The same words as in the app, which has the names of its examples too.
    const code = Object.values(starterFiles(bp)).join('\n');
    for (const { name: screen, cover } of name === 'untidy' ? [] : screens) {
      for (const text of [cover.title, cover.action, cover.menu[cover.current ?? -1], ...(cover.kind === 'fields' || cover.kind === 'entrance' ? cover.lists[0].entries.map((entry) => entry.name) : [])]) {
        assert.ok(!text || code.includes(text), `${name}, ${screen}: "${text}" is nowhere in the app`);
      }
      assert.ok(cover.lists.every(({ entries }) => entries.length > 0), `${name}, ${screen}: an empty list`);
    }
  }

  const { screens } = picturesOf(blueprint('shop'));
  assert.deepEqual(screens.map(({ name, cover }) => [name, cover.kind, cover.current]), [
    ['Shop', 'tiles', 0], ['Product Details', 'facts', undefined], ['Cart', 'cart', 1],
    ['Checkout', 'cart', undefined], ['Order History', 'rows', 2], ['Sign In', 'entrance', undefined],
  ]);
  const [shop, product, cart, checkout, , entrance] = screens.map(({ cover }) => cover);
  assert.equal(product.title, shop.lists[0].entries[0].name, 'a page about one thing has its name');
  assert.ok(product.lists[0].entries.every(({ note }) => note && note !== product.title), 'the name is not repeated below');
  const costs = cart.lists[0].entries.map(({ note }) => Number(note));
  assert.equal(cart.total, costs.reduce((sum, cost) => sum + cost, 0).toFixed(2));
  assert.deepEqual([cart.action, checkout.action, checkout.total], ['Go to checkout', 'Place order', cart.total]);
  assert.match(checkout.lists[0].entries[0].name, /^1 × /);
  assert.deepEqual(entrance.lists, [{ entries: [{ name: 'Email' }, { name: 'Password' }] }]);
});

test('the picture of one thing shows what belongs to it', () => {
  const recipe = picturesOf(blueprint('recipes')).screens.find(({ name }) => name === 'Recipe Details')!.cover;
  assert.deepEqual(recipe.lists.map(({ title }) => title), [undefined, 'Ingredients']);
  assert.ok(recipe.lists[1].entries.every(({ name }) => name !== recipe.title), 'an ingredient does not go by the name of its recipe');

  const { screens } = picturesOf(coerceBlueprintInput({
    appName: 'Links', schema: [{ table: 'users', columns: [id, { name: 'name', type: 'TEXT' }, { name: 'email', type: 'TEXT' }] }],
    endpoints: [{ method: 'POST', path: '/api/auth/signup', desc: 'Create an account', auth: false }, { method: 'POST', path: '/api/auth/login', desc: 'Sign in', auth: false }],
    screens: [{ name: 'Register', icon: '', components: 'Name, email and password form' }, { name: 'Link details', icon: '', components: 'Short address, number of clicks' }],
  }));
  assert.deepEqual([screens[0].cover.title, screens[0].cover.lists[0].entries.map(({ name }) => name)], ['Create your account', ['Name', 'Email', 'Password']]);
  assert.deepEqual([screens[1].cover.kind, screens[1].cover.lists[0].entries.map(({ name }) => name)], ['parts', ['Short address', 'Number of clicks']], 'nothing is made up about what the plan does not know');
});

test('a page that nobody has written yet shows what is planned for it', () => {
  const game = coverOf(coerceBlueprintInput({ appName: 'Slither', description: 'A snake game', schema: [], endpoints: [], screens: [{ name: 'Game board', icon: '', components: 'Snake, food pellets (red, green), score' }] }));
  assert.equal(game.kind, 'parts');
  assert.deepEqual(game.lists, [{ entries: [{ name: 'Snake' }, { name: 'Food pellets (red, green)' }, { name: 'Score' }] }]);
});

test('the picture of an app that was built has the colours of its own stylesheet', () => {
  const css = ':root {\n  --canvas: 12 12 20;\n  --surface: 24 24 36;\n  --ink: 245 245 250;\n  --accent: 255 170 60;\n  --on-accent: 20 12 0;\n  --radius-card: 0;\n  --font-display: Georgia, serif;\n}';
  const { colours, heading } = coverOf(blueprint('shop'), css);
  assert.equal(colours.canvas, '12 12 20');
  assert.equal(colours.accent, '255 170 60');
  assert.equal(heading, 'serif');
  assert.equal(coverOf(blueprint('shop'), '@tailwind base;').colours.accent, themeFor(blueprint('shop')).accent, 'code from before has no such values');
});

test('nothing in a plan can break its picture', () => {
  const long = 'A very long name that somebody gave to a page without thinking of others';
  const odd = coverOf(coerceBlueprintInput({ appName: long, screens: [{ name: long, icon: '', components: '' }] }));
  assert.ok(odd.title.length <= 40 && odd.title.endsWith('…'));
  assert.equal(odd.colours.canvas, NEUTRAL_THEME.canvas);
  for (const plan of [{}, { appName: '', screens: null, schema: null }, { appName: 'A', screens: [{}], schema: [{ table: '' }] }]) {
    const cover = coverOf(coerceBlueprintInput(plan));
    assert.ok(Array.isArray(cover.lists) && Array.isArray(cover.menu));
  }
});

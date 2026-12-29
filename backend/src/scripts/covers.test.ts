import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { coverOf } from '../lib/codegen/cover';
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

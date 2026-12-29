import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { planApp } from '../lib/codegen/appPlan';
import { buildContract } from '../lib/codegen/contract';
import { choiceColumns, exampleOfExamples, readExamples, valuesInUse } from '../lib/codegen/examples';
import { coerceBlueprintInput } from '../lib/normalizeBlueprint';

const blueprint = coerceBlueprintInput(JSON.parse(readFileSync(path.join(__dirname, '../../test/fixtures/plants.json'), 'utf8')));
blueprint.schema.find(({ table }) => table === 'plants')!.columns.push({ name: 'photo_url', type: 'TEXT' });
const plan = planApp(blueprint);
const read = (rows: unknown) => JSON.parse(readExamples(JSON.stringify(rows), plan) ?? 'null');
const basil = { id: 'plant-1', user_id: 'me', name: 'Basil', room: 'Kitchen', light: 'bright', water_every_days: 2 };

test('example rows keep their dates relative and have no invented addresses', () => {
  const rows = [
    { ...basil, last_watered_on: 'today-3', created_at: 'now-5h', photo_url: '🌿' },
    { ...basil, id: 'plant-2', last_watered_on: 'now-48h', created_at: 'today - 7', photo_url: 'https://example.com/basil.jpg' },
    { ...basil, id: 3, last_watered_on: '2026-05-03T10:00:00Z', created_at: '2026-05-03', photo_url: null, species: null },
  ];
  assert.deepEqual(read({ plants: rows }).plants, [
    { ...rows[0], photo_url: 'picture:🌿' },
    { ...rows[1], last_watered_on: 'today-2', created_at: 'now-168h', photo_url: 'picture:🖼️' },
    { ...basil, id: '3', last_watered_on: '2026-05-03', created_at: '2026-05-03T00:00:00.000Z' },
  ]);
});

test('example rows that do not fit are left out, and so are the ones that point to them', () => {
  const { room: _room, ...homeless } = basil;
  const event = { id: 'event-1', plant_id: 'plant-1', kind: 'water', happened_on: 'today' };
  const result = read({
    users: [{ id: 'me', email: 'alex@example.com', display_name: 'Alex', password_hash: 'secret' }],
    plants: [
      basil, { ...basil, name: 'The same id' }, { ...homeless, id: 'plant-2' }, { ...basil, id: 'plant-3', light: 'dim' },
      { ...basil, id: 'plant-4', water_every_days: 'often' }, { ...basil, id: 'plant-5', user_id: 'nobody' }, null, 'text',
    ],
    care_events: [event, ...['plant-3', 'plant-5', 'plant-9'].map((plant_id, index) => ({ ...event, id: `event-${index + 2}`, plant_id }))],
    invented_table: [{ id: 'x' }],
  });
  assert.deepEqual(result, {
    users: [{ id: 'me', email: 'alex@example.com', display_name: 'Alex' }],
    plants: [basil],
    care_events: [{ ...event, happened_on: 'today+0' }],
  });
  // Without a row for the person themselves, they can still own things, and do so when nothing is said.
  const { user_id: _owner, ...ownerless } = basil;
  assert.deepEqual(read({ plants: [basil, { ...ownerless, id: 'plant-2' }] }), { plants: [basil, { ...basil, id: 'plant-2' }] });
});

test('example rows are found under the name of their type, too', () => {
  const event = { id: 'event-1', plant_id: 'plant-1', kind: 'water', happened_on: 'today' };
  assert.deepEqual(Object.keys(read({ Plant: [basil], CareEvent: [event] })), ['plants', 'care_events']);
  assert.deepEqual(Object.keys(read({ plant: [basil], care_event: [event] })), ['plants', 'care_events']);
  assert.equal(read({ plant: [{ ...basil, id: 'other' }], plants: [basil] }).plants[0].id, 'plant-1', 'the table itself comes first');
});

test('whoever owns the example rows is the person who looks at the preview', () => {
  const other = (id: string) => ({ id, email: `${id}@example.com`, display_name: id });
  const rows = [{ ...basil, user_id: 'user-2' }, { ...basil, id: 'plant-2', user_id: 'user-1' }, { ...basil, id: 'plant-3', user_id: 'user-2' }];
  const mine = [{ ...basil }, { ...basil, id: 'plant-2', user_id: 'user-1' }, { ...basil, id: 'plant-3' }];
  assert.deepEqual(read({ users: ['user-1', 'user-2'].map(other), plants: rows }), { users: [other('user-1'), { ...other('user-2'), id: 'me' }], plants: mine });
  assert.deepEqual(read({ users: ['user-1', 'user-2', 'me'].map(other), plants: rows }), { users: ['user-1', 'me'].map(other), plants: mine }, 'they have a row already');
  assert.equal(exampleOfExamples(plan), '{ "users": [{ "id": "me", ... }], "plants": [{ "id": "plant-1", "user_id": "me", ... }], ... }');
});

test('choices that only the example rows show are known to the pages and the server', () => {
  const schema = [
    { table: 'goals', columns: [{ name: 'metric', type: 'TEXT' }, { name: 'unit', type: 'TEXT' }, { name: 'season', type: 'TEXT' }, { name: 'slug', type: 'TEXT' }, { name: 'status', type: 'TEXT', note: "CHECK (status IN ('open','reached'))" }] },
    { table: 'steps', columns: [{ name: 'tags', type: 'TEXT[]' }, { name: 'effort', type: 'TEXT' }, { name: 'title', type: 'TEXT' }] },
    { table: 'reports', columns: [{ name: 'effort', type: 'INTEGER' }] },
  ];
  const app = planApp(coerceBlueprintInput({ ...blueprint, schema, endpoints: [] }));
  const rows = JSON.stringify({
    goals: [
      { metric: 'distance_km', unit: 'kilometres', season: '2026', slug: 'far_away', status: 'open' },
      { metric: 'elevation_gain_m', unit: 'metres', season: '2026', slug: 'high_up', status: 'open' },
    ],
    steps: [{ tags: ['early', 'Alone'], effort: 'moderate', title: 'Start' }, { tags: ['early'], effort: 'hard', title: 'Go on' }],
  });
  assert.deepEqual(valuesInUse(rows, app), [
    'goals.metric: distance_km, elevation_gain_m', 'goals.unit: kilometres, metres', 'goals.season: 2026', 'steps.tags: early, Alone', 'steps.effort: moderate, hard',
  ]);
  assert.deepEqual(choiceColumns(rows, app, buildContract(app)), ['status', 'metric'], 'effort is a number in reports');
  assert.deepEqual([valuesInUse(undefined, app), choiceColumns(undefined, app, buildContract(app))], [[], ['status']]);
});

test('answers without usable example rows leave them out', () => {
  for (const json of [null, '', '{ "plants": [', 'null', '[]', '{}', '{ "plants": "none" }', '{ "plants": [{ "id": "plant-1" }] }']) {
    assert.equal(readExamples(json, plan), null, String(json));
  }
});

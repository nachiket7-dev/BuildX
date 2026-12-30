import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';

/**
 * Ownership & visibility isolation suite:
 * - Verifies a user cannot read, modify, delete, fork, or toggle visibility of another user's private blueprint.
 * - Verifies anonymous requests only see public blueprints (and only public-safe files).
 * - Verifies hardened ownership checks on /api/auth/chat/:id and /api/blueprint/export-github,
 *   while /api/blueprint/export without ?id= remains optionalAuth for unsaved client-side ZIP exports.
 */
test('Ownership suite enforces private blueprint isolation and public read-only guarantees across all routes', async () => {
  const root = path.resolve(__dirname, '../../..');
  const distDir = path.resolve(__dirname, '..');
  const prevNodePath = process.env.NODE_PATH;
  process.env.NODE_PATH = ['backend/node_modules', 'node_modules'].map((folder) => path.join(root, folder)).join(path.delimiter);
  (Module as any)._initPaths();

  const savedEnv = { ...process.env };
  for (const key of Object.keys(process.env)) {
    if (/API_KEY|DATABASE_URL|JWT_SECRET|AGENT_QUEUE_ENABLED|FRONTEND_URL|ALLOWED_ORIGINS/.test(key)) {
      delete process.env[key];
    }
  }

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-ownership-'));
  Object.assign(process.env, {
    JWT_SECRET: 'ownership-suite-test-secret-0123456789',
    ALLOW_DB_FALLBACK: 'true',
    NODE_ENV: 'test',
    AGENT_RUN_DIRECTORY: path.join(temp, 'runs'),
    GEMINI_API_KEY: 'stub-gem-key',
  });
  fs.cpSync(distDir, path.join(temp, 'backend/dist'), { recursive: true });
  const load = (rel: string) => require(path.join(temp, 'backend/dist', rel));

  const db = load('lib/db.js');
  const app = load('app.js').default;
  const server = app.listen(0, '127.0.0.1');

  const req = async (route: string, method = 'GET', body?: unknown, token?: string) => {
    const addr = server.address() as { port: number };
    return fetch(`http://127.0.0.1:${addr.port}${route}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const ownerSignup = await req('/api/auth/signup', 'POST', {
      name: 'Owner User',
      email: 'owner-suite@example.com',
      password: 'Password123!',
    });
    assert.equal(ownerSignup.status, 201);
    const { token: ownerToken, user: owner } = await ownerSignup.json() as { token: string; user: { id: string } };

    const otherSignup = await req('/api/auth/signup', 'POST', {
      name: 'Other User',
      email: 'other-suite@example.com',
      password: 'Password123!',
    });
    assert.equal(otherSignup.status, 201);
    const { token: otherToken } = await otherSignup.json() as { token: string; user: { id: string } };

    const fixture = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
    const privateId = await db.saveBlueprint('Private SaaS app', { ...fixture, appName: 'PrivateApp' }, owner.id, false);
    const publicId = await db.saveBlueprint('Public gallery app', { ...fixture, appName: 'PublicApp' }, owner.id, true);

    await db.saveBlueprintFile(privateId, 'frontend/src/App.tsx', 'export default function Private() { return null; }', 'typescript');
    await db.saveBlueprintFile(privateId, 'backend/.env', 'SECRET=private_secret', 'env');
    await db.saveBlueprintFile(publicId, 'frontend/src/App.tsx', 'export default function Public() { return null; }', 'typescript');
    await db.saveBlueprintFile(publicId, 'backend/.env', 'SECRET=public_server_secret', 'env');
    await db.saveBlueprintFile(publicId, 'backend/src/secret.ts', 'export const k = "hidden";', 'typescript');

    // Create a version snapshot on both blueprints
    await db.updateBlueprintJson(privateId, owner.id, { ...fixture, appName: 'PrivateAppV2' }, {
      versionSource: 'refine',
      versionSummary: 'v2 private',
    });
    await db.updateBlueprintJson(publicId, owner.id, { ...fixture, appName: 'PublicAppV2' }, {
      versionSource: 'refine',
      versionSummary: 'v2 public',
    });

    const privVersions = await db.listBlueprintVersions(privateId, owner.id);
    assert.equal(privVersions.length, 1);
    const pubVersions = await db.listBlueprintVersions(publicId, owner.id);
    assert.equal(pubVersions.length, 1);

    // 1. Listing & anonymous visibility checks
    const anonListRes = await req('/api/blueprint/list?scope=public');
    assert.equal(anonListRes.status, 200);
    const anonList = await anonListRes.json() as { data: Array<{ id: string }> };
    assert.ok(anonList.data.some((b) => b.id === publicId), 'anon list should include public blueprint');
    assert.ok(!anonList.data.some((b) => b.id === privateId), 'anon list must never include private blueprint');

    // scope=mine without auth falls back to public-only on /list, and 401 on /my-blueprints
    const anonMineListRes = await req('/api/blueprint/list?scope=mine');
    assert.equal(anonMineListRes.status, 200);
    const anonMineList = await anonMineListRes.json() as { data: Array<{ id: string }> };
    assert.ok(!anonMineList.data.some((b) => b.id === privateId));
    assert.equal((await req('/api/auth/my-blueprints')).status, 401);

    const otherMineListRes = await req('/api/auth/my-blueprints', 'GET', undefined, otherToken);
    assert.equal(otherMineListRes.status, 200);
    const otherMineList = await otherMineListRes.json() as { data: Array<{ id: string }> };
    assert.ok(!otherMineList.data.some((b) => b.id === privateId));
    assert.ok(!otherMineList.data.some((b) => b.id === publicId));

    // The pictures of the cards tell as much about a project as its plan does.
    const coversFor = async (scope: string, token?: string) => {
      const answer = await req(`/api/blueprint/covers${scope}`, 'GET', undefined, token);
      assert.equal(answer.status, 200);
      return Object.keys((await answer.json() as { data: Record<string, unknown> }).data);
    };
    for (const token of [undefined, otherToken, ownerToken]) {
      for (const scope of ['', '?scope=public', '?scope=everything']) {
        const shown = await coversFor(scope, token);
        assert.ok(shown.includes(publicId), 'public covers include the public blueprint');
        assert.ok(!shown.includes(privateId), 'public covers must never include a private blueprint');
      }
    }
    assert.equal((await req('/api/blueprint/covers?scope=mine')).status, 401);
    assert.deepEqual(await coversFor('?scope=mine', otherToken), []);
    assert.deepEqual((await coversFor('?scope=mine', ownerToken)).sort(), [privateId, publicId].sort());
    await db.saveBlueprintFile(publicId, 'frontend/src/index.css', ':root { --canvas: 1 2 3; }', 'css');
    const redrawn = await (await req('/api/blueprint/covers')).json() as { data: Record<string, { colours: { canvas: string } }> };
    assert.equal(redrawn.data[publicId].colours.canvas, '1 2 3', 'a kept picture is drawn again once the look of the app has changed');

    // 2. Private blueprint isolation (read, files, VFS, versions, preview, mutations, delete)
    assert.equal((await req(`/api/blueprint/${privateId}`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/meta`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/meta`, 'GET', undefined, otherToken)).status, 404);

    // So do the pictures on the page of a project.
    assert.equal((await req('/api/blueprint/no-project-has-such-an-id/pictures')).status, 400);
    assert.equal((await req(`/api/blueprint/${privateId}/pictures`)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/pictures`, 'GET', undefined, otherToken)).status, 404);
    const picturesFor = async (id: string, token?: string) => {
      const answer = await req(`/api/blueprint/${id}/pictures`, 'GET', undefined, token);
      assert.equal(answer.status, 200);
      return (await answer.json() as { data: { start: { colours: { canvas: string } }; screens: Array<{ name: string }> } }).data;
    };
    const screenNames = fixture.screens.map(({ name }: { name: string }) => name);
    assert.deepEqual((await picturesFor(privateId, ownerToken)).screens.map(({ name }) => name), screenNames);
    for (const token of [undefined, otherToken, ownerToken]) {
      const { start, screens } = await picturesFor(publicId, token);
      assert.deepEqual(screens.map(({ name }) => name), screenNames);
      assert.equal(start.colours.canvas, '1 2 3', 'an app that was built has its own look');
    }

    assert.equal((await req(`/api/blueprint/${privateId}/files`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/files`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/files/contents`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/files/contents`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/files/frontend/src/App.tsx`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/files/frontend/src/App.tsx`, 'GET', undefined, otherToken)).status, 404);

    assert.equal((await req(`/api/blueprints/${privateId}/vfs`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/init`, 'POST', {}, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/file`, 'PUT', { path: 'a.ts', content: 'x' }, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/file`, 'PUT', { path: 'a.ts', content: 'x' })).status, 401);

    assert.equal((await req(`/api/blueprint/${privateId}/preview`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/preview`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/preview/source`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/preview/source`, 'GET', undefined, otherToken)).status, 404);
    for (const part of ['screens', 'server']) {
      assert.equal((await req(`/api/blueprint/${privateId}/preview/${part}`, 'GET')).status, 404);
      assert.equal((await req(`/api/blueprint/${privateId}/preview/${part}`, 'GET', undefined, otherToken)).status, 404);
    }
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/starter`, 'POST', {}, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/starter`, 'POST', {})).status, 401);
    const change = { changes: { 'a.ts': { original: '', modified: 'x' } } };
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/changes`, 'POST', change, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${privateId}/vfs/changes`, 'POST', change)).status, 401);
    assert.equal((await req(`/api/blueprint/${privateId}/runtime`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/agent/${privateId}/messages`, 'GET', undefined, otherToken)).status, 404);

    // Mutations blocked for anon (401) and non-owner (404)
    assert.equal((await req(`/api/blueprint/${privateId}/visibility`, 'PATCH', { is_public: true })).status, 401);
    assert.equal((await req(`/api/blueprint/${privateId}/visibility`, 'PATCH', { is_public: true }, otherToken)).status, 404);
    assert.equal((await req(`/api/auth/blueprint/${privateId}/rename`, 'PATCH', { title: 'Hijacked' })).status, 401);
    assert.equal((await req(`/api/auth/blueprint/${privateId}/rename`, 'PATCH', { title: 'Hijacked' }, otherToken)).status, 404);
    assert.equal((await req(`/api/auth/blueprint/${privateId}`, 'DELETE')).status, 401);
    assert.equal((await req(`/api/auth/blueprint/${privateId}`, 'DELETE', undefined, otherToken)).status, 404);

    assert.equal((await req('/api/blueprint/refine', 'POST', { id: privateId, message: 'Mutate app', blueprint: fixture }, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/refine`, 'POST', { prompt: 'Mutate app' }, otherToken)).status, 404);
    assert.equal((await req('/api/blueprint/regenerate', 'POST', { id: privateId }, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/fork`, 'POST', {}, otherToken)).status, 404);
    assert.equal((await req('/api/blueprint/export-github', 'POST', { id: privateId }, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/export?id=${privateId}`, 'POST', {})).status, 404);
    assert.equal((await req(`/api/blueprint/export?id=${privateId}`, 'POST', {}, otherToken)).status, 404);

    assert.equal((await req(`/api/blueprint/${privateId}/versions`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${privateId}/versions/${privVersions[0].id}/restore`, 'POST', {}, otherToken)).status, 404);

    // 3. Public blueprint: read & safe-file access allowed; private/backend files, versions, & mutations blocked
    assert.equal((await req(`/api/blueprint/${publicId}`, 'GET')).status, 200);
    assert.equal((await req(`/api/blueprint/${publicId}`, 'GET', undefined, otherToken)).status, 200);

    const anonPubFilesRes = await req(`/api/blueprint/${publicId}/files`, 'GET');
    assert.equal(anonPubFilesRes.status, 200);
    const anonPubFiles = await anonPubFilesRes.json() as { data: { files: Array<{ path: string }> } };
    assert.ok(anonPubFiles.data.files.some((f) => f.path === 'frontend/src/App.tsx'));
    assert.ok(!anonPubFiles.data.files.some((f) => f.path.startsWith('backend/')), 'backend/ files must not leak publicly');
    assert.ok(!anonPubFiles.data.files.some((f) => f.path.includes('.env')), '.env must not leak publicly');
    assert.equal((await req(`/api/blueprint/${publicId}/files/backend/.env`, 'GET')).status, 404);
    assert.equal((await req(`/api/blueprint/${publicId}/files/backend/.env`, 'GET', undefined, otherToken)).status, 404);

    // Non-owner cannot modify or delete someone else's public blueprint either
    assert.equal((await req(`/api/blueprint/${publicId}/visibility`, 'PATCH', { is_public: false }, otherToken)).status, 404);
    assert.equal((await req(`/api/auth/blueprint/${publicId}/rename`, 'PATCH', { title: 'Hijacked' }, otherToken)).status, 404);
    assert.equal((await req(`/api/auth/blueprint/${publicId}`, 'DELETE', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprints/${publicId}/vfs/file`, 'PUT', { path: 'a.ts', content: 'x' }, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${publicId}/versions`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${publicId}/versions/${pubVersions[0].id}/restore`, 'POST', {}, otherToken)).status, 404);

    // 4. Hardened auth/ownership checks + intentional body-only ZIP export behavior
    assert.equal((await req(`/api/auth/chat/${privateId}`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/auth/chat/${privateId}`, 'GET', undefined, ownerToken)).status, 200);

    assert.equal((await req('/api/blueprint/export', 'POST', fixture)).status, 200);

    assert.equal((await req('/api/blueprint/export-github', 'POST', { id: privateId }, otherToken)).status, 404);

    // 5. Verify owner's blueprints remained unmodified by non-owner attempts
    const ownerPrivRes = await req(`/api/blueprint/${privateId}`, 'GET', undefined, ownerToken);
    assert.equal(ownerPrivRes.status, 200);
    const ownerPrivBody = await ownerPrivRes.json() as { data: { appName: string; isPublic: boolean } };
    assert.equal(ownerPrivBody.data.appName, 'PrivateAppV2');
    assert.equal(ownerPrivBody.data.isPublic, false);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    if (prevNodePath !== undefined) process.env.NODE_PATH = prevNodePath;
  }
});

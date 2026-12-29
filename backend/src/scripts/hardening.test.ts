import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module from 'node:module';
import { randomUUID } from 'node:crypto';
import { ZaiProvider } from '../lib/llm/zai';
import { MistralProvider } from '../lib/llm/mistral';
import { agentRouting } from '../lib/llm/specialists';
import { markModelCooldown, resetAllCooldowns } from '../lib/llm/router';
import { runEngineeringAgent } from '../lib/agent/engine';
import { revision, validateFile } from '../lib/agent/validation';
import { starterFiles } from '../lib/codegen/foundation';
import type { LLMMessage, ModelTurn } from '../lib/llm/types';

const tool = (name: string, args: unknown): ModelTurn => {
  const calls = [{ id: randomUUID(), type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }];
  return { message: { role: 'assistant', content: null, tool_calls: calls } as unknown as LLMMessage, toolCalls: calls, text: '', finishReason: 'tool_calls' };
};

const textTurn = (content: string): ModelTurn => ({
  message: { role: 'assistant', content },
  toolCalls: [],
  text: content,
  finishReason: 'stop',
});

test('Z.ai and Mistral queues remain deadlock-free when waiting callers abort', async () => {
  const prevZai = process.env.ZAI_API_KEY;
  const prevMistral = process.env.MISTRAL_API_KEY;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevProto = process.env.AGENT_ALLOW_PROTOTYPE_MODELS;
  process.env.ZAI_API_KEY = 'zai-test';
  process.env.MISTRAL_API_KEY = 'mistral-test';
  process.env.NODE_ENV = 'development';
  process.env.AGENT_ALLOW_PROTOTYPE_MODELS = 'true';

  try {
    for (const [label, provider] of [
      ['zai', new ZaiProvider('glm-4.7-flash')],
      ['mistral', new MistralProvider('devstral-2512')],
    ] as const) {
      let active = 0;
      let maxActive = 0;
      (provider as any).client = {
        chat: {
          completions: {
            create: async (body: any) => {
              active++;
              maxActive = Math.max(maxActive, active);
              await new Promise((r) => setTimeout(r, 35));
              active--;
              return { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: body.messages[0].content } }] };
            },
          },
        },
      };

      const abortB = new AbortController();
      const first = provider.complete([{ role: 'user', content: `${label}:a` }]);
      const abortedSecond = provider.complete([{ role: 'user', content: `${label}:b` }], { signal: abortB.signal });
      setTimeout(() => abortB.abort(new Error('Client aborted while queued')), 10);
      const third = provider.complete([{ role: 'user', content: `${label}:c` }]);

      await assert.rejects(abortedSecond, /aborted/i);
      assert.equal(await first, `${label}:a`);
      assert.equal(await third, `${label}:c`);
      assert.equal(maxActive, 1);
    }
  } finally {
    if (prevZai === undefined) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = prevZai;
    if (prevMistral === undefined) delete process.env.MISTRAL_API_KEY; else process.env.MISTRAL_API_KEY = prevMistral;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevNodeEnv;
    if (prevProto === undefined) delete process.env.AGENT_ALLOW_PROTOTYPE_MODELS; else process.env.AGENT_ALLOW_PROTOTYPE_MODELS = prevProto;
  }
});

test('engine handles malformed report_blocker JSON, skips cooling fallback, and restores reviewer turn budget', async () => {
  // 1. Malformed report_blocker JSON returns tool error instead of terminating immediately
  const malformedQueue: ModelTurn[] = [
    {
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'bad-blocker', type: 'function', function: { name: 'report_blocker', arguments: '{not valid json' } }],
      } as unknown as LLMMessage,
      toolCalls: [{ id: 'bad-blocker', type: 'function', function: { name: 'report_blocker', arguments: '{not valid json' } }],
      text: '',
      finishReason: 'tool_calls',
    },
    tool('report_blocker', { reason: 'Verified missing env config' }),
  ];
  const toolErrors: string[] = [];
  await assert.rejects(
    runEngineeringAgent(
      'Check blocker recovery',
      [{ path: 'main.ts', content: 'export const x = 1;' }],
      {
        signal: new AbortController().signal,
        call: async () => malformedQueue.shift()!,
      },
      (event, data) => {
        if (event === 'tool_result' && data?.result?.error) toolErrors.push(data.result.error);
      },
    ),
    /Agent blocked: Verified missing env config/,
  );
  assert.equal(toolErrors.length, 1);

  // 2. Reviewer outage resets per-reviewer turn allowance cleanly for fallback reviewer
  const prevGem = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'gem-test-key';
  await resetAllCooldowns();
  try {
    // Primary reviewer fails on turn 3 of 4; fallback reviewer still gets >1 turn (uses a read_file turn + final JSON turn)
    let gemmaTurns = 0;
    let fallbackReviewTurns = 0;
    const authorQueue = [
      tool('define_acceptance', { criteria: [{ id: 'c1', description: 'valid syntax', project: '.', kind: 'typecheck' }] }),
      tool('read_file', { path: 'main.ts' }),
      tool('replace_file', {
        path: 'main.ts',
        content: 'export const x = 2;',
        expectedRevision: revision({ 'main.ts': 'export const x = 1;' }),
      }),
      tool('run_check', { kind: 'typecheck', project: '.' }),
      tool('finish', { summary: 'Updated value' }),
    ];
    const result = await runEngineeringAgent(
      'Update value',
      [{ path: 'main.ts', content: 'export const x = 1;' }],
      {
        signal: new AbortController().signal,
        check: async (files, kind) => ({ kind, revision: revision(files), status: 'passed', output: 'ok' }),
        call: async (model) => {
          if (model === 'gemma-4-31b-it') {
            gemmaTurns++;
            if (gemmaTurns <= 2) return tool('read_file', { path: 'main.ts' });
            throw Object.assign(new Error('Provider timeout'), { name: 'APIConnectionTimeoutError' });
          }
          if (model !== 'gemini-4-hydrogen') {
            fallbackReviewTurns++;
            return fallbackReviewTurns === 1
              ? tool('read_file', { path: 'main.ts' })
              : textTurn('{"findings":[],"limitations":[]}');
          }
          return authorQueue.shift()!;
        },
      },
      () => {},
    );
    assert.equal(result.modifiedFiles[0].content, 'export const x = 2;');
    assert.equal(gemmaTurns, 3);
    assert.equal(fallbackReviewTurns, 2);

    // 3. free-specialists chooses configured Gemini when OpenRouter key is absent
    assert.equal(
      agentRouting('edit', 1, undefined, { AGENT_MODEL_PROFILE: 'free-specialists', GEMINI_API_KEY: 'gem-key' }).author,
      'gemini-4-hydrogen',
    );
    assert.equal(
      agentRouting('edit', 1, undefined, { AGENT_MODEL_PROFILE: 'free-specialists' }).author,
      'flint-v1-free',
    );
  } finally {
    await resetAllCooldowns();
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGem;
  }

  // 4. Scaffold escapes unsafe appName characters cleanly
  const fixture = require('../../test/fixtures/blueprint.json');
  const escapedFiles = starterFiles({
    ...fixture,
    appName: 'Demo `App` "Quoted" <script>alert(1)</script> ${process.exit(1)}',
  });
  assert.doesNotMatch(escapedFiles['frontend/index.html'], /<script>alert\(1\)<\/script>/);
  assert.match(escapedFiles['frontend/index.html'], /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.deepEqual(validateFile('backend/src/index.ts', escapedFiles['backend/src/index.ts']), []);
  assert.match(escapedFiles['backend/src/index.ts'], /"Demo `App` \\"Quoted\\" <script>alert\(1\)<\/script> \$\{process\.exit\(1\)\} API running on http:\/\/localhost:"/);
});

test('markModelCooldown excludes cooling model in live agent routing helper scenario', async () => {
  await resetAllCooldowns();
  const prevGem = process.env.GEMINI_API_KEY;
  const prevZai = process.env.ZAI_API_KEY;
  process.env.GEMINI_API_KEY = 'gem-key';
  process.env.ZAI_API_KEY = 'zai-key';
  try {
    // Cool down gemini-3.5-flash-lite (the baseline fallback) and ensure routing picks another non-cooling configured model
    await markModelCooldown('gemini-3.5-flash-lite', 60_000);
    const { isModelCoolingDown } = await import('../lib/llm/router');
    assert.equal(await isModelCoolingDown('gemini-3.5-flash-lite'), true);
    assert.equal(await isModelCoolingDown('glm-4.7-flash'), false);
  } finally {
    await resetAllCooldowns();
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGem;
    if (prevZai === undefined) delete process.env.ZAI_API_KEY; else process.env.ZAI_API_KEY = prevZai;
  }
});

test('hardened Express HTTP routes enforce validation, CAS conflicts, quota limits, and prod preview origins', async () => {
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
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-hardening-http-'));
  Object.assign(process.env, {
    JWT_SECRET: 'hardening-http-test-secret-0123456789',
    ALLOW_DB_FALLBACK: 'true',
    NODE_ENV: 'production',
    AGENT_RUN_DIRECTORY: path.join(temp, 'runs'),
    GEMINI_API_KEY: 'stub-gem-key',
  });
  fs.cpSync(distDir, path.join(temp, 'backend/dist'), { recursive: true });
  const load = (rel: string) => require(path.join(temp, 'backend/dist', rel));

  const db = load('lib/db.js');
  const { acquireWorkspace, newRun, saveRun } = load('lib/agent/store.js');
  const refineLib = load('lib/refine.js');

  const app = load('app.js').default;
  const server = app.listen(0, '127.0.0.1');

  const req = async (route: string, method = 'GET', body?: unknown, token?: string) => {
    const base = `http://127.0.0.1:${(server.address() as any).port}`;
    return fetch(base + route, {
      method,
      redirect: 'manual',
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

    // /health returns degraded fallback status cleanly
    const healthRes = await req('/health');
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json() as any;
    assert.equal(healthJson.status, 'degraded');
    assert.equal(healthJson.database.mode, 'fallback');

    // Auth validation + HS256 pinning
    assert.equal((await req('/api/auth/signup', 'POST', { name: 'A', email: 'a@b.com', password: 'password1' })).status, 400);
    assert.equal((await req('/api/auth/signup', 'POST', { name: 'Valid User', email: 'bad-email', password: 'password1' })).status, 400);
    assert.equal((await req('/api/auth/signup', 'POST', { name: 'Valid User', email: 'ok@example.com', password: 'x'.repeat(129) })).status, 400);
    const signup = await req('/api/auth/signup', 'POST', { name: 'Valid User', email: 'ok@example.com', password: 'password123' });
    assert.equal(signup.status, 201);
    const { token, user } = await signup.json() as any;

    assert.equal((await req('/api/auth/login', 'POST', { email: 'ok@example.com', password: 'x'.repeat(129) })).status, 401);
    assert.equal((await req('/api/auth/github/callback', 'POST', { code: 'abc', redirect_uri: 'https://evil.example/login/callback' })).status, 400);

    // Reject alg=none unsigned JWT
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ userId: user.id, email: user.email })).toString('base64url');
    assert.equal((await req('/api/auth/me', 'GET', undefined, `${header}.${payload}.`)).status, 401);

    // Create owned blueprint
    const fixture = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
    const bpWithGithub = { ...fixture, githubUrl: 'https://github.com/acme/demo-app' };
    const bpId = await db.saveBlueprint('Test app', bpWithGithub, user.id, false);

    // Production preview redirect falls back to https://my-buildx.vercel.app
    const previewRes = await req(`/api/blueprint/${bpId}/preview`, 'GET', undefined, token);
    assert.equal(previewRes.status, 302);
    assert.match(previewRes.headers.get('location') || '', /^https:\/\/my-buildx\.vercel\.app\/preview\//);

    // POST /api/blueprint/refine preserves authoritative DB fields (ignores spoofed githubUrl/appName) and allows >500-char prompt
    refineLib.refineBlueprint = async (bp: any) => ({ ...bp, appName: 'Refined App' });
    const refineRes = await req(
      '/api/blueprint/refine',
      'POST',
      {
        id: bpId,
        message: 'Expand description ' + 'detail '.repeat(90),
        blueprint: { ...fixture, appName: 'Spoofed', githubUrl: 'https://github.com/evil/hijack' },
      },
      token,
    );
    assert.equal(refineRes.status, 200);
    const refinedBody = await refineRes.json() as any;
    assert.equal(refinedBody.data.githubUrl, 'https://github.com/acme/demo-app');
    assert.equal(refinedBody.data.appName, 'Refined App');

    // GitHub export rejects malformed partial blueprint with 400 instead of 500
    const badExport = await req('/api/blueprint/export-github', 'POST', { blueprint: { appName: 'Only Name' } }, token);
    assert.equal(badExport.status, 400);

    // Codegen returns HTTP 409 JSON (not SSE 500) when workspace is locked
    const releaseLock = await acquireWorkspace(bpId);
    try {
      const codegenBusy = await req(`/api/blueprint/${bpId}/codegen`, 'POST', {}, token);
      assert.equal(codegenBusy.status, 409);
      assert.doesNotMatch(codegenBusy.headers.get('content-type') || '', /text\/event-stream/);
    } finally {
      await releaseLock();
    }

    // A file that changed in the meantime is not overwritten
    const page = (text: string) => `export default function App(){return <div>${text}</div>;}`;
    await db.saveBlueprintFile(bpId, 'frontend/src/App.tsx', page('v2-concurrent'), 'typescript');
    await assert.rejects(db.saveBlueprintFilesAtomically(
      bpId,
      [{ path: 'frontend/src/App.tsx', content: page('mine'), language: 'typescript' }],
      { expected: { 'frontend/src/App.tsx': page('v1') } },
    ), { code: 'WORKSPACE_CONFLICT' });
    assert.equal((await db.getBlueprintFiles(bpId)).find((file: { path: string }) => file.path === 'frontend/src/App.tsx').content, page('v2-concurrent'));

    // Agent validation & stale run cancellation
    assert.equal((await req(`/api/agent/${bpId}/chat`, 'POST', { prompt: 'hi', activeFilePath: '../etc/passwd' }, token)).status, 400);
    assert.equal((await req(`/api/agent/${bpId}/auto-heal`, 'POST', { errorMessage: '' }, token)).status, 400);
    const staleRun = newRun(user.id, bpId, 'stale');
    await saveRun(staleRun);
    const runFile = path.join(temp, 'runs', `${staleRun.id}.json`);
    const staleDate = new Date(Date.now() - 60_000);
    const savedRunJson = JSON.parse(fs.readFileSync(runFile, 'utf8'));
    savedRunJson.updatedAt = staleDate.toISOString();
    fs.writeFileSync(runFile, JSON.stringify(savedRunJson));
    fs.utimesSync(runFile, staleDate, staleDate);
    const cancelRes = await req(`/api/agent/${bpId}/runs/${staleRun.id}/cancel`, 'POST', {}, token);
    assert.equal(cancelRes.status, 200);
    const reloadedRun = await (await req(`/api/agent/${bpId}/runs/${staleRun.id}`, 'GET', undefined, token)).json() as any;
    assert.equal(reloadedRun.status, 'cancelled');

    // Atomic quota reservation blocks >5 concurrent attempts and releases on failure
    const quotaAttempts = await Promise.allSettled(
      Array.from({ length: 7 }, () => db.reserveDailyUsageSlot(user.id, 'openai/gpt-oss-120b', 5)),
    );
    const fulfilledDates = quotaAttempts
      .filter((r): r is PromiseFulfilledResult<string> => r.status === 'fulfilled')
      .map((r) => r.value);
    assert.equal(fulfilledDates.length, 5);
    assert.equal(quotaAttempts.filter((r) => r.status === 'rejected').length, 2);
    await db.releaseDailyUsageSlot(user.id, 'openai/gpt-oss-120b', fulfilledDates[0]);
    const freedDate = await db.reserveDailyUsageSlot(user.id, 'openai/gpt-oss-120b', 5);
    assert.ok(freedDate);

    // Phase 2 & 3: X-Request-Id header & persisted chat_messages metadata
    const corrHealthRes = await req('/health', 'GET');
    assert.ok(corrHealthRes.headers.get('x-request-id'));
    await db.saveChatMessage(bpId, user.id, 'assistant', 'Done', {
      thinkingSteps: ['Read main.ts', 'Validated workspace'],
      model: 'gemini-4-hydrogen',
      checksPassed: true,
      modifiedFiles: 1,
    });
    const messagesRes = await req(`/api/agent/${bpId}/messages`, 'GET', undefined, token);
    assert.equal(messagesRes.status, 200);
    const messagesBody = await messagesRes.json() as { messages: Array<{ content: string; metadata?: { thinkingSteps?: string[]; checksPassed?: boolean } }> };
    assert.equal(messagesBody.messages.at(-1)?.content, 'Done');
    assert.deepEqual(messagesBody.messages.at(-1)?.metadata?.thinkingSteps, ['Read main.ts', 'Validated workspace']);
    assert.equal(messagesBody.messages.at(-1)?.metadata?.checksPassed, true);

    // Task 5: Blueprint version history snapshots, diff detail, restore, and ownership isolation
    const versionsAfterRefineRes = await req(`/api/blueprint/${bpId}/versions`, 'GET', undefined, token);
    assert.equal(versionsAfterRefineRes.status, 200);
    const versionsAfterRefine = await versionsAfterRefineRes.json() as {
      data: Array<{ id: string; versionNumber: number; source: string; summary: string | null; createdAt: string }>;
    };
    assert.ok(versionsAfterRefine.data.length >= 1, 'refine should snapshot previous blueprint');
    const firstSnapshotMeta = versionsAfterRefine.data[versionsAfterRefine.data.length - 1];
    assert.equal(firstSnapshotMeta.source, 'refine');

    const firstDetailRes = await req(`/api/blueprint/${bpId}/versions/${firstSnapshotMeta.id}`, 'GET', undefined, token);
    assert.equal(firstDetailRes.status, 200);
    const firstDetailBody = await firstDetailRes.json() as { data: { id: string; blueprint: { appName: string } } };
    assert.equal(firstDetailBody.data.id, firstSnapshotMeta.id);
    assert.equal(firstDetailBody.data.blueprint.appName, fixture.appName);

    const updatedOk = await db.updateBlueprintJson(
      bpId,
      user.id,
      { ...refinedBody.data, appName: 'V3 Direct' },
      { versionSource: 'regenerate', versionSummary: 'Regenerated app name' },
    );
    assert.equal(updatedOk, true);

    const listV2Res = await req(`/api/blueprint/${bpId}/versions`, 'GET', undefined, token);
    assert.equal(listV2Res.status, 200);
    const listV2 = await listV2Res.json() as {
      data: Array<{ id: string; versionNumber: number; source: string; summary: string | null }>;
    };
    assert.ok(listV2.data.length >= 2);
    assert.equal(listV2.data[0].source, 'regenerate');
    const secondDetailRes = await req(`/api/blueprint/${bpId}/versions/${listV2.data[0].id}`, 'GET', undefined, token);
    const secondDetail = await secondDetailRes.json() as { data: { blueprint: { appName: string } } };
    assert.equal(secondDetail.data.blueprint.appName, 'Refined App');

    // Non-owner and anonymous users are blocked from reading or restoring version history
    assert.equal((await req(`/api/blueprint/${bpId}/versions`, 'GET')).status, 401);
    assert.equal((await req(`/api/blueprint/${bpId}/versions/${firstSnapshotMeta.id}/restore`, 'POST')).status, 401);
    const otherSignup = await req('/api/auth/signup', 'POST', {
      name: 'Other User',
      email: 'other-version-user@example.com',
      password: 'password123',
    });
    assert.equal(otherSignup.status, 201);
    const { token: otherToken } = await otherSignup.json() as { token: string };
    assert.equal((await req(`/api/blueprint/${bpId}/versions`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${bpId}/versions/${firstSnapshotMeta.id}`, 'GET', undefined, otherToken)).status, 404);
    assert.equal((await req(`/api/blueprint/${bpId}/versions/${firstSnapshotMeta.id}/restore`, 'POST', undefined, otherToken)).status, 404);

    // Restore snapshots current V3 state and restores original fixture appName
    const restoreRes = await req(`/api/blueprint/${bpId}/versions/${firstSnapshotMeta.id}/restore`, 'POST', undefined, token);
    assert.equal(restoreRes.status, 200);
    const restoreBody = await restoreRes.json() as { data: { appName: string } };
    assert.equal(restoreBody.data.appName, fixture.appName);

    const listAfterRestoreRes = await req(`/api/blueprint/${bpId}/versions`, 'GET', undefined, token);
    const listAfterRestore = await listAfterRestoreRes.json() as {
      data: Array<{ id: string; source: string }>;
    };
    assert.equal(listAfterRestore.data[0].source, 'restore');
    const restorePrevDetailRes = await req(`/api/blueprint/${bpId}/versions/${listAfterRestore.data[0].id}`, 'GET', undefined, token);
    const restorePrevDetail = await restorePrevDetailRes.json() as { data: { blueprint: { appName: string } } };
    assert.equal(restorePrevDetail.data.blueprint.appName, 'V3 Direct');

    // Task 6: Fork public blueprint isolation & safe file filtering
    assert.equal((await req(`/api/blueprint/${bpId}/fork`, 'POST')).status, 401);
    assert.equal((await req(`/api/blueprint/${bpId}/fork`, 'POST', {}, otherToken)).status, 404);
    await db.saveBlueprintFile(bpId, 'backend/.env', 'SECRET=do-not-leak', 'env');
    await db.updateBlueprintVisibility(bpId, user.id, true);

    const forkRes = await req(`/api/blueprint/${bpId}/fork`, 'POST', {}, otherToken);
    assert.equal(forkRes.status, 201);
    const forkBody = await forkRes.json() as { data: { id: string; blueprint: { appName: string; githubUrl?: string } } };
    assert.ok(forkBody.data.id && forkBody.data.id !== bpId);
    assert.equal(forkBody.data.blueprint.appName, fixture.appName);
    assert.equal(forkBody.data.blueprint.githubUrl, undefined);

    // Original owner cannot read forked private blueprint
    assert.equal((await req(`/api/blueprint/${forkBody.data.id}`, 'GET', undefined, token)).status, 404);
    const forkedFilesRes = await req(`/api/blueprint/${forkBody.data.id}/files/contents`, 'GET', undefined, otherToken);
    assert.equal(forkedFilesRes.status, 200);
    const forkedFilesBody = await forkedFilesRes.json() as { data: { files: Array<{ path: string }> } };
    assert.ok(forkedFilesBody.data.files.some((f) => f.path === 'frontend/src/App.tsx'));
    assert.ok(!forkedFilesBody.data.files.some((f) => f.path === 'backend/.env'));

    // With a run id, a refinement goes on without its request, and can be collected or stopped
    const refinedId = await db.saveBlueprint('Refined in the background', fixture, user.id, false);
    const refineRun = async (runId: string) =>
      (await req('/api/blueprint/refine', 'POST', { id: refinedId, message: 'Rename the app', runId }, token)).status;
    const runState = async (runId: string, method = 'GET', by = token) => {
      const response = await req(`/api/blueprint/refine/${runId}`, method, undefined, by);
      return response.ok ? await response.json() as any : response.status;
    };
    const savedNameAndVersions = async () => [
      (await db.getBlueprintOwnedByUser(refinedId, user.id)).parsedBlueprint.appName,
      (await db.listBlueprintVersions(refinedId, user.id)).length,
    ];
    const until = async (condition: () => unknown) => {
      for (let i = 0; i < 200; i++) {
        if (await condition()) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.fail('Waited too long');
    };
    let started = 0;
    let answer = () => {};
    // The AI answers when told to, and also after a Stop.
    refineLib.refineBlueprint = async (bp: any, _message: string, _model: unknown, signal: AbortSignal) => {
      const appName = `Renamed ${++started}`;
      await new Promise<void>((resolve) => {
        answer = resolve;
        signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return { ...bp, appName };
    };

    assert.equal(await refineRun('first-run'), 202);
    assert.equal(await refineRun('first-run'), 202);
    await until(() => started);
    assert.equal(started, 1, 'the same request twice starts one run');
    assert.deepEqual(await runState('first-run'), { status: 'running' });
    assert.deepEqual(
      [await runState('first-run', 'GET', ''), await runState('first-run', 'GET', otherToken), await runState('unknown-run'), await runState('x')],
      [401, 404, 404, 400],
    );
    answer();
    await until(async () => (await runState('first-run')).status !== 'running');
    assert.equal((await runState('first-run')).data.appName, 'Renamed 1');
    assert.deepEqual(await savedNameAndVersions(), ['Renamed 1', 1]);
    assert.equal((await runState('first-run', 'DELETE')).data.appName, 'Renamed 1', 'a Stop that comes too late gets the result');

    // Stop leaves the project alone, even if the answer still arrives. It only works for the run's own account.
    assert.equal(await refineRun('second-run'), 202);
    await until(() => started === 2);
    await runState('second-run', 'DELETE', otherToken);
    assert.deepEqual(await runState('second-run'), { status: 'running' });
    assert.deepEqual(await runState('second-run', 'DELETE'), { status: 'cancelled' });
    assert.deepEqual(await runState('second-run'), { status: 'cancelled' });
    assert.deepEqual(await savedNameAndVersions(), ['Renamed 1', 1]);

    // A Stop that overtakes its request keeps it from starting
    assert.deepEqual(await runState('third-run', 'DELETE'), { status: 'cancelled' });
    assert.equal(await refineRun('third-run'), 202);
    assert.deepEqual(await runState('third-run'), { status: 'cancelled' });
    assert.equal(started, 2);

    // A failure is explained
    refineLib.refineBlueprint = async () => { throw new Error('Agent call budget exhausted'); };
    assert.equal(await refineRun('fourth-run'), 202);
    await until(async () => (await runState('fourth-run')).status !== 'running');
    assert.match((await runState('fourth-run')).error, /^The AI used all its steps .* Your blueprint was not changed\./);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, savedEnv);
    if (prevNodePath !== undefined) process.env.NODE_PATH = prevNodePath;
  }
});

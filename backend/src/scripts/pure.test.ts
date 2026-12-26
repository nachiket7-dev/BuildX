import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { applySearchReplaceStrict, parseDiffBlocks } from '../lib/codegen/diffParser';
import {
  isPlausibleSourceCode,
  isPlausibleFrontendApp,
  isPlausibleBackendApp,
} from '../lib/codegen/skeletonizer';
import { extractJSON } from '../lib/jsonExtract';
import { applyBlueprintFallbacks, coerceBlueprintInput, deriveLayoutParadigm, deriveScreenPath, trimBlueprintForAgent } from '../lib/normalizeBlueprint';
import { detectAppDomain, generateFrontendApp, generateMonorepoFiles, streamScaffoldZip } from '../lib/scaffold';
import {
  completeWithPipelineFallback,
  isModelCoolingDown,
  PartialPipelineStreamError,
  PIPELINE_ROUTES,
  resetAllCooldowns,
  streamWithPipelineFallback,
  SUBAGENT_TIERS,
  resolveModelId,
  resolveModelKey,
  getFriendlyModelName,
} from '../lib/llm/router';
import { ProviderCapacityError } from '../lib/llm/providerFailure';
import type { LLMProvider } from '../lib/llm/types';
import type { Blueprint } from '../lib/types';

test('NVIDIA, Gemini 4, Z.ai, OpenRouter, and custom model keys resolve cleanly', () => {
  assert.equal(resolveModelId('glm-5.3'), 'z-ai/glm-5.3');
  assert.equal(resolveModelId('glm-5.3-flash'), 'z-ai/glm-5.3-flash');
  assert.equal(resolveModelId('deepseek-v4.1-flash'), 'deepseek-ai/deepseek-v4.1-flash');
  assert.equal(resolveModelId('kimi-k3'), 'moonshotai/kimi-k3');
  assert.equal(resolveModelId('gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(resolveModelId('glm-4.7-flash'), 'glm-4.7-flash');
  assert.equal(resolveModelId('flint-v1-free'), 'recursive/flint-v1.1:free');
  assert.equal(resolveModelId('custom:qwen3.5-27b'), 'qwen3.5-27b');
  assert.equal(resolveModelId('qwen-3.5-397b'), 'qwen/qwen3.5-397b-a17b');
  assert.equal(getFriendlyModelName('glm-5.3'), 'GLM 5.3');
  assert.equal(getFriendlyModelName('gemini-4-hydrogen'), 'Gemini 4 Hydrogen');
  assert.equal(getFriendlyModelName('custom:qwen3.5-27b'), 'Custom (qwen3.5-27b)');
});

test('diff parser applies a complete search/replace block', () => {
  const source = 'const value = 1;\n';
  const diff = '<<<<<<< SEARCH\nconst value = 1;\n=======\nconst value = 2;\n>>>>>>> REPLACE';
  assert.equal(applySearchReplaceStrict(source, diff), 'const value = 2;\n');
  assert.notEqual(parseDiffBlocks(diff), 'NO_CHANGE');
});

test('source plausibility rejects prose and accepts TypeScript', () => {
  assert.equal(isPlausibleSourceCode('Here is the requested implementation.', 'App.tsx'), false);
  assert.equal(isPlausibleSourceCode('export const answer: number = 42;', 'answer.ts'), true);
});

test('generated scaffold contains executable route and page implementations', () => {
  const blueprint = {
    appName: 'Smoke App',
    description: 'A generated smoke test application',
    targetUsers: 'Testers',
    complexity: 'Low',
    features: { authentication: [], core: [], admin: [], optional: [] },
    schema: [{ table: 'items', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [
      { method: 'GET', path: '/api/items', description: 'List items', auth: false },
      { method: 'POST', path: '/api/items', description: 'Create item', auth: true },
    ],
    screens: [{ name: 'Items', icon: '•', components: 'table and form' }],
    architecture: {
      frontend: 'React + Vite',
      backend: 'Express + Node.js',
      database: 'PostgreSQL',
      auth: 'JWT',
      hosting: 'Railway',
      flow: 'React to API',
    },
    code: { frontend: '', backend: '', sql: '' },
    effort: { time: '1 week', complexity: 'Low', cost: '0', team: '1' },
  } as Blueprint;

  const files = generateMonorepoFiles(blueprint);
  assert.match(files['backend/src/routes/items.ts'], /handle/);
  assert.match(files['backend/src/runtime/repository.ts'], /INSERT INTO buildx_records/);
  assert.match(files['backend/src/runtime/auth.ts'], /jwt.verify/);
  assert.doesNotMatch(files['backend/src/routes/items.ts'], /TODO/);
  assert.doesNotMatch(files['frontend/src/pages/ItemsPage.tsx'], /TODO/);
});

test('generated scaffold keeps Express, Fastify, and Next.js variants coherent', () => {
  const base = {
    appName: 'Variant Smoke',
    description: 'Generated variant test',
    targetUsers: 'Testers',
    complexity: 'Low',
    features: { authentication: [], core: [], admin: [], optional: [] },
    schema: [{ table: 'items', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [{ method: 'GET', path: '/api/items', description: 'List items', auth: false }],
    screens: [{ name: 'Items', icon: '•', components: 'table' }],
    architecture: {
      frontend: 'React + Vite',
      backend: 'Express + Node.js',
      database: 'PostgreSQL',
      auth: 'JWT',
      hosting: 'Railway',
      flow: 'React to API',
    },
    code: { frontend: '', backend: '', sql: '' },
    effort: { time: '1 week', complexity: 'Low', cost: '0', team: '1' },
  } as Blueprint;

  const express = generateMonorepoFiles(base);
  assert.match(express['backend/src/app.ts'], /import express/);
  assert.match(express['backend/src/routes/items.ts'], /from 'express'/);

  const fastify = generateMonorepoFiles({
    ...base,
    architecture: { ...base.architecture, backend: 'Fastify + Node.js' },
  });
  assert.match(fastify['backend/src/app.ts'], /import Fastify/);
  assert.match(fastify['backend/src/routes/items.ts'], /from 'fastify'/);
  assert.doesNotMatch(fastify['backend/src/routes/items.ts'], /from 'express'/);

  const next = generateMonorepoFiles({
    ...base,
    architecture: { ...base.architecture, frontend: 'Next.js 14' },
  });
  assert.ok(next['frontend/src/app/page.tsx']);
  assert.ok(next['frontend/src/app/layout.tsx']);
  assert.equal(next['frontend/index.html'], undefined);
  assert.equal(JSON.parse(next['frontend/package.json']).dependencies.next, require('../lib/generatedDependencyVersions.json').next);
});

test('unified router fails over immediately on a rate-limited preferred model', async () => {
  await resetAllCooldowns();
  const calls: string[] = [];
  const providerFactory = (modelKey: string): LLMProvider => ({
    complete: async () => {
      calls.push(modelKey);
      if (modelKey === 'gemini-4-hydrogen') {
        const error: any = new Error('rate limit exceeded');
        error.status = 429;
        throw error;
      }
      return 'fallback response';
    },
    async *stream() {
      yield 'response';
    },
  });

  const result = await completeWithPipelineFallback(
    'CODE_GENERATION',
    [{ role: 'user', content: 'test' }],
    undefined,
    undefined,
    providerFactory
  );

  assert.equal(result.text, 'fallback response');
  assert.equal(result.usedFallback, true);
  assert.deepEqual(calls, ['gemini-4-hydrogen', 'flint-v1-free']);
  assert.equal(await isModelCoolingDown('gemini-4-hydrogen'), true);
  await resetAllCooldowns();
});

test('unified router honors an explicitly selected model before stage defaults', async () => {
  await resetAllCooldowns();
  const calls: string[] = [];
  const providerFactory = (modelKey: string): LLMProvider => ({
    complete: async () => {
      calls.push(modelKey);
      return 'selected response';
    },
    async *stream() {
      yield 'response';
    },
  });

  const result = await completeWithPipelineFallback(
    'REFINEMENT',
    [{ role: 'user', content: 'test' }],
    undefined,
    'gpt-oss-120b',
    providerFactory
  );

  assert.equal(result.model, 'gpt-oss-120b');
  assert.equal(result.text, 'selected response');
  assert.deepEqual(calls, ['gpt-oss-120b']);
});

test('subagent compatibility tiers derive from unified pipeline routes', () => {
  assert.equal(SUBAGENT_TIERS.INGESTION, PIPELINE_ROUTES.INGESTION);
  assert.equal(SUBAGENT_TIERS.PLANNER, PIPELINE_ROUTES.PLANNING);
  assert.equal(SUBAGENT_TIERS.PATCH_GENERATOR, PIPELINE_ROUTES.DIFF_GENERATION);
  assert.equal(SUBAGENT_TIERS.SCHEMA_VERIFIER, PIPELINE_ROUTES.SCHEMA_VERIFIER);
});

test('partial streams fail explicitly instead of switching to a second response', async () => {
  await resetAllCooldowns();
  const providersCreated: string[] = [];
  const providerFactory = (modelKey: string): LLMProvider => {
    providersCreated.push(modelKey);
    return {
      complete: async () => 'unused',
      async *stream() {
        yield 'partial output';
        throw new Error('connection dropped after first chunk');
      },
    };
  };

  let received = '';
  await assert.rejects(
    (async () => {
      for await (const chunk of streamWithPipelineFallback(
        'CODE_GENERATION',
        [{ role: 'user', content: 'test' }],
        undefined,
        undefined,
        providerFactory
      )) {
        received += chunk;
      }
    })(),
    (err: unknown) => err instanceof PartialPipelineStreamError && err.emittedChunks === 1
  );

  assert.equal(received, 'partial output');
  assert.deepEqual(providersCreated, ['gemini-4-hydrogen']);
  await resetAllCooldowns();
});

test('plausibility, JSON thinking tags, and blueprint trimming enforce safety contracts', () => {
  assert.equal(
    isPlausibleSourceCode('// import export const default\n/* function => */ Here is prose only.', 'App.tsx'),
    false
  );
  assert.equal(isPlausibleFrontendApp('export default function App() { return <main>Hi</main>; }'), true);
  assert.equal(
    isPlausibleBackendApp('import express from "express"; const app = express(); app.get("/health", (_, res) => res.json({ ok: true })); export default app;'),
    true
  );
  assert.equal(isPlausibleBackendApp('import express from "express"; const app = express(); app.listen(3001);'), false);
  assert.equal(
    extractJSON('<redacted_thinking>{"ignored":true}</redacted_thinking>\n{"ok":true}'),
    '{"ok":true}'
  );

  const normalized = coerceBlueprintInput({
    appName: 'Trim Check',
    schema: [{ table: '123_orders', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [{ method: 'GET', path: '/api/123_orders', description: 'List', auth: false }],
    screens: [{ name: '123 Orders', icon: '•', components: 'table' }],
    architecture: {
      frontend: 'Next.js 14',
      backend: 'Fastify + Node.js',
      database: 'PostgreSQL',
      auth: 'JWT',
      hosting: 'Railway',
      flow: 'Next.js to API',
    },
  });
  assert.equal(normalized.code?.frontend, '');
  assert.equal(normalized.code?.backend, '');
  assert.equal(normalized.code?.files?.['backend/prisma/schema.prisma'], undefined);

  const trimmed = trimBlueprintForAgent(normalized);
  assert.equal((trimmed.code as Record<string, unknown> | undefined)?.files, undefined);

  const files = generateMonorepoFiles(normalized);
  const pkg = JSON.parse(files['backend/package.json']);
  assert.equal(pkg.dependencies.prisma, undefined);
  assert.equal(pkg.dependencies['@prisma/client'], undefined);
  assert.equal(pkg.dependencies.express, undefined);
  assert.ok(files['frontend/next-env.d.ts']);
  assert.ok(Object.keys(files).some((p) => p.startsWith('frontend/src/components/screens/')));
  assert.match(files['backend/src/app.ts'], /import\s+[A-Za-z_][A-Za-z0-9_]*Routes\s+from\s+'\.\/routes\/123_orders'/);
  assert.doesNotMatch(files['backend/src/app.ts'], /import\s+123_orders/);
});

test('legacy glm-5.2 alias maps to gemini-4-hydrogen and streaming surfaces ProviderCapacityError', async () => {
  await resetAllCooldowns();
  assert.equal(resolveModelKey('glm-5.2'), 'gemini-4-hydrogen');

  const rateLimitedFactory = (): LLMProvider => ({
    complete: async () => 'unused',
    async *stream() {
      const error: any = new Error('Too many requests');
      error.status = 429;
      throw error;
    },
  });

  await assert.rejects(
    (async () => {
      for await (const _chunk of streamWithPipelineFallback(
        'CODE_GENERATION',
        [{ role: 'user', content: 'test' }],
        undefined,
        undefined,
        rateLimitedFactory
      )) {
        // no-op
      }
    })(),
    (err: unknown) => err instanceof ProviderCapacityError
  );
  await resetAllCooldowns();
});

test('Tier 3 preview runner reports capabilities cleanly and stays safe-by-default', async () => {
  const { getPreviewRunnerCapabilities, getPreviewSession, startPreviewSession } = await import('../lib/preview/runner');
  const prevMode = process.env.PREVIEW_RUNNER_MODE;
  const prevImg = process.env.AGENT_SANDBOX_IMAGE;
  try {
    delete process.env.PREVIEW_RUNNER_MODE;
    delete process.env.AGENT_SANDBOX_IMAGE;
    const caps = getPreviewRunnerCapabilities();
    assert.equal(caps.available, false);
    assert.equal(caps.mode, 'disabled');

    const idle = getPreviewSession('bp-tier3-test');
    assert.equal(idle.running, false);
    assert.equal(idle.status, 'unavailable');

    const started = await startPreviewSession('bp-tier3-test', { 'frontend/src/App.tsx': 'export default function App() {}' });
    assert.equal(started.available, false);
    assert.equal(started.running, false);

    process.env.PREVIEW_RUNNER_MODE = 'local';
    const localCaps = getPreviewRunnerCapabilities();
    assert.equal(localCaps.available, true);
    assert.equal(localCaps.mode, 'local');
  } finally {
    if (prevMode === undefined) delete process.env.PREVIEW_RUNNER_MODE;
    else process.env.PREVIEW_RUNNER_MODE = prevMode;
    if (prevImg === undefined) delete process.env.AGENT_SANDBOX_IMAGE;
    else process.env.AGENT_SANDBOX_IMAGE = prevImg;
  }
});

test('coerceBlueprintInput handles legacy blueprints and malformed Plan fields cleanly', () => {
  // Legacy blueprint missing userStories, tasks, assumptions, openQuestions
  const legacy = coerceBlueprintInput({
    appName: 'LegacyApp',
    description: 'Older saved blueprint',
    targetUsers: 'Admins',
    complexity: 'Low',
    features: { authentication: [], core: ['Manage items'], admin: [], optional: [] },
    schema: [{ table: 'items', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [{ method: 'GET', path: '/api/items', description: 'List items', auth: true }],
    screens: [{ name: 'Items', icon: 'layout', components: 'Table' }],
  }, { skipScaffoldRegen: true });
  assert.equal(legacy.appName, 'LegacyApp');
  assert.equal(legacy.userStories, undefined);
  assert.equal(legacy.tasks, undefined);

  // Malformed new fields: mixed valid/invalid items, legacy aliases (role/goal/benefit/dependsOn/endpointRef)
  const normalized = coerceBlueprintInput({
    appName: 'PlannedApp',
    description: 'New planned blueprint',
    targetUsers: 'Teams',
    features: { authentication: [], core: ['Projects'], admin: [], optional: [] },
    schema: [{ table: 'projects', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [{ method: 'GET', path: '/api/projects', description: 'List', auth: true }],
    screens: [{ name: 'Dashboard', icon: 'layout', components: 'Grid' }],
    effort: { time: 'Estimate', complexity: 'Medium', cost: '$5k', team: '2 devs' },
    userStories: [
      'bad-entry',
      {
        role: 'Team Member',
        goal: 'Create a project',
        benefit: 'Track work',
        criteria: 'WHEN form submitted THEN system SHALL save project',
        feature: 'Projects',
      },
    ],
    tasks: [
      null,
      {
        title: 'Create projects table & route',
        phase: 'Backend',
        hours: 14,
        dependsOn: ['T-0'],
        feature: 'Projects',
        endpointRef: '/api/projects',
        tableRef: 'projects',
        screenRef: 'Dashboard',
      },
      { title: '', estimatedHours: -5 },
    ],
    assumptions: ['Single org per user', '', 42, { ignored: true }],
    openQuestions: ['Require SSO on day one?'],
  }, { skipScaffoldRegen: true });

  assert.equal(normalized.userStories?.length, 1);
  assert.equal(normalized.userStories?.[0].id, 'US-2');
  assert.equal(normalized.userStories?.[0].asA, 'Team Member');
  assert.deepEqual(normalized.userStories?.[0].acceptanceCriteria, [
    'WHEN form submitted THEN system SHALL save project',
  ]);

  assert.equal(normalized.tasks?.length, 1);
  assert.equal(normalized.tasks?.[0].estimatedHours, 14);
  assert.deepEqual(normalized.tasks?.[0].dependencies, ['T-0']);
  assert.deepEqual(normalized.tasks?.[0].endpointRefs, ['/api/projects']);
  assert.deepEqual(normalized.tasks?.[0].tableRefs, ['projects']);
  assert.deepEqual(normalized.tasks?.[0].screenRefs, ['Dashboard']);
  assert.match(normalized.effort.time, /1 week.*14h across 1 tasks/);
  assert.deepEqual(normalized.assumptions, ['Single org per user', '42']);
  assert.deepEqual(normalized.openQuestions, ['Require SSO on day one?']);
});

test('Task 2: agent exports deterministically generate AGENTS.md, tasks.md, and Cursor rules without secrets', async () => {
  const { generateAgentExportFiles } = await import('../lib/agentExports');
  const bp = coerceBlueprintInput({
    appName: 'TaskFlow',
    description: 'Team task workspace',
    targetUsers: 'Product teams',
    complexity: 'Medium',
    stack: { framework: 'express', db: 'supabase', auth: 'jwt' },
    features: { authentication: ['JWT login'], core: ['Task boards'], admin: [], optional: [] },
    schema: [{ table: 'tasks', columns: [{ name: 'id', type: 'UUID', note: 'PK' }, { name: 'title', type: 'TEXT' }] }],
    endpoints: [{ method: 'POST', path: '/api/tasks', description: 'Create task', auth: true }],
    screens: [{ name: 'Board', icon: 'layout', components: 'Kanban grid' }],
    tasks: [
      { id: 'T-1', title: 'Add tasks table', phase: 'Backend', estimatedHours: 3, dependencies: [], tableRefs: ['tasks'], endpointRefs: ['/api/tasks'] },
    ],
    assumptions: ['Single workspace per team'],
  }, { skipScaffoldRegen: true });

  const agentFiles = generateAgentExportFiles(bp);
  const agentFilesAgain = generateAgentExportFiles(bp);
  assert.deepEqual(agentFiles, agentFilesAgain);

  assert.ok(agentFiles['AGENTS.md'].includes('TaskFlow'));
  assert.ok(agentFiles['AGENTS.md'].includes('/api/tasks'));
  assert.ok(agentFiles['AGENTS.md'].includes('Row Level Security'));
  assert.ok(agentFiles['AGENTS.md'].includes('npx build-coach check . --blueprint ./blueprint.json'));
  assert.ok(agentFiles['tasks.md'].includes('- [ ] **T-1: Add tasks table**'));
  assert.ok(agentFiles['tasks.md'].includes('npx build-coach check . --blueprint ./blueprint.json'));
  assert.ok(agentFiles['tasks.md'].includes('npm run typecheck && npm test'));
  assert.ok(agentFiles['.cursor/rules/project.mdc'].includes('TaskFlow'));
  assert.ok(agentFiles['blueprint.json']);
  assert.doesNotMatch(JSON.stringify(agentFiles), /sk-[a-zA-Z0-9]{10,}|gho_[a-zA-Z0-9]{10,}|JWT_SECRET=/);

  const monorepo = generateMonorepoFiles(bp);
  assert.equal(monorepo['blueprint.json'], agentFiles['blueprint.json']);
  assert.equal(monorepo['AGENTS.md'], agentFiles['AGENTS.md']);
  assert.equal(monorepo['tasks.md'], agentFiles['tasks.md']);
  assert.equal(monorepo['.cursor/rules/project.mdc'], agentFiles['.cursor/rules/project.mdc']);
});

test('Task 3: sandbox security check honestly reports unavailable when AGENT_SANDBOX_IMAGE is missing', async () => {
  const { runSandboxCheck } = await import('../lib/agent/sandbox');
  const prevImg = process.env.AGENT_SANDBOX_IMAGE;
  try {
    delete process.env.AGENT_SANDBOX_IMAGE;
    const result = await runSandboxCheck(
      { 'backend/src/app.ts': 'export const app = {};' },
      'security',
      '.',
      new AbortController().signal,
    );
    assert.equal(result.kind, 'security');
    assert.equal(result.status, 'unavailable');
    assert.match(result.output, /AGENT_SANDBOX_IMAGE is not configured/);
  } finally {
    if (prevImg === undefined) delete process.env.AGENT_SANDBOX_IMAGE;
    else process.env.AGENT_SANDBOX_IMAGE = prevImg;
  }
});

test('Task 6: specExports deterministically generate OpenAPI and SQL migration files in scaffold', async () => {
  const { generateOpenApiSpec, generateSqlMigration, generateSpecDocFiles } = await import('../lib/specExports');
  const bp = coerceBlueprintInput({
    appName: 'InvoiceHub',
    description: 'B2B invoicing and payments',
    targetUsers: 'Finance teams',
    features: { authentication: ['JWT'], core: ['Invoices'], admin: [], optional: [] },
    schema: [
      {
        table: 'customers',
        columns: [
          { name: 'id', type: 'UUID PRIMARY KEY' },
          { name: 'email', type: 'TEXT NOT NULL UNIQUE' },
        ],
      },
      {
        table: 'invoices',
        columns: [
          { name: 'id', type: 'UUID PRIMARY KEY' },
          { name: 'customer_id', type: 'UUID NOT NULL' },
          { name: 'amount_cents', type: 'INTEGER NOT NULL' },
        ],
      },
    ],
    endpoints: [
      { method: 'GET', path: '/api/invoices/:id', description: 'Get invoice', auth: true },
      { method: 'POST', path: '/api/invoices', description: 'Create invoice', auth: true },
    ],
    screens: [{ name: 'Invoices', icon: 'layout', components: 'Table' }],
  }, { skipScaffoldRegen: true });

  const openapiRaw = generateOpenApiSpec(bp);
  const openapi = JSON.parse(openapiRaw) as {
    openapi: string;
    info: { title: string };
    paths: Record<string, Record<string, { parameters?: Array<{ name: string }>; security?: unknown[] }>>;
    components: { schemas: Record<string, unknown> };
  };
  assert.equal(openapi.openapi, '3.0.3');
  assert.equal(openapi.info.title, 'InvoiceHub');
  assert.ok(openapi.components.schemas.invoices);
  assert.ok(openapi.paths['/api/invoices/{id}']?.get);
  assert.equal(openapi.paths['/api/invoices/{id}'].get.parameters?.[0]?.name, 'id');
  assert.ok(openapi.paths['/api/invoices']?.post);

  const sqlMigration = generateSqlMigration(bp);
  assert.match(sqlMigration, /CREATE TABLE IF NOT EXISTS/);
  assert.match(sqlMigration, /invoices/i);

  const docs = generateSpecDocFiles(bp);
  const monorepo = generateMonorepoFiles(bp);
  assert.equal(monorepo['docs/openapi.json'], docs['docs/openapi.json']);
  assert.equal(monorepo['backend/migrations/0001_init.sql'], docs['backend/migrations/0001_init.sql']);
});

test('Task 7: BlueprintRequestSchema raises idea limit to 5000 chars and appendIntakeToIdea formats clarifying answers', async () => {
  const { BlueprintRequestSchema, MAX_IDEA_LENGTH } = await import('../lib/types');
  const { appendIntakeToIdea } = await import('../lib/normalizeBlueprint');

  assert.equal(MAX_IDEA_LENGTH, 5000);
  const okIdea = 'a'.repeat(5000);
  const valid = BlueprintRequestSchema.safeParse({
    idea: okIdea,
    intake: {
      audience: 'Clinic coordinators and patients',
      scope: 'Appointments and reminders only',
      integrations: 'Twilio SMS, Stripe',
    },
  });
  assert.equal(valid.success, true);

  const tooLong = BlueprintRequestSchema.safeParse({ idea: 'a'.repeat(5001) });
  assert.equal(tooLong.success, false);

  assert.equal(appendIntakeToIdea('Build an app'), 'Build an app');
  assert.equal(appendIntakeToIdea('Build an app', { audience: '  ', scope: '' }), 'Build an app');
  const enriched = appendIntakeToIdea('Build an app', {
    audience: 'B2B teams',
    scope: 'Core CRM only',
    integrations: 'Slack webhooks',
  });
  assert.match(enriched, /Clarifying Intake Context:/);
  assert.match(enriched, /Target users & roles: B2B teams/);
  assert.match(enriched, /MVP scope & constraints: Core CRM only/);
  assert.match(enriched, /Must-have integrations: Slack webhooks/);
});

test('Task 8: specExports deterministically generate Prisma schema and Postman v2.1 collection', async () => {
  const { generatePrismaSchema, generatePostmanCollection, generateSpecDocFiles } = await import('../lib/specExports');
  const bp = coerceBlueprintInput({
    appName: 'TrackFlow',
    description: 'Order tracking API',
    targetUsers: 'Ops teams',
    stack: { framework: 'express', db: 'postgres', auth: 'jwt' },
    features: { authentication: ['JWT'], core: ['Orders'], admin: [], optional: [] },
    schema: [
      {
        table: 'orders',
        columns: [
          { name: 'id', type: 'UUID PRIMARY KEY' },
          { name: 'tracking_code', type: 'TEXT NOT NULL UNIQUE' },
          { name: 'total_amount', type: 'NUMERIC NOT NULL' },
          { name: 'created_at', type: 'TIMESTAMP NOT NULL' },
        ],
      },
    ],
    endpoints: [
      { method: 'GET', path: '/api/orders/:orderId', description: 'Fetch single order', auth: true },
      { method: 'POST', path: '/api/orders', description: 'Create order', auth: true },
    ],
    screens: [{ name: 'Orders', icon: 'layout', components: 'Table' }],
  }, { skipScaffoldRegen: true });

  const prisma = generatePrismaSchema(bp);
  assert.match(prisma, /provider = "postgresql"/);
  assert.match(prisma, /model Orders \{/);
  assert.match(prisma, /tracking_code String @unique/);
  assert.match(prisma, /total_amount Float/);
  assert.match(prisma, /created_at DateTime @default\(now\(\)\)/);

  const postmanRaw = generatePostmanCollection(bp);
  const postman = JSON.parse(postmanRaw) as {
    info: { name: string; schema: string };
    item: Array<{ request: { method: string; auth?: { type: string }; body?: { mode: string }; url: { raw: string } } }>;
  };
  assert.equal(postman.info.name, 'TrackFlow Collection');
  assert.match(postman.info.schema, /v2\.1\.0\/collection\.json/);
  assert.equal(postman.item.length, 2);
  assert.equal(postman.item[0].request.url.raw, '{{baseUrl}}/api/orders/:orderId');
  assert.equal(postman.item[0].request.auth?.type, 'bearer');
  assert.equal(postman.item[1].request.method, 'POST');
  assert.equal(postman.item[1].request.body?.mode, 'raw');

  const docs = generateSpecDocFiles(bp);
  const monorepo = generateMonorepoFiles(bp);
  assert.equal(monorepo['prisma/schema.prisma'], docs['prisma/schema.prisma']);
  assert.equal(monorepo['docs/postman_collection.json'], docs['docs/postman_collection.json']);
});

test('Component 6: generateBlueprintJsonFile emits canonical Build Coach spec with stack, screen paths, and sourceBuildx', async () => {
  const { generateAgentExportFiles, generateBlueprintJsonFile } = await import('../lib/agentExports');

  const bp = coerceBlueprintInput({
    appName: 'CoachShop',
    description: 'Neighborhood retail portal',
    targetUsers: 'Shoppers and staff',
    complexity: 'Medium',
    features: { authentication: ['Sign in'], core: ['Browse items'], admin: ['Manage stock'], optional: [] },
    schema: [{ table: 'products', columns: [{ name: 'id', type: 'UUID PRIMARY KEY' }] }],
    endpoints: [{ method: 'GET', path: 'api/products', description: 'List products', auth: false }],
    screens: [
      { name: 'Home', icon: 'home', components: 'Featured products' },
      { name: 'Sign In', icon: 'lock', components: 'Auth form' },
      { name: 'Dashboard', icon: 'grid', components: 'Metrics' },
      { name: 'Order History', path: 'orders/history', icon: 'list', components: 'Orders table' },
    ],
    architecture: {
      frontend: 'Next.js 14 App Router',
      backend: 'Fastify + Node.js',
      database: 'MongoDB Atlas',
      auth: 'Clerk',
      hosting: 'Vercel',
      flow: 'Next.js -> Fastify -> Mongo',
    },
    code: {
      frontend: 'export default function App() { return null; }',
      backend: 'export const server = {};',
      sql: '// large code should not bloat blueprint.json',
      files: { 'frontend/src/app/page.tsx': 'export default function Page() {}' },
    },
    diagrams: { er: 'erDiagram', arch: 'flowchart TD', apiFlow: 'sequenceDiagram' },
    githubUrl: 'https://github.com/acme/coach-shop',
  }, { skipScaffoldRegen: true });

  // Normalized blueprint preserves explicit screen.path without injecting paths on omitted screens
  assert.equal(bp.screens[0].path, undefined);
  assert.equal(bp.screens[3].path, '/orders/history');

  const rawJson = generateBlueprintJsonFile(bp, {
    buildxId: 'bp_123456',
    buildxUrl: 'https://my-buildx.vercel.app/blueprint/bp_123456',
  });

  // Does not mutate caller's screens array
  assert.equal(bp.screens[0].path, undefined);

  const parsed = JSON.parse(rawJson) as Record<string, any>;
  assert.equal(parsed.appName, 'CoachShop');
  assert.deepEqual(parsed.stack, { framework: 'fastify', db: 'mongo', auth: 'clerk' });
  assert.equal(parsed.code, undefined);
  assert.equal(parsed.diagrams, undefined);
  assert.equal(parsed.endpoints[0].path, '/api/products');
  assert.deepEqual(
    parsed.screens.map((s: { name: string; path: string }) => [s.name, s.path]),
    [
      ['Home', '/'],
      ['Sign In', '/login'],
      ['Dashboard', '/dashboard'],
      ['Order History', '/orders/history'],
    ]
  );
  assert.deepEqual(parsed.sourceBuildx, {
    id: 'bp_123456',
    url: 'https://my-buildx.vercel.app/blueprint/bp_123456',
    githubUrl: 'https://github.com/acme/coach-shop',
  });

  // Fallback stack inference for Next.js + Supabase + NextAuth when stack is absent
  const nextJson = JSON.parse(
    generateBlueprintJsonFile({
      ...bp,
      stack: undefined,
      githubUrl: undefined,
      architecture: {
        frontend: 'Next.js App Router',
        backend: 'Next.js API Routes',
        database: 'Supabase PostgreSQL',
        auth: 'NextAuth.js',
        hosting: 'Vercel',
        flow: 'App Router',
      },
    })
  ) as Record<string, any>;
  assert.deepEqual(nextJson.stack, { framework: 'next', db: 'supabase', auth: 'nextauth' });
  assert.equal(nextJson.sourceBuildx, undefined);

  // Agent exports, monorepo files, and fallback tasks.md all embed blueprint.json & CLI verification guidance
  const meta = { buildxId: 'bp_123456', buildxUrl: 'https://my-buildx.vercel.app/blueprint/bp_123456' };
  const agentFiles = generateAgentExportFiles(bp, meta);
  const monorepo = generateMonorepoFiles(bp, meta);
  assert.equal(agentFiles['blueprint.json'], rawJson);
  assert.equal(monorepo['blueprint.json'], rawJson);
  assert.ok(agentFiles['tasks.md'].includes('npm run typecheck && npm test'));
  assert.ok(agentFiles['tasks.md'].includes('npx build-coach check . --blueprint ./blueprint.json'));
  assert.ok(agentFiles['AGENTS.md'].includes('npx build-coach check . --blueprint ./blueprint.json'));

  // streamScaffoldZip embeds blueprint.json in both mode='agent' and mode='full' (including savedFiles)
  const collectZip = (mode: 'agent' | 'full', savedFiles?: Record<string, string>) =>
    new Promise<Buffer>((resolve, reject) => {
      const stream = new PassThrough() as unknown as PassThrough & { setHeader: (k: string, v: string) => void };
      const chunks: Buffer[] = [];
      stream.setHeader = () => {};
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
      streamScaffoldZip(bp, stream as unknown as any, savedFiles, { mode, meta });
    });

  const agentZip = await collectZip('agent');
  assert.ok(agentZip.includes(Buffer.from('blueprint.json')));
  assert.ok(agentZip.includes(Buffer.from('AGENTS.md')));

  const fullZip = await collectZip('full', {
    'blueprint.json': '{"stale":true}',
    'frontend/src/App.tsx': 'export default function App() { return null; }',
  });
  assert.ok(fullZip.includes(Buffer.from('blueprint.json')));
  assert.ok(fullZip.includes(Buffer.from('frontend/src/App.tsx')));
});

test('Component 6: applyBlueprintFallbacks and coerceBlueprintInput sanitize malformed effort.cost and derive screen paths', () => {
  assert.equal(deriveScreenPath('Home'), '/');
  assert.equal(deriveScreenPath('Landing Page'), '/');
  assert.equal(deriveScreenPath('Login'), '/login');
  assert.equal(deriveScreenPath('Sign In'), '/login');
  assert.equal(deriveScreenPath('Dashboard'), '/dashboard');
  assert.equal(deriveScreenPath('UserProfile'), '/user-profile');

  const base = {
    appName: 'BudgetCheck',
    description: 'Effort sanitization test',
    targetUsers: 'Analysts',
    schema: [{ table: 'items', columns: [{ name: 'id', type: 'UUID' }] }],
    endpoints: [{ method: 'GET', path: '/api/items', description: 'List items', auth: false }],
    screens: [{ name: 'Items', icon: 'layout', components: 'List' }],
  };

  const withCommaCost = applyBlueprintFallbacks({
    ...base,
    effort: { time: '2 weeks', complexity: 'Medium', cost: ',000', team: '2 devs' },
  }, { skipScaffoldRegen: true });
  assert.equal(withCommaCost.effort.cost, 'Estimate on request');

  const coercedComma = coerceBlueprintInput({
    ...base,
    effort: { time: '2 weeks', complexity: 'Medium', cost: ' ,000 - $12,000', team: '2 devs' },
  }, { skipScaffoldRegen: true });
  assert.equal(coercedComma.effort.cost, 'Estimate on request');

  const coercedDollarComma = coerceBlueprintInput({
    ...base,
    effort: { time: '2 weeks', complexity: 'Medium', cost: '$,000', team: '2 devs' },
  }, { skipScaffoldRegen: true });
  assert.equal(coercedDollarComma.effort.cost, 'Estimate on request');

  const validCost = coerceBlueprintInput({
    ...base,
    effort: { time: '2 weeks', complexity: 'Medium', cost: '$8,000', team: '2 devs' },
  }, { skipScaffoldRegen: true });
  assert.equal(validCost.effort.cost, '$8,000');
});

test('All Postgres public tables enforce Supabase RLS and revoke anon access', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dbSrc = fs.readFileSync(path.resolve(__dirname, '../../src/lib/db.ts'), 'utf8');
  const storeSrc = fs.readFileSync(path.resolve(__dirname, '../../src/lib/agent/store.ts'), 'utf8');
  const queueSrc = fs.readFileSync(path.resolve(__dirname, '../../src/lib/agent/queue.ts'), 'utf8');

  for (const tbl of [
    'users',
    'blueprints',
    'chat_messages',
    'model_usage',
    'blueprint_files',
    'blueprint_versions',
    'llm_model_cooldowns',
    'agent_runs',
    'agent_jobs',
    'agent_workers',
    'agent_admissions',
  ]) {
    const combined = `${dbSrc}\n${storeSrc}\n${queueSrc}`;
    assert.match(combined, new RegExp(`ALTER TABLE (?:public\\.)?${tbl} ENABLE ROW LEVEL SECURITY`), `${tbl} missing RLS`);
  }
  assert.match(storeSrc, /REVOKE ALL ON agent_runs FROM anon/);
  assert.match(queueSrc, /REVOKE ALL ON agent_jobs, agent_workers, agent_admissions FROM anon/);
  assert.match(dbSrc, /REVOKE ALL ON public\.llm_model_cooldowns FROM anon/);
});

test('AUTO_FIX pipeline prioritizes fast verified fallbacks and GeminiProvider bounds per-attempt timeout', async () => {
  const { GeminiProvider } = await import('../lib/llm/gemini');
  const provider = new GeminiProvider('gemini-4-hydrogen') as unknown as { timeout: number };
  assert.equal(provider.timeout, 45000);
  assert.equal(PIPELINE_ROUTES.AUTO_FIX.fallback, 'gemini-3.5-flash-lite');
  assert.ok(PIPELINE_ROUTES.AUTO_FIX.alternates?.includes('openrouter-free'));
});

test('starter template choice matches whole words and ignores icon names', () => {
  const app = (appName: string, description = '', core: string[] = [], icon = 'layout') =>
    ({
      appName,
      description,
      screens: [{ name: 'Items', icon, components: 'Item list and form' }],
      features: { authentication: ['Sign in'], core, admin: [], optional: [] },
    }) as unknown as Blueprint;

  // Partial words and icon names used to pick an unrelated template.
  assert.equal(detectAppDomain(app('Audit Tasks', 'A task tracking application', [], 'code')), null);
  assert.equal(detectAppDomain(app('Digital wedding planner')), null); // di-git-al
  assert.equal(detectAppDomain(app('Therapist booking')), null); // ther-api-st
  assert.equal(detectAppDomain(app('Social media scheduler')), null); // med-ia
  assert.equal(detectAppDomain(app('School leaderboard')), null); // lead-erboard
  assert.equal(detectAppDomain(app('Team outfit planner')), null); // out-fit
  // One everyday word is not enough on its own.
  assert.equal(detectAppDomain(app('Recipe box', 'Store recipes and share them', ['Export via API'])), null);

  assert.equal(detectAppDomain(app('FlowCRM', 'Track deals and leads')), 'crm');
  assert.equal(detectAppDomain(app('CareDesk', 'Patient triage for clinics')), 'medical');
  assert.equal(detectAppDomain(app('ShipLog', 'Deployment history for developers')), 'dev');
  assert.equal(detectAppDomain(app('Biteswift', 'Food delivery for busy teams')), 'commerce');

  const source = generateFrontendApp(app('Audit Tasks', 'A task tracking application', [], 'code'));
  assert.doesNotMatch(source, /Developer Console|All Systems Operational/);
});

test('preview layout is chosen by whole words, so an ordinary web app is not shown in a phone', () => {
  const layout = (appName: string, description = '') => deriveLayoutParadigm({ appName, description });
  const dashboard = 'LEFT_SIDEBAR_DASHBOARD';
  assert.equal(layout('Audit Tasks', 'A task tracking application'), dashboard); // app-lication
  assert.equal(layout('Expense app', 'An app to split bills'), dashboard);
  assert.equal(layout('History notes', 'A profitable outfit planner'), dashboard); // story, fit
  assert.equal(layout('Social media scheduler', 'Plan posts for a brand'), dashboard);
  assert.equal(layout('Recipe box', 'Store recipes in order to share them'), dashboard);
  assert.equal(layout('Therapist booking', 'A mobile-friendly calendar'), dashboard); // api

  assert.equal(layout('FitPal', 'Workout tracking for beginners'), 'MOBILE_EMULATOR_SHELL');
  assert.equal(layout('Trail notes', 'A mobile app for hikers'), 'MOBILE_EMULATOR_SHELL');
  assert.equal(layout('ShopEase', 'Buy handmade goods'), 'TOP_NAV_STOREFRONT');
  assert.equal(layout('Biteswift', 'Food delivery for busy teams'), 'TOP_NAV_STOREFRONT');
  assert.equal(layout('DevConnect', 'Telemetry for developers'), 'SPLIT_CONSOLE');
  assert.equal(deriveLayoutParadigm({ appName: 'Notes', layoutParadigm: 'FULLSCREEN_CANVAS' }), 'FULLSCREEN_CANVAS');
});

test('the general starter page shows the project\'s own data shape, never invented business figures', () => {
  const column = (name: string, type: string) => ({ name, type });
  const bp = {
    appName: 'Streaks',
    description: 'Daily habits "for teams"',
    screens: [{ name: 'Habits', icon: 'layout', components: 'Habit list' }],
    features: { authentication: [], core: ['Check in every day', 'See your streak'], admin: [], optional: [] },
    schema: [
      { table: 'users', columns: [column('id', 'uuid'), column('email', 'text')] },
      {
        table: 'daily_habits',
        columns: [
          column('id', 'uuid'), column('user_id', 'uuid'), column('title', 'text'), column('is_done', 'boolean'),
          column('streak_length', 'integer'), column('meta', 'jsonb'), column('due_date', 'date'), column('created_at', 'timestamp'),
        ],
      },
    ],
  } as unknown as Blueprint;

  const source = generateFrontendApp(bp);
  assert.doesNotMatch(source, /\$\d|Revenue|Acme|Vercel|Enterprise|SLA|user_id|jsonb|created_at/);
  for (const text of ['Daily habits', 'Add daily habit', 'Sample title 1', 'Streak length', 'Check in every day', 'Sample data'])
    assert.ok(source.includes(text), text);
  assert.ok(isPlausibleFrontendApp(source));

  // A blueprint with no usable tables still gets a page.
  const empty = generateFrontendApp({ appName: 'Blank', screens: [], features: {}, schema: [] } as unknown as Blueprint);
  assert.ok(empty.includes('Sample name 1') && isPlausibleFrontendApp(empty));
});

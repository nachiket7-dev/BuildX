// Isolated E2E server using disposable fallback DB and fixture-backed mock provider.
// Never calls real external model APIs, GitHub or a mail service.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.E2E_PORT || 4199);
process.env.NODE_PATH = ['backend/node_modules', 'node_modules'].map((folder) => path.join(root, folder)).join(path.delimiter);
Module._initPaths();

for (const key of Object.keys(process.env)) {
  if (/API_KEY|DATABASE_URL|JWT_SECRET|AGENT_QUEUE_ENABLED|FRONTEND_URL|ALLOWED_ORIGINS|GITHUB_CLIENT/.test(key)) {
    delete process.env[key];
  }
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-e2e-'));
Object.assign(process.env, {
  JWT_SECRET: 'e2e-smoke-secret-not-production-012345',
  ALLOW_DB_FALLBACK: 'true',
  NODE_ENV: 'test',
  AGENT_RUN_DIRECTORY: path.join(temp, 'runs'),
  GEMINI_API_KEY: 'e2e-mock-key',
  ALLOWED_ORIGINS: `http://127.0.0.1:${port}`,
  BUILDX_APP_URL: `http://127.0.0.1:${port}`,
  GITHUB_CLIENT_ID: 'e2e-client',
  GITHUB_CLIENT_SECRET: 'e2e-secret',
  BREVO_API_KEY: 'e2e-mail-key',
  MAIL_FROM: 'BuildX <hello@example.com>',
});

const distDir = path.join(root, 'backend/dist');
fs.cpSync(distDir, path.join(temp, 'backend/dist'), { recursive: true });
const load = (rel) => require(path.join(temp, 'backend/dist', rel));

const fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'),
);
const { sendSSE } = load('lib/stream.js');
const { coerceBlueprintInput } = load('lib/normalizeBlueprint.js');

const buildMockBlueprint = (stack) =>
  coerceBlueprintInput({
    ...fixture,
    ...(stack ? { stack } : {}),
    userStories: [
      {
        id: 'US-1',
        title: 'Track task items',
        asA: 'team member',
        iWant: 'create and review task items',
        soThat: 'daily progress stays visible',
        acceptanceCriteria: ['WHEN item form is submitted THEN system SHALL persist item to items table'],
        featureRef: 'Manage tasks',
      },
    ],
    tasks: [
      {
        id: 'T-1',
        title: 'Create items table and API routes',
        phase: 'Backend',
        estimatedHours: 4,
        dependencies: [],
        featureRef: 'Manage tasks',
        endpointRefs: ['/api/items'],
        tableRefs: ['items'],
        screenRefs: ['Items'],
      },
    ],
    assumptions: ['Single workspace per team'],
    openQuestions: ['Require recurring reminders?'],
  });

const { mailsTo, scriptServices } = require('./scripted-services.cjs');
scriptServices();
const { behave, scriptedProvider } = require('./scripted-model.cjs');
const provider = scriptedProvider(load('scripts/scriptedAnswers.js'));
const router = load('lib/llm/router.js');
router.getLLMProvider = () => provider;

const agentBlueprintLib = load('lib/agent/blueprint.js');
const realBuildBlueprint = agentBlueprintLib.buildBlueprint;
agentBlueprintLib.buildBlueprint = async (_idea, model, stack, sink, signal, existing, ...rest) => {
  if (existing) return realBuildBlueprint(_idea, model, stack, sink, signal, existing, ...rest);
  const bp = { ...buildMockBlueprint(stack), modelUsed: model || 'gemini-3.8-flash' };
  sink?.status?.('Drafting mock fixture specification...');
  sink?.progress?.(35);
  sink?.section?.('appName', bp.appName);
  sink?.section?.('features', bp.features);
  sink?.section?.('schema', bp.schema);
  sink?.section?.('endpoints', bp.endpoints);
  sink?.section?.('screens', bp.screens);
  sink?.complete?.(bp);
  return bp;
};

const orchestratorLib = load('lib/orchestrator.js');
orchestratorLib.generateBlueprintAgentic = async (_idea, res, model, stack) => {
  const bp = { ...buildMockBlueprint(stack), modelUsed: model || 'gemini-3.8-flash' };
  sendSSE(res, 'status', { message: 'Drafting blueprint from mock fixture...' });
  sendSSE(res, 'progress', { percent: 45 });
  sendSSE(res, 'section', { key: 'appName', value: bp.appName });
  sendSSE(res, 'section', { key: 'features', value: bp.features });
  sendSSE(res, 'section', { key: 'schema', value: bp.schema });
  sendSSE(res, 'section', { key: 'endpoints', value: bp.endpoints });
  sendSSE(res, 'section', { key: 'screens', value: bp.screens });
  sendSSE(res, 'complete', bp);
  return bp;
};

const { execFileSync } = require('node:child_process');
const apiApp = load('app.js').default;
const express = require('express');
const serverApp = express();
const frontendDist = path.join(temp, 'frontend-dist');
const viteBin = [
  path.join(root, 'frontend', 'node_modules', '.bin', 'vite'),
  path.join(root, 'node_modules', '.bin', 'vite'),
].find((p) => fs.existsSync(p));
if (!viteBin) throw new Error('Unable to locate vite binary');
execFileSync(viteBin, ['build', '--outDir', frontendDist, '--emptyOutDir'], {
  cwd: path.join(root, 'frontend'),
  env: { ...process.env, VITE_API_URL: '', VITE_GITHUB_CLIENT_ID: 'e2e-client' },
  stdio: 'inherit',
});

// All tests come from this computer. Counted per account, they stay below the limits per address.
apiApp.set('trust proxy', 1);
let strangers = 0;
serverApp.use('/api', (req, res, next) => {
  const visitor = createHash('sha256').update(req.headers.authorization ?? `stranger ${++strangers}`).digest();
  req.headers['x-forwarded-for'] = `10.${visitor.subarray(0, 3).join('.')}`;
  req.url = '/api' + req.url;
  apiApp(req, res, next);
});
serverApp.get('/health', (req, res, next) => {
  apiApp(req, res, next);
});
serverApp.post('/e2e/model', express.json(), async (req, res) => {
  // Models that failed in one test would otherwise rest in the next one.
  await router.resetAllCooldowns();
  res.json(behave(req.body));
});
serverApp.get('/e2e/mails', (req, res) => {
  res.json(mailsTo(req.query.to));
});
/** Projects of the person with this token, as if they had been made one after the other. */
serverApp.post('/e2e/projects', express.json(), async (req, res) => {
  const { token, count, isPublic = false } = req.body;
  const { userId } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  const ids = [];
  for (let number = 1; number <= count; number++) {
    const blueprint = { ...buildMockBlueprint(), appName: `Project ${number}` };
    ids.push(await load('lib/db.js').saveBlueprint(blueprint.appName, blueprint, userId, isPublic));
  }
  res.json(ids);
});
// The frame of the preview has no origin of its own, and may only load its files with this header.
serverApp.use('/preview-runtime', (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});
serverApp.use(express.static(frontendDist));
serverApp.get('*', (_req, res) => {
  res.sendFile(path.join(frontendDist, 'index.html'));
});

const server = serverApp.listen(port, '127.0.0.1', () => {
  console.log(`[E2E Mock Server] Listening on http://127.0.0.1:${port}`);
});

const shutdown = () => {
  server.closeAllConnections();
  server.close(() => {
    fs.rmSync(temp, { recursive: true, force: true });
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

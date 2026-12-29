// Real HTTP and disposable database; provider boundary is stubbed, never live data.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const Module = require('node:module');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
process.env.NODE_PATH = ['backend/node_modules', 'node_modules'].map((folder) => path.join(root, folder)).join(path.delimiter);
Module._initPaths();
for (const key of Object.keys(process.env)) if (/API_KEY|DATABASE_URL|JWT_SECRET|AGENT_QUEUE_ENABLED/.test(key)) delete process.env[key];
Object.assign(process.env, { JWT_SECRET: 'isolated-test-not-production', ALLOW_DB_FALLBACK: 'true', NODE_ENV: 'test' });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'buildx-http-'));
process.env.AGENT_RUN_DIRECTORY = path.join(temp, 'runs');
fs.cpSync(path.join(root, 'backend/dist'), path.join(temp, 'backend/dist'), { recursive: true });
const load = file => require(path.join(temp, 'backend/dist', file));
const db = load('lib/db.js');
const store = load('lib/agent/store.js');
const { revision } = load('lib/agent/validation.js');
const { answerTo, goodCode, subjectsOf } = load('scripts/scriptedAnswers.js');
// Stands in for the AI that writes apps. Its answers are correct unless a test changes the one for a file.
const answers = {};
let asked = [];
load('lib/codegen/askModel.js').modelAsker = () => async (messages, { signal }) => {
  asked.push(...subjectsOf(messages));
  const text = await answerTo(messages, subject => answers[subject]?.(messages, signal));
  signal.throwIfAborted();
  return { text, model: 'scripted' };
};
load('lib/agent/engine.js').runEngineeringAgent = async (prompt, files, options) => {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(resolve, 180);
    options.signal.addEventListener('abort', () => { clearTimeout(timeout); reject(new Error('cancelled')); }, { once: true });
  });
  if (prompt === 'concurrent edit') await db.saveBlueprintFile(projectId, 'main.ts', 'export const n = 9;', 'typescript');
  return { message: 'Prepared test change', revision: revision(Object.fromEntries(files.map(f => [f.path, f.content]))), stagedDiffs: { 'main.ts': { original: 'export const n = 1;', modified: 'export const n = 2;' } }, modifiedFiles: [{ path: 'main.ts', content: 'export const n = 2;' }] };
};
const server = load('app.js').default.listen(0, '127.0.0.1');
let base, projectId;
async function request(route, method = 'GET', body, token) {
  return fetch(base + route, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
}
/** Gives up only when something hangs: GitHub's computers need several times as long as others. */
async function until(isDone, problem) {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) if (await isDone()) return;
  assert.fail(problem);
}
/** A run after its end, as the browser gets it. The waiting asks the storage, because the server only answers 60 of these requests a minute. */
async function endedRun(id, runId, token) {
  await until(async () => (await store.readRun(runId)).status !== 'running', 'The run did not end');
  return (await request(`/api/agent/${id}/runs/${runId}`, 'GET', undefined, token)).json();
}
async function run() {
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
  const signup = await request('/api/auth/signup', 'POST', { name: 'Test', email: 'test@example.test', password: 'test-pass-123' });
  assert.equal(signup.status, 201);
  const { token, user } = await signup.json();
  const bp = JSON.parse(fs.readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json')));
  projectId = await db.saveBlueprint('Test workspace', bp, user.id);
  const vfs = `/api/blueprints/${projectId}/vfs`;
  assert.deepEqual((await (await request(vfs, 'GET', undefined, token)).json()).data.files, []);
  await db.saveBlueprintFile(projectId, 'main.ts', 'export const n = 1;', 'typescript');
  await request(vfs + '/init', 'POST', {}, token);
  assert.equal((await db.getBlueprintFiles(projectId)).length, 1);
  assert.equal((await request(vfs + '/file', 'PUT', { path: 'main.ts', content: 'bad', expectedContent: 'stale' }, token)).status, 409);
  assert.equal((await request('/api/auth/login', 'POST', { email: {}, password: 'x' })).status, 400);
  const endpoint = `/api/agent/${projectId}`;
  let response = await request(endpoint + '/chat', 'POST', { prompt: 'normal', requestId: randomUUID() }, token);
  let stream = await response.text();
  assert.match(stream, /event: done/);
  assert.doesNotMatch(stream, /event: error/);
  assert.equal((await db.getBlueprintFiles(projectId))[0].content, 'export const n = 1;');
  response = await request(endpoint + '/chat', 'POST', { prompt: 'concurrent edit' }, token);
  stream = await response.text();
  assert.match(stream, /Your project has changed in the meantime/);
  assert.doesNotMatch(stream, /event: staged_diff/);
  const runId = randomUUID();
  response = await request(endpoint + '/chat', 'POST', { prompt: 'cancel this', requestId: runId }, token);
  assert.equal((await request(endpoint + '/chat', 'POST', { prompt: 'competing' }, token)).status, 409);
  assert.equal((await request(endpoint + '/runs/' + runId + '/cancel', 'POST', {}, token)).status, 200);
  stream = await response.text();
  assert.match(stream, /event: error/);
  assert.doesNotMatch(stream, /event: done/);
  const saved = await (await request(endpoint + '/runs/' + runId, 'GET', undefined, token)).json();
  assert.equal(saved.status, 'cancelled');
  assert.equal((await db.getBlueprintFiles(projectId))[0].content, 'export const n = 9;');
  const detachedId = randomUUID();
  response = await request(endpoint + '/chat', 'POST', {prompt:'detached',requestId:detachedId}, token);
  await response.body.cancel();
  const detached = await endedRun(projectId, detachedId, token);
  assert.equal(detached.status,'completed');
  assert.ok(detached.events.some(event=>event.event==='done'));
  assert.ok((await (await request(endpoint+'/runs','GET',undefined,token)).json()).runs.some(run=>run.id===detachedId));
  await db.saveBlueprintFile(projectId,'frontend/src/App.tsx','export default () => <p>Actual saved edit</p>;','typescript');
  await db.saveBlueprintFile(projectId,'backend/.env','SECRET=private','text');
  const preview = await (await request('/api/blueprint/'+projectId+'/preview/source','GET',undefined,token)).json();
  assert.match(preview.files['frontend/src/App.tsx'],/Actual saved edit/);
  assert.equal(preview.files['backend/.env'],undefined);
  assert.equal((await request('/api/blueprint/'+projectId+'/preview/source')).status,404);
  await codeGeneration(bp, user.id, token);
  console.log('HTTP integration passed: code generation, pure reads, idempotent init, stale-edit conflict, input validation, SSE completion, candidate isolation, concurrent edits, run locking and cancellation.');
}
async function codeGeneration(blueprint, userId, token) {
  const PAGE = 'frontend/src/pages/ItemsPage.tsx';
  const LAYOUT = 'frontend/src/components/Layout.tsx';
  const newProject = () => db.saveBlueprint('Generated project', blueprint, userId);
  const filesOf = async id => Object.fromEntries((await db.getBlueprintFiles(id)).map(file => [file.path, file.content]));
  const history = async id => (await (await request(`/api/agent/${id}/runs`, 'GET', undefined, token)).json()).runs;
  const edit = (id, path, content) => request(`/api/blueprints/${id}/vfs/file`, 'PUT', { path, content }, token).then(response => response.status);
  const events = stream => Object.fromEntries([...stream.matchAll(/^event: (\w+)\ndata: (.*)$/gm)].map(match => [match[1], JSON.parse(match[2])]));
  const generateIn = async (id, body = {}) => events(await (await request(`/api/blueprint/${id}/codegen`, 'POST', body, token)).text());
  // Starts a generation that waits with the page until `finish` is called or it is stopped.
  const startIn = async id => {
    let finish;
    const finished = new Promise(resolve => { finish = resolve; });
    const reached = new Promise(resolve => {
      answers[PAGE] = async (_messages, signal) => {
        resolve();
        await Promise.race([finished, new Promise(done => signal.addEventListener('abort', done, { once: true }))]);
      };
    });
    const reader = (await request(`/api/blueprint/${id}/codegen`, 'POST', {}, token)).body.getReader();
    let stream = '';
    const read = async () => {
      const { done, value } = await reader.read();
      if (!done) stream += Buffer.from(value);
      return !done;
    };
    while (!events(stream).run_started && await read());
    const rest = (async () => { while (await read()); })();
    await reached;
    await until(() => stream.includes('"id":"look","state":"done"'), 'The look was not finished');
    delete answers[PAGE];
    return { runId: events(stream).run_started.runId, finish, disconnect: () => reader.cancel(), rest: async () => { await rest; return events(stream); } };
  };
  const stop = (id, runId) => request(`/api/agent/${id}/runs/${runId}/cancel`, 'POST', {}, token).then(response => response.status);
  const ended = (id, runId) => endedRun(id, runId, token);

  // The starter project of a blueprint that had one more screen at that time.
  const OLD_PAGE = 'frontend/src/pages/ArchivePage.tsx';
  const newStarter = async () => {
    const id = await db.saveBlueprint('Generated project', { ...blueprint, screens: [...blueprint.screens, { ...blueprint.screens[0], name: 'Archive' }] }, userId);
    await request(`/api/blueprints/${id}/vfs/init`, 'POST', {}, token);
    await db.updateBlueprintJson(id, userId, blueprint, { versionSource: 'refine' });
    assert.ok((await filesOf(id))[OLD_PAGE]);
    return id;
  };

  // A project that nobody has edited gets its files right away, also when the starter project is in it already.
  const id = await newStarter();
  let { codegen_plan: plan, codegen_files: lastSaved, codegen_done: result } = await generateIn(id);
  const files = await filesOf(id);
  assert.match(files[PAGE], /Written by the AI/);
  assert.match(files['frontend/src/index.css'], /120 60 20/);
  assert.equal(OLD_PAGE in files, false, 'the new app does not use this file of the starter');
  assert.deepEqual([plan.direct, plan.parts.map(part => part.id)], [true, ['data', 'look', 'page:Items']]);
  assert.ok(lastSaved.paths.length);
  assert.deepEqual([result.filesGenerated, result.written, result.total, result.checksPassed], [Object.keys(files).length, 3, 3, true]);
  assert.deepEqual([result.stagedDiffs, result.note], [undefined, undefined]);
  assert.deepEqual((await history(id)).map(run => [run.status, run.reviewable, run.resumable]), [['completed', false, false]]);

  // A finished app keeps its files until the new ones are accepted. Files that a person added stay.
  await edit(id, 'frontend/src/mine.ts', 'export const mine = true;');
  answers[PAGE] = messages => goodCode(PAGE, messages).replace('Written by the AI', 'A second version');
  result = (await generateIn(id)).codegen_done;
  delete answers[PAGE];
  assert.deepEqual(Object.keys(result.stagedDiffs), [PAGE]);
  assert.equal(result.stagedDiffs[PAGE].original, files[PAGE]);
  assert.match(result.stagedDiffs[PAGE].modified, /A second version/);
  assert.deepEqual(result.editedMeanwhile, []);
  assert.equal((await filesOf(id))[PAGE], files[PAGE]);
  assert.equal((await history(id))[0].reviewable, true);
  const remove = (expectedContent, by = token) => request(`/api/blueprints/${id}/vfs/file`, 'DELETE', { path: 'README.md', expectedContent }, by).then(response => response.status);
  assert.equal(await remove('something else'), 409);
  assert.equal(await remove(files['README.md'], null), 401);
  assert.equal(await remove(files['README.md']), 200);
  assert.equal('README.md' in await filesOf(id), false);
  assert.equal(await remove(files['README.md']), 200, 'repeating it is harmless');

  // Stopping keeps what is finished and frees the project. The next generation goes on from there.
  const second = await newProject();
  const stopped = await startIn(second);
  assert.equal((await request(`/api/blueprint/${second}/codegen`, 'POST', {}, token)).status, 409);
  assert.equal(await stop(second, stopped.runId), 200);
  let { error } = await stopped.rest();
  assert.equal(error.cancelled, true);
  assert.equal(error.error, 'You stopped the generation. 2 of 3 files are finished and saved in your project. You can continue at any time.');
  assert.equal((await ended(second, stopped.runId)).status, 'cancelled');
  const partly = await filesOf(second);
  assert.match(partly['frontend/src/index.css'], /120 60 20/);
  assert.ok(partly[PAGE] && !/Written by the AI/.test(partly[PAGE]), 'the page is there in its simple version');
  // What a person does with a finished file meanwhile is not undone.
  await edit(second, LAYOUT, `${partly[LAYOUT]}// mine\n`);
  asked = [];
  result = (await generateIn(second)).codegen_done;
  assert.deepEqual(asked, [PAGE]);
  assert.deepEqual([result.written, result.total, result.stagedDiffs], [3, 3, undefined]);
  assert.match((await filesOf(second))[PAGE], /Written by the AI/);
  assert.match((await filesOf(second))[LAYOUT], /\/\/ mine/);

  // In a finished app, stopping changes nothing at all.
  const before = await filesOf(second);
  answers.look = messages => goodCode('look', messages).replace('120 60 20', '10 90 80');
  const again = await startIn(second);
  assert.equal(await stop(second, again.runId), 200);
  ({ error } = await again.rest());
  assert.match(error.error, /^You stopped the generation\. \d of 3 files are finished and kept for when you continue\. Your project was not changed\.$/);
  assert.deepEqual(await filesOf(second), before);
  delete answers.look;

  // Closing the browser does not stop it, and nobody has to edit files that were edited meanwhile again.
  const third = await newProject();
  const closed = await startIn(third);
  await closed.disconnect();
  assert.equal(await edit(third, PAGE, 'export default () => <p>mine</p>;'), 200);
  closed.finish();
  const saved = await ended(third, closed.runId);
  assert.equal(saved.status, 'completed');
  assert.deepEqual(saved.result.editedMeanwhile, [PAGE]);
  assert.equal(saved.result.stagedDiffs[PAGE].original, 'export default () => <p>mine</p>;');
  assert.match(saved.result.stagedDiffs[PAGE].modified, /Written by the AI/);
  assert.equal((await filesOf(third))[PAGE], 'export default () => <p>mine</p>;');
  assert.equal('build' in saved, false, 'the browser has no use for the finished parts');

  // The starter of an earlier version of the blueprint is not somebody's work either.
  // A failure is explained, and can be read again later.
  const fourth = await newProject();
  await request(`/api/blueprints/${fourth}/vfs/init`, 'POST', {}, token);
  await db.updateBlueprintJson(fourth, userId, { ...blueprint, appName: 'Renamed Tasks' }, { versionSource: 'refine' });
  answers[PAGE] = async () => { throw new Error('No model accepts this request'); };
  ({ error } = await generateIn(fourth));
  delete answers[PAGE];
  assert.match(error.error, /^Something went wrong during the generation\. 2 of 3 files are finished and saved in your project\. You can continue at any time\.$/);
  assert.deepEqual((await history(fourth)).map(run => [run.status, run.error]), [['failed', error.error]]);
  const unfinished = await filesOf(fourth);
  assert.match(unfinished[LAYOUT], /Renamed Tasks/);

  // Starting over writes everything again. The files stay as they are until that is accepted.
  answers.look = messages => goodCode('look', messages).replace('120 60 20', '10 90 80');
  asked = [];
  result = (await generateIn(fourth, { restart: true })).codegen_done;
  delete answers.look;
  assert.deepEqual(asked.sort(), ['data', PAGE, 'look'].sort());
  assert.match(result.stagedDiffs['frontend/src/index.css'].modified, /10 90 80/);
  assert.match(result.stagedDiffs[PAGE].modified, /Written by the AI/);
  assert.deepEqual(await filesOf(fourth), unfinished);

  // Files that a person edited before the first generation are theirs, so everything waits for their decision.
  const fifth = await newStarter();
  await edit(fifth, 'frontend/src/App.tsx', 'export default () => <p>mine</p>;');
  const mine = await filesOf(fifth);
  result = (await generateIn(fifth)).codegen_done;
  assert.deepEqual([result.stagedDiffs['frontend/src/App.tsx'].original, result.stagedDiffs[OLD_PAGE].deleted], ['export default () => <p>mine</p>;', true]);
  assert.deepEqual(await filesOf(fifth), mine);
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(temp, { recursive: true, force: true });
});

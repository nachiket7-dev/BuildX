// Must point at the explicitly provisioned disposable database, never backend/.env.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
process.env.DATABASE_URL = 'postgresql://postgres:buildx-test-only@127.0.0.1:55439/buildx_test';
process.env.ALLOW_DB_FALLBACK = 'false';
process.env.JWT_SECRET = 'isolated-jwt-secret-at-least-thirty-two-characters';
// Other tests may have left jobs in the same database.
Object.assign(process.env, {AGENT_MAX_ACTIVE_TOTAL:'1000',AGENT_REQUESTS_PER_MINUTE:'1000'});
const db = require('../dist/lib/db');
const store = require('../dist/lib/agent/store');
/** Accounts: the end of sign-ins, long lists, and removing everything that belongs to somebody. */
async function accounts() {
  const fixture = require('./fixtures/blueprint.json');
  const {AgentQueue} = require('../dist/lib/agent/queue');
  const {removeAccount, removeProject} = require('../dist/lib/removal');
  const email = randomUUID() + '@example.test';
  const userId = await db.createUser('Owner', email, '$2-first');
  await assert.rejects(db.createUser('Twice', email, '$2-other'), {code:'23505'});
  const otherId = await db.createUser('Other', randomUUID() + '@example.test', null, randomUUID());
  const [before, other] = [await db.getUserByEmail(email), await db.getUserById(otherId)];
  assert.deepEqual([before.id,before.sessionVersion,before.emailVerified,db.hasPassword(before)],[userId,0,false,true]);
  assert.deepEqual([other.emailVerified,db.hasPassword(other)],[true,false]);

  // Two new passwords at once: only the first counts, and every sign-in from before ends.
  const both = await Promise.all(['$2-a','$2-b'].map(password => db.updateUser(userId,{password},{endSessions:true,whilePassword:before.password})));
  assert.equal(both.filter(Boolean).length,1);
  assert.deepEqual([both.find(Boolean).sessionVersion,await db.getSessionVersion(userId)],[1,1]);
  const githubId = randomUUID();
  const linked = await db.updateUser(userId,{githubId,githubToken:'a-key',emailVerified:true});
  assert.deepEqual([linked.githubId,linked.githubToken,linked.emailVerified,linked.sessionVersion],[githubId,'a-key',true,1]);
  assert.equal((await db.getUserByGithubId(githubId)).id,userId);
  assert.equal((await db.updateUser(userId,{githubToken:null})).githubToken,undefined);

  const projects = [];
  for (let number = 0; number < 32; number++) projects.push(await db.saveBlueprint(`Idea ${number}`,fixture,userId));
  const [first, second] = [await db.listBlueprints(userId), await db.listBlueprints(userId,1)];
  assert.deepEqual([first.items.length,first.more,second.items.length,second.more],[30,true,2,false]);
  assert.deepEqual([...first.items,...second.items].map(row=>row.id),[...projects].reverse());

  const pool = await db.getAgentPool();
  const queue = new AgentQueue(pool);
  await queue.initialize();
  const kept = await db.saveBlueprint('Somebody else',fixture,otherId);
  for (const [owner, project] of [[userId,projects[0]],[userId,projects[1]],[otherId,kept]]) {
    await db.saveBlueprintFile(project,'main.ts','code','typescript');
    await db.saveChatMessage(project,owner,'user','Hello');
    await store.saveRun(store.newRun(owner,project,'fixture'));
    await queue.enqueue({owner,workspace:project,key:randomUUID(),kind:'chat',payload:{prompt:'synthetic'}});
    await db.reserveDailyUsageSlot(owner,'model-' + project,5);
  }
  const TABLES = {blueprints:'user_id',chat_messages:'user_id',model_usage:'user_id',agent_runs:'user_id',agent_jobs:'owner_id',agent_admissions:'owner_id'};
  const rowsOf = async (person) => Object.fromEntries(await Promise.all(Object.entries(TABLES).map(async ([table,column]) => [table,(await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,[person])).rows[0].n])));
  const filesOf = async (project) => (await db.getBlueprintFiles(project)).length;

  assert.equal(await removeProject(projects[0],otherId),false,'only the owner can');
  assert.equal(await removeProject(projects[0],userId),true);
  assert.deepEqual(await rowsOf(userId),{blueprints:31,chat_messages:1,model_usage:2,agent_runs:1,agent_jobs:1,agent_admissions:1});
  assert.deepEqual([await filesOf(projects[0]),await filesOf(projects[1])],[0,1]);

  const others = await rowsOf(otherId);
  await removeAccount(await db.getUserById(userId));
  assert.deepEqual(await rowsOf(userId),{blueprints:0,chat_messages:0,model_usage:0,agent_runs:0,agent_jobs:0,agent_admissions:0});
  assert.deepEqual([await db.getUserById(userId),await db.getSessionVersion(userId),await filesOf(projects[1])],[null,null,0]);
  await assert.rejects(db.saveBlueprint('Too late',fixture,userId),{code:'23503'});
  assert.deepEqual([await rowsOf(otherId),await filesOf(kept)],[others,1]);

  // The tests after this one use the same database, and their worker would take a job that is still waiting.
  await removeAccount(await db.getUserById(otherId));
  assert.deepEqual(await rowsOf(otherId),{blueprints:0,chat_messages:0,model_usage:0,agent_runs:0,agent_jobs:0,agent_admissions:0});
}
(async () => {
  const userId = await db.createUser('Test', randomUUID() + '@example.test', 'not-a-real-hash');
  const fixture = require('./fixtures/blueprint.json');
  const id = await db.saveBlueprint('isolated', fixture, userId);
  await db.saveBlueprintFilesAtomically(id, [{ path:'main.ts',content:'original',language:'typescript' }]);
  const results = await Promise.allSettled(['first','second'].map(content => db.saveBlueprintFilesAtomically(id, [{path:'main.ts',content,language:'typescript'}], {expected:{'main.ts':'original'}})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  // The lists of projects, and what their pictures are drawn from.
  const open = await db.saveBlueprint('open to all', fixture, userId, true);
  await db.saveBlueprintFile(id, 'frontend/src/index.css', ':root{--canvas:1 2 3}', 'css');
  const mine = await db.listBlueprints(userId);
  assert.deepEqual([mine.items.map(row=>[row.id,row.isPublic]),mine.more],[[[open,true],[id,false]],false]);
  const everyones = (await db.listBlueprints(null)).items.map(row=>row.id);
  assert.ok(everyones.includes(open) && !everyones.includes(id));
  const {listCovers} = require('../dist/lib/covers');
  assert.equal((await listCovers(userId))[id].colours.canvas,'1 2 3');
  assert.ok(!(id in await listCovers(null)));
  await db.countVisit(open);
  assert.equal((await db.getBlueprintForUser(open,'')).views,1);
  const release = await store.acquireWorkspace(id);
  await assert.rejects(store.acquireWorkspace(id), /active/);
  await release();
  const run = store.newRun(userId,id,'fixture'); await store.saveRun(run);
  await store.requestCancellation(run.id); await store.saveRun(run);
  assert.equal((await store.readRun(run.id)).cancelRequested,true);
  assert.equal((await store.listRuns(userId,id))[0].id,run.id);
  // The server of a generated app, with its real sign-in and storage.
  const {starterFiles} = require('../dist/lib/codegen/foundation');
  const files = starterFiles(require('../dist/lib/normalizeBlueprint').coerceBlueprintInput(require('./fixtures/plants.json')));
  const ts = require('typescript'); const path = require('node:path');
  /** Runs a file of the app. A new `loaded` is like a restart: nothing is left but the database. */
  function start(file, loaded = {}) {
    if (!loaded[file]) {
      const mod = {exports: loaded[file] = {}};
      const code = ts.transpileModule(files[file], {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
      new Function('module', 'exports', 'require', code)(mod, mod.exports, name => name.startsWith('.') ? start(path.posix.join(path.posix.dirname(file), name) + '.ts', loaded) : require(require.resolve(name, {paths:[path.join(__dirname,'../../frontend')]})));
    }
    return loaded[file];
  }
  const loaded = {};
  const auth = start('backend/src/runtime/auth.ts', loaded);
  const signup = await auth.identity('/signup', {email: randomUUID()+'@example.test',password:'a-strong-test-password'});
  assert.equal(signup.status,201);
  const login = await auth.identity('/login',{email:signup.body.user.email,password:'a-strong-test-password'});
  assert.equal(login.status,200);
  assert.equal(await auth.authenticate('Bearer '+login.body.token),signup.body.user.id);
  assert.equal((await auth.identity('/login',{email:signup.body.user.email,password:'wrong-password-long'})).status,401);
  const jwt = require('jsonwebtoken');
  const token = subject => 'Bearer ' + jwt.sign({},process.env.JWT_SECRET,{subject,expiresIn:'5m',issuer:'buildx-app',audience:'buildx-api'});
  const ask = (address, authorization, {params={}, body}={}, state=loaded) => {
    const route = start('backend/src/routes/plants.ts', state).routes.find(item => `${item.method} ${item.path}` === address);
    return start('backend/src/runtime/handler.ts', state).respond(route, {params, query:{}, body, authorization});
  };
  const [alice, bob] = [randomUUID(), randomUUID()].map(token);
  const plant = {name:'Persisted',room:'Kitchen',light:'bright',water_every_days:7};
  assert.equal((await ask('POST /api/plants','Bearer garbage',{body:plant})).status,401);
  const created = await ask('POST /api/plants',alice,{body:{...plant,id:'spoofed'}});
  assert.equal(created.status,201); assert.notEqual(created.body.id,'spoofed');
  const names = async who => (await ask('GET /api/plants',who,{},{})).body.map(row=>row.name);
  assert.deepEqual(await names(alice),['Persisted']);
  assert.deepEqual(await names(bob),[]);
  const denied = await ask('PATCH /api/plants/:id',bob,{params:{id:created.body.id},body:{name:'stolen'}});
  assert.equal(denied.status,404);
  assert.deepEqual(await names(alice),['Persisted']);
  await accounts();
  console.log('PostgreSQL passed: CAS conflicts, advisory locks, durable cancellation/history, invalid JWT rejection, durable generated CRUD, cross-user isolation and accounts.');
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});

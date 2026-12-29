import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { sendMail } from '../lib/mailer';
import { PASSWORD, root, withServer, type TestServer } from './testServer';

/** What people can do with their accounts. GitHub and the mail service are played by this file. */

interface Person { id: number; login: string; email: string; scope?: string }
interface Outside {
  /** Mails that were sent, the newest last. */
  mails: { to: string; subject: string; html: string }[];
  /** What was asked of GitHub's interface, as `METHOD path`. */
  github: { what: string; key?: string; body?: any }[];
  /** Who comes back from GitHub's sign-in page with which code. */
  people: Record<string, Person>;
  /** The permissions that GitHub reports for a key. None means that the key has ended. */
  scopes: string | null;
}

const SETTINGS = {
  GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'client-secret',
  BREVO_API_KEY: 'test-only', MAIL_FROM: 'BuildX <hello@example.test>', FRONTEND_URL: 'https://buildx.example.test/',
};
const answer = (status: number, body: unknown, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers });

const withOutside = (work: (server: TestServer & Outside) => Promise<void>, settings: Record<string, string> = SETTINGS) => withServer(async (server) => {
  const real = globalThis.fetch;
  const outside: Outside = { mails: [], github: [], people: {}, scopes: 'repo, user:email' };
  globalThis.fetch = (async (address: string, init: RequestInit = {}) => {
    const url = new URL(address);
    if (url.hostname === '127.0.0.1') return real(address, init);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url.hostname === 'api.brevo.com') {
      outside.mails.push({ to: body.to[0].email, subject: body.subject, html: body.htmlContent });
      return answer(201, { messageId: 'm' });
    }
    if (url.pathname === '/login/oauth/access_token') {
      const person = outside.people[body.code];
      return person ? answer(200, { access_token: `key-${body.code}`, scope: person.scope ?? 'user:email' }) : answer(200, { error: 'bad_verification_code' });
    }
    const key = String((init.headers as Record<string, string>).Authorization).split(' ')[1];
    outside.github.push({ what: `${init.method ?? 'GET'} ${url.pathname}`, key, body });
    if (init.method === 'DELETE') return answer(204, null);
    const person = outside.people[key.replace('key-', '')];
    if (url.pathname === '/user/emails') return answer(200, [{ email: person.email, primary: true, verified: true }, { email: 'not-checked@example.test', primary: false, verified: false }]);
    if (url.pathname === '/user') return outside.scopes === null ? answer(401, {}) : answer(200, { id: person.id, login: person.login, name: null, email: null }, { 'x-oauth-scopes': outside.scopes });
    return answer(404, {});
  }) as typeof fetch;
  try {
    await work({ ...server, ...outside, get scopes() { return outside.scopes; }, set scopes(value) { outside.scopes = value; } });
  } finally {
    globalThis.fetch = real;
  }
}, settings);

const post = (body: unknown, as?: string) => ({ method: 'POST', body, as });
/** Mails and what goes with them are sent on the side. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 50));
const linkIn = (html: string) => /href="([^"]+)"/.exec(html)![1];
const tokenIn = (html: string) => decodeURIComponent(linkIn(html).split('#token=')[1]);
const status = async (reply: Promise<{ status: number }>) => (await reply).status;

test('a link in an email lets people choose a new password, once', () => withOutside(async ({ load, ask, person, mails }) => {
  const owner = await person('Owner');
  const known = await ask('/api/account/password-reset', post({ email: ' OWNER@example.test ' }));
  const unknown = await ask('/api/account/password-reset', post({ email: 'nobody@example.test' }));
  assert.deepEqual([known.status, known.body], [202, { success: true }]);
  assert.deepEqual([unknown.status, unknown.body], [known.status, known.body], 'nobody learns who has an account');
  assert.equal(await status(ask('/api/account/password-reset', post({ email: 'no address' }))), 400);
  await ask('/api/account/password-reset', post({ email: owner.email }));
  await settled();
  assert.deepEqual(mails.map(({ to }) => to), [owner.email, owner.email]);
  assert.match(linkIn(mails[0].html), /^https:\/\/buildx\.example\.test\/reset-password#token=[\w.-]+$/);
  // Whoever signs up with somebody else's address must not be able to send them words of their own.
  assert.ok(!mails[0].html.includes('Owner'));

  const [first, second] = mails.map(({ html }) => tokenIn(html));
  const confirm = (token: unknown, password = 'A new password') => ask('/api/account/password-reset/confirm', post({ token, password }));
  assert.equal(await status(confirm(first, 'short')), 400);
  // Other links and sign-ins are signed with the same secret.
  for (const wrong of [undefined, 'x', owner.token, load('lib/auth.js').generatePreviewToken(owner.id)]) assert.equal(await status(confirm(wrong)), 410);
  assert.equal(await status(ask('/api/auth/me', { as: first })), 401, 'a link is not a sign-in');
  assert.equal(await status(ask('/api/auth/me', { as: owner.token })), 200);

  const [done, twice] = await Promise.all([confirm(first), confirm(first)]);
  assert.deepEqual([done.status, twice.status].sort(), [200, 410]);
  assert.equal(await status(confirm(second)), 410, 'older links end as well');
  const old = await ask('/api/auth/me', { as: owner.token });
  assert.deepEqual([old.status, old.body.error], [401, 'Your session has ended. Sign in again.']);
  assert.equal(await status(ask('/api/auth/login', post({ email: owner.email, password: PASSWORD }))), 401);
  const login = await ask('/api/auth/login', post({ email: owner.email, password: 'A new password' }));
  assert.equal(await status(ask('/api/auth/me', { as: login.body.token })), 200);
  await settled();
  assert.equal(mails.at(-1)!.subject, 'Your BuildX password was changed');

  // Nobody can fill a mailbox, and the limit says nothing about accounts either.
  for (const email of [owner.email, 'nobody@example.test']) {
    const answers: number[] = [];
    for (let i = 0; i < 3; i++) answers.push(await status(ask('/api/account/password-reset', post({ email }))));
    assert.equal(answers.at(-1), 429, email);
  }
}));

test('without a mail service, people learn how else to get in', () => withOutside(async ({ ask, person }) => {
  const { email } = await person('Owner');
  const { status: code, body } = await ask('/api/account/password-reset', post({ email }));
  assert.equal(code, 503);
  assert.match(body.error, /continue with GitHub/);
}, { ...SETTINGS, MAIL_FROM: '' }));

test('both mail services get what they ask for, and their refusals are passed on', async () => {
  const [real, before] = [globalThis.fetch, { ...process.env }];
  const sent: [string, any, any][] = [];
  let reply = answer(201, {});
  globalThis.fetch = (async (url: string, init: RequestInit) => { sent.push([url, init.headers, JSON.parse(String(init.body))]); return reply; }) as typeof fetch;
  const mail = { to: 'a@example.test', subject: 'Hello <you>', before: 'Before', button: { label: 'Open', url: 'https://example.test/?a=1&b=2' }, after: 'After' };
  try {
    Object.assign(process.env, { MAIL_FROM: 'hello@example.test', BREVO_API_KEY: '', RESEND_API_KEY: 'r-key' });
    await sendMail(mail);
    Object.assign(process.env, { MAIL_FROM: '"The app" <hello@example.test>', BREVO_API_KEY: 'b-key' });
    await sendMail(mail);
    reply = answer(401, { message: 'Key not found' });
    await assert.rejects(sendMail(mail), /Brevo answered 401: Key not found/);
    process.env.MAIL_FROM = 'nonsense';
    await assert.rejects(sendMail(mail), /No mail service/);
  } finally {
    globalThis.fetch = real;
    for (const name of ['MAIL_FROM', 'BREVO_API_KEY', 'RESEND_API_KEY']) before[name] === undefined ? delete process.env[name] : (process.env[name] = before[name]);
  }
  const [[resend, resendHead, resendBody], [brevo, brevoHead, brevoBody]] = sent;
  assert.deepEqual([resend, resendHead.Authorization, resendBody.from, resendBody.to], ['https://api.resend.com/emails', 'Bearer r-key', 'BuildX <hello@example.test>', ['a@example.test']]);
  assert.equal(resendBody.text, 'Before\n\nOpen: https://example.test/?a=1&b=2\n\nAfter');
  assert.deepEqual([brevo, brevoHead['api-key'], brevoBody.sender, brevoBody.to], ['https://api.brevo.com/v3/smtp/email', 'b-key', { name: 'The app', email: 'hello@example.test' }, [{ email: 'a@example.test' }]]);
  assert.ok(brevoBody.htmlContent.includes('Hello &lt;you&gt;') && brevoBody.htmlContent.includes('?a=1&amp;b=2'));
});

test('a new password ends every other sign-in, and needs the old one', () => withOutside(async ({ ask, person, load }) => {
  const owner = await person('Owner');
  const elsewhere = (await ask('/api/auth/login', post({ email: owner.email, password: PASSWORD }))).body.token;
  const change = (body: object, as = owner.token) => ask('/api/account/password', { method: 'PUT', body, as });
  assert.equal(await status(change({ password: 'wrong', newPassword: 'A new password' })), 403);
  assert.equal(await status(change({ password: PASSWORD, newPassword: 'short' })), 400);
  assert.equal(await status(ask('/api/account/password', { method: 'PUT', body: {} })), 401);
  const { status: code, body } = await change({ password: PASSWORD, newPassword: 'A new password' });
  assert.equal(code, 200);
  assert.deepEqual(body.user, { id: owner.id, name: 'Owner', email: owner.email, hasPassword: true, githubLinked: false, githubRepositories: false });
  for (const ended of [owner.token, elsewhere]) assert.equal(await status(ask('/api/auth/me', { as: ended })), 401);
  assert.equal(await status(ask('/api/auth/me', { as: body.token })), 200);

  // Sign-ins from before December 2026 carry no version, and stay valid until something ends them.
  const visitor = await person('Visitor');
  const from2026 = jwt.sign({ userId: visitor.id, email: visitor.email }, process.env.JWT_SECRET!, { expiresIn: '7d' });
  assert.equal(await status(ask('/api/auth/me', { as: from2026 })), 200);

  // Trouble with the database must not sign people out.
  const db = load('lib/db.js');
  const works = db.getSessionVersion;
  db.getSessionVersion = async () => { throw new Error('connection lost'); };
  const late = await person('Late');
  for (const route of ['/api/auth/me', '/api/blueprint/covers?scope=mine']) assert.equal(await status(ask(route, { as: late.token })), 503);
  db.getSessionVersion = works;
  assert.equal(await status(ask('/api/auth/me', { as: late.token })), 200);
}));

test('signing in with GitHub asks for no repositories, and exports ask only when they need them', () => withOutside(async (server) => {
  const { ask, people, github, load } = server;
  Object.assign(people, {
    // Even a page from before, which still asked for everything, leaves no key behind.
    joins: { id: 1, login: 'octo', email: 'Octo@Example.test', scope: 'repo,user:email' },
    returns: { id: 1, login: 'octo', email: 'octo@example.test' },
    allows: { id: 1, login: 'octo', email: 'octo@example.test', scope: 'repo,user:email' },
    declines: { id: 1, login: 'octo', email: 'octo@example.test', scope: 'user:email' },
    stranger: { id: 2, login: 'other', email: 'other@example.test', scope: 'repo,user:email' },
  });
  const signIn = (code: string) => ask('/api/auth/github/callback', post({ code }));
  const link = (code: string, as: string, body = {}) => ask('/api/auth/github/link', post({ code, ...body }, as));
  const db = load('lib/db.js');

  assert.equal(await status(signIn('unknown')), 400);
  const joined = await signIn('joins');
  assert.equal(joined.status, 200);
  const { user, token } = joined.body;
  assert.deepEqual(user, { id: user.id, name: 'octo', email: 'octo@example.test', hasPassword: false, githubLinked: true, githubRepositories: false });
  assert.equal((await db.getUserById(user.id)).githubToken, undefined);
  assert.equal((await signIn('returns')).body.user.id, user.id);

  const blueprint = JSON.parse(readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
  const project = await db.saveBlueprint('An idea', blueprint, user.id);
  const exported = () => ask('/api/blueprint/export-github', post({ id: project }, token));
  const refused = await exported();
  assert.deepEqual([refused.status, refused.body.require_github_auth], [400, true]);

  assert.equal((await link('declines', token)).body.user.githubRepositories, false);
  const allowed = await link('allows', token);
  assert.equal(allowed.body.user.githubRepositories, true);
  const saved = JSON.parse(readFileSync(load('lib/db.js').getDatabaseStatus().fallbackPath, 'utf8')).users[0].github_token;
  assert.match(saved, /^enc:v1:/, 'the key is never saved as it is');
  await signIn('returns');
  assert.equal((await db.getUserById(user.id)).githubToken, 'key-allows', 'signing in again leaves the permission as it is');

  // A key that has ended, or opens too little, is forgotten, and the export asks again.
  for (const scopes of [null, 'user:email, public_repo']) {
    await link('allows', token);
    server.scopes = scopes;
    const { status: code, body } = await exported();
    assert.deepEqual([code, body.require_github_auth], [400, true], String(scopes));
    assert.equal((await db.getUserById(user.id)).githubToken, undefined);
    server.scopes = 'repo, user:email';
  }

  await link('allows', token);
  assert.equal(await status(ask('/api/account/github', { method: 'DELETE', as: token })), 409, 'without a password, GitHub is the only way in');
  const taken = await ask('/api/account/github/repositories', { method: 'DELETE', as: token });
  assert.deepEqual([taken.body.revoked, taken.body.user.githubLinked, taken.body.user.githubRepositories], [true, true, false]);
  assert.deepEqual(github.at(-1), { what: 'DELETE /applications/client-id/grant', key: Buffer.from('client-id:client-secret').toString('base64'), body: { access_token: 'key-allows' } });

  // Somebody who came from GitHub a moment ago can choose a first password. Later they have to come back from there.
  const old = jwt.sign({ userId: user.id, email: user.email, version: 0, viaGithub: true, iat: Math.floor(Date.now() / 1000) - 16 * 60 }, process.env.JWT_SECRET!, { expiresIn: '7d' });
  const choose = (as: string) => ask('/api/account/password', { method: 'PUT', body: { newPassword: 'My first password' }, as });
  assert.equal((await ask('/api/auth/me', { as: old })).body.confirmed, false);
  assert.equal(await status(choose(old)), 403);
  assert.equal(await status(link('stranger', old, { confirm: true })), 409, 'another GitHub account proves nothing');
  const confirmed = (await link('returns', old, { confirm: true })).body.token;
  assert.equal((await ask('/api/auth/me', { as: confirmed })).body.confirmed, true);
  const chosen = await choose(confirmed);
  assert.deepEqual([chosen.status, chosen.body.user.hasPassword], [200, true]);
  const { body: off } = await ask('/api/account/github', { method: 'DELETE', as: chosen.body.token });
  assert.deepEqual([off.user.githubLinked, off.user.githubRepositories], [false, false]);

  // Connecting another account must not count as proof, or a stolen sign-in could take over for good.
  const connected = await link('stranger', chosen.body.token);
  assert.deepEqual([connected.status, connected.body.token, connected.body.user.githubLinked], [200, undefined, true]);
}));

test('an account that somebody made with a foreign address goes to its real owner', () => withOutside(async ({ ask, person, people, mails, load }) => {
  const squatter = await person('Victim');
  people.victim = { id: 7, login: 'victim', email: 'victim@example.test' };
  people.double = { id: 8, login: 'double', email: 'victim@example.test' };
  const { body } = await ask('/api/auth/github/callback', post({ code: 'victim' }));
  assert.deepEqual([body.user.id, body.passwordRemoved, body.user.hasPassword], [squatter.id, true, false]);
  assert.equal(await status(ask('/api/auth/me', { as: squatter.token })), 401);
  assert.equal(await status(ask('/api/auth/login', post({ email: squatter.email, password: PASSWORD }))), 401);
  assert.equal(await status(ask('/api/auth/me', { as: body.token })), 200);
  assert.equal(await status(ask('/api/auth/github/callback', post({ code: 'double' }))), 409);

  // Now that the address is known to be theirs, later connections leave the password alone.
  const db = load('lib/db.js');
  await db.updateUser(squatter.id, { githubId: null, password: (await db.getUserById(squatter.id)).password.replace(/^/, '$2') });
  assert.equal((await ask('/api/auth/github/callback', post({ code: 'victim' }))).body.passwordRemoved, false);

  // The same through an email: a GitHub account that was connected before the address was proven has to go.
  const second = await person('Second');
  people.intruder = { id: 9, login: 'intruder', email: 'intruder@example.test', scope: 'repo,user:email' };
  await ask('/api/auth/github/link', post({ code: 'intruder' }, second.token));
  await ask('/api/account/password-reset', post({ email: second.email }));
  await settled();
  await ask('/api/account/password-reset/confirm', post({ token: tokenIn(mails.at(-1)!.html), password: 'The real owner' }));
  const { githubId, githubToken, emailVerified } = await db.getUserById(second.id);
  assert.deepEqual([githubId, githubToken, emailVerified], [undefined, undefined, true]);
}));

test('deleting a project or an account leaves nothing of it behind', () => withOutside(async ({ load, ask, person, people, github, runs }) => {
  const db = load('lib/db.js');
  const store = load('lib/agent/store.js');
  const { superviseRun } = load('lib/agent/activeRuns.js');
  const owner = await person('Owner');
  const other = await person('Other');
  const blueprint = JSON.parse(readFileSync(path.join(root, 'backend/test/fixtures/blueprint.json'), 'utf8'));
  /** A project with a bit of everything that belongs to one. */
  const project = async (who: { id: string }, idea: string) => {
    const id: string = await db.saveBlueprint(idea, blueprint, who.id, true);
    await db.saveBlueprintFile(id, 'frontend/src/App.tsx', idea, 'typescript');
    await db.updateBlueprintJson(id, who.id, blueprint, { versionSource: 'refine', versionSummary: idea });
    await db.saveChatMessage(id, who.id, 'user', idea);
    const run = store.newRun(who.id, id, idea);
    await store.saveRun(run);
    await store.requestCancellation(run.id);
    return id;
  };
  const left = () => {
    const saved = JSON.parse(readFileSync(db.getDatabaseStatus().fallbackPath, 'utf8'));
    const texts = readdirSync(runs).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(path.join(runs, name), 'utf8')).prompt);
    return {
      users: saved.users.map((user: any) => user.name), ideas: saved.blueprints.map((row: any) => row.idea), files: saved.blueprint_files.map((row: any) => row.content),
      versions: saved.blueprint_versions.map((row: any) => row.summary), messages: saved.chat_messages.map((row: any) => row.content),
      usage: saved.model_usage.map((row: any) => row.user_id === other.id), runs: texts.sort(), stops: readdirSync(runs).filter((name) => name.endsWith('.cancel')).length,
    };
  };
  const ids: Record<string, string> = {};
  for (const idea of ['one', 'two']) ids[idea] = await project(owner, idea);
  ids.theirs = await project(other, 'theirs');
  for (const { id } of [owner, other]) await db.reserveDailyUsageSlot(id, 'model', 5);

  assert.equal(await status(ask(`/api/auth/blueprint/${ids.one}`, { method: 'DELETE', as: other.token })), 404);
  assert.equal(await status(ask(`/api/auth/blueprint/${ids.one}`, { method: 'DELETE', as: owner.token })), 204);
  const rest = ['two', 'theirs'];
  assert.deepEqual(left(), { users: ['Owner', 'Other'], ideas: rest, files: rest, versions: rest, messages: rest, usage: [false, true], runs: [...rest].sort(), stops: 2 });

  people.allows = { id: 1, login: 'octo', email: 'octo@example.test', scope: 'repo,user:email' };
  await ask('/api/auth/github/link', post({ code: 'allows' }, owner.token));
  // A run that is still working saves itself once more after it was stopped.
  const working = store.newRun(owner.id, ids.two, 'working');
  await store.saveRun(working);
  const controller = new AbortController();
  const ended = superviseRun(working, controller, () => {});
  controller.signal.addEventListener('abort', () => setTimeout(() => void store.saveRun(working).then(ended), 120));

  const leave = (password: string) => ask('/api/account/delete', post({ password }, owner.token));
  assert.equal(await status(leave('wrong')), 403);
  assert.equal(controller.signal.aborted, false);
  assert.equal(await status(leave(PASSWORD)), 204);
  assert.deepEqual(left(), { users: ['Other'], ideas: ['theirs'], files: ['theirs'], versions: ['theirs'], messages: ['theirs'], usage: [true], runs: ['theirs'], stops: 1 });
  assert.equal(github.at(-1)!.what, 'DELETE /applications/client-id/grant');
  assert.equal(await status(ask('/api/auth/me', { as: owner.token })), 401);
  assert.deepEqual((await ask('/api/blueprint/list')).body.data.map((item: any) => item.idea), ['theirs']);
  assert.equal(await status(ask(`/api/blueprint/${ids.two}`)), 404);
  assert.notEqual((await person('Owner')).id, owner.id, 'the address is free again');
}));

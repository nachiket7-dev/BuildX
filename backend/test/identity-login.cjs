// Signs in to a generated NextAuth app over HTTP: its own route file, its own server and the real NextAuth.
// This does not verify an external OAuth provider or a Clerk tenant.
const assert = require('node:assert/strict');
const express = require('express');
const {starterFiles} = require('../dist/lib/codegen/foundation');
const {coerceBlueprintInput} = require('../dist/lib/normalizeBlueprint');
const {appLoader, sandbox} = require('./generated-files.cjs');

const fixture = structuredClone(require('./fixtures/blueprint.json'));
Object.assign(fixture.architecture, {frontend: 'Next.js', auth: 'NextAuth'});
const files = starterFiles(coerceBlueprintInput(fixture));
const NextAuth = sandbox('next-auth').default;
process.env.NEXTAUTH_SECRET = 'local-login-rehearsal-secret-not-a-real-account';

(async () => {
  const website = express();
  const server = website.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  process.env.NEXTAUTH_URL = base;
  const load = appLoader(files, {'next-auth': {__esModule: true, default: options => options}});
  const api = load('backend/src/app').default.listen(0, '127.0.0.1');
  await new Promise(resolve => api.once('listening', resolve));
  process.env.API_URL = 'http://127.0.0.1:' + api.address().port;
  const {GET: options} = load('frontend/src/app/api/auth/[...nextauth]/route');

  website.use(express.urlencoded({extended: false}));
  website.use('/api/auth', (req, res, next) => {
    req.query = {...req.query, nextauth: req.path.split('/').filter(Boolean)};
    req.cookies = Object.fromEntries((req.headers.cookie || '').split(';').filter(Boolean).map(part => {
      const at = part.indexOf('=');
      return [part.slice(0, at).trim(), decodeURIComponent(part.slice(at + 1))];
    }));
    Promise.resolve(NextAuth(options)(req, res)).catch(next);
  });

  const jar = new Map();
  const request = async (path, body) => {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET', redirect: 'manual',
      headers: {Cookie: [...jar].map(pair => pair.join('=')).join('; '), ...(body ? {'Content-Type': 'application/x-www-form-urlencoded'} : {})},
      body: body && new URLSearchParams(body),
    });
    for (const value of response.headers.getSetCookie()) {
      const [name, ...text] = value.split(';')[0].split('=');
      if (text.join('=')) jar.set(name, text.join('=')); else jar.delete(name);
    }
    return response.json().catch(() => null);
  };
  const enter = async (account, csrfToken) => {
    const answer = await request('/api/auth/callback/credentials', {csrfToken: csrfToken ?? (await request('/api/auth/csrf')).csrfToken, json: 'true', ...account});
    return new URL(answer.url).searchParams.get('error');
  };
  const signedIn = async () => (await request('/api/auth/session')).user?.email ?? null;
  const add = authorization => fetch(process.env.API_URL + '/api/items', {
    method: 'POST', headers: {'Content-Type': 'application/json', ...(authorization ? {Authorization: authorization} : {})}, body: JSON.stringify({title: 'Water the plants'}),
  });

  try {
    const ada = {email: 'ada@example.test', password: 'Synthetic-login-123'};
    await enter({...ada, isNew: 'true'}, 'wrong');
    assert.equal(await enter(ada), 'This email and password do not fit together.', 'A request without a valid CSRF token must not create an account');
    assert.equal(await signedIn(), null);
    assert.equal(await enter({...ada, isNew: 'true'}), null);
    assert.equal(await signedIn(), 'ada@example.test');

    const token = decodeURIComponent(jar.get('next-auth.session-token'));
    assert.equal((await add()).status, 401);
    assert.equal((await add('Bearer ' + token.slice(0, -5) + 'wrong')).status, 401);
    const made = await add('Bearer ' + token);
    assert.deepEqual([made.status, (await made.json()).title], [201, 'Water the plants']);

    await request('/api/auth/signout', {csrfToken: (await request('/api/auth/csrf')).csrfToken, json: 'true'});
    assert.deepEqual([await signedIn(), jar.has('next-auth.session-token')], [null, false]);
    assert.equal(await enter({...ada, password: 'Another-login-123'}), 'This email and password do not fit together.');
    assert.equal(await enter({...ada, isNew: 'true'}), 'There is already an account with this email.');
    assert.equal(await enter(ada), null);
    assert.equal(await signedIn(), 'ada@example.test');
    console.log('PASS: CSRF rejection, new account, wrong password, login, encrypted session accepted by the generated server, and logout');
  } finally {
    for (const running of [server, api]) running.closeAllConnections();
    await Promise.all([server, api].map(running => new Promise(resolve => running.close(resolve))));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
